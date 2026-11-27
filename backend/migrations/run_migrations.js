/**
 * Carga el esquema y los datos iniciales en PostgreSQL.
 *
 * Requisitos: PostgreSQL en marcha y variables PGHOST, PGPORT, PGDATABASE,
 * PGUSER y PGPASSWORD (archivo .env en la raiz del proyecto).
 *
 *   npm run migrate
 *   node backend/migrations/run_migrations.js
 *
 * Revertir una migracion que tenga archivo hermano "<nombre>.down.sql":
 *   npm run migrate:down -- 005_carrito_y_pedidos.sql
 *   node backend/migrations/run_migrations.js --down 005_carrito_y_pedidos.sql
 *
 * Los archivos *.down.sql no se aplican solos. La conexion usa DATABASE_URL
 * si esta definida; si no, PGHOST, PGPORT, PGDATABASE, PGUSER y PGPASSWORD.
 *
 * Cada migracion y su registro en _migrations se confirman en la MISMA
 * transaccion y en la MISMA conexion: o queda el SQL aplicado y registrado,
 * o no queda nada. Los archivos usan BEGIN/COMMIT propios (uno o varios),
 * asi que se ejecutan con un contador de profundidad que neutraliza sus
 * COMMIT internos: el COMMIT real lo hace este ejecutor al final.
 *
 * Las migraciones ya aplicadas quedan en la tabla _migrations y no se repiten.
 * 001 crea las tablas. 002 copia los datos vigentes de backend/config/config.json.
 * El archivo config.json se conserva como fuente original.
 */'use strict';

const fs   = require('fs');
const path = require('path');

// Cargar .env
const envFile = path.join(__dirname, '..', '..', '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g,'');
  });
}

const { Pool } = require('pg');
const { opcionesPool } = require('../pg_config');
const pool = new Pool(opcionesPool());

/**
 * Ejecuta el SQL de una migración dentro de una transacción abierta por
 * este ejecutor. Los BEGIN/COMMIT del propio archivo se cuentan:
 *   BEGIN  -> profundidad++  (no reabre nada; ya estamos en transacción)
 *   COMMIT -> si profundidad > 1, se ignora localmente; si es el último, se ignora
 *             igualmente porque el COMMIT definitivo lo hace el llamador.
 * Así un COMMIT interno nunca confirma el SQL antes de registrar el archivo.
 */
async function ejecutarSqlMigracion(client, sql) {
  let profundidad = 0;
  const ejecutados = [];
  const lineas = sql.split(/\r?\n/);
  let bloque = [];

  const enviar = async (bloqueSql) => {
    if (!bloqueSql.trim()) return;
    await client.query(bloqueSql);
  };

  for (const linea of lineas) {
    const m = linea.match(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;?\s*$/i);
    if (!m) { bloque.push(linea); continue; }
    await enviar(bloque.join('\n'));
    bloque = [];
    const orden = m[1].toUpperCase();
    if (orden === 'BEGIN') {
      profundidad += 1;
      ejecutados.push('BEGIN');
    } else if (orden === 'COMMIT') {
      if (profundidad <= 0) {
        throw new Error('COMMIT sin BEGIN en el archivo de migración');
      }
      profundidad -= 1;
      ejecutados.push('COMMIT');
    } else if (orden === 'ROLLBACK') {
      throw new Error('ROLLBACK no permitido dentro del archivo de migración');
    }
  }
  await enviar(bloque.join('\n'));
  if (profundidad !== 0 && ejecutados.length) {
    throw new Error('Hay BEGIN sin su COMMIT en el archivo de migración');
  }
}

/**
 * Aplica una migración y su registro en _migrations dentro de la misma
 * transacción y en la misma conexión.
 */
async function aplicarMigracion(client, archivo, sql) {
  await client.query('BEGIN');
  try {
    await ejecutarSqlMigracion(client, sql);
    await client.query('INSERT INTO _migrations(nombre) VALUES($1)', [archivo]);
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ya no hay transacción */ }
    throw error;
  }
}

/**
 * Revierte una migración: el down.sql y el borrado de su registro en
 * _migrations se confirman en la misma transacción y conexión.
 */
async function revertirMigracion(client, archivo, sql) {
  await client.query('BEGIN');
  try {
    await ejecutarSqlMigracion(client, sql);
    await client.query('DELETE FROM _migrations WHERE nombre=$1', [archivo]);
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ya no hay transacción */ }
    throw error;
  }
}

async function revertir(nombre) {
  if (!nombre || !nombre.endsWith('.sql') || nombre.endsWith('.down.sql')) {
    throw new Error('Indica el archivo de migración, por ejemplo 005_carrito_y_pedidos.sql');
  }
  const downFile = nombre.replace(/\.sql$/, '.down.sql');
  const downPath = path.join(__dirname, downFile);
  if (!fs.existsSync(downPath)) throw new Error('No existe ' + downFile);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      nombre VARCHAR(200) PRIMARY KEY,
      ejecutada_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const aplicada = await pool.query('SELECT 1 FROM _migrations WHERE nombre=$1', [nombre]);
  if (!aplicada.rows.length) throw new Error(nombre + ' no está aplicada');
  const posteriores = await pool.query(
    'SELECT nombre FROM _migrations WHERE nombre > $1 ORDER BY nombre',
    [nombre]
  );
  if (posteriores.rows.length) {
    throw new Error('Hay migraciones posteriores: ' + posteriores.rows.map(r => r.nombre).join(', '));
  }

  const client = await pool.connect();
  try {
    console.log(`  DOWN  ${downFile}`);
    await revertirMigracion(client, nombre, fs.readFileSync(downPath, 'utf8'));
    console.log(`  OK    ${nombre} revertida`);
  } finally {
    client.release();
  }
}

async function run() {
  const downIdx = process.argv.indexOf('--down');
  if (downIdx !== -1) {
    try {
      await revertir(process.argv[downIdx + 1]);
    } finally {
      await pool.end();
    }
    return;
  }

  const migrDir = __dirname;
  const files   = fs.readdirSync(migrDir)
    .filter(f => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort();

  // Tabla de control de migraciones (no crea filas de dominio)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      nombre VARCHAR(200) PRIMARY KEY,
      ejecutada_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const client = await pool.connect();
  try {
    for (const file of files) {
      const { rows } = await client.query('SELECT 1 FROM _migrations WHERE nombre=$1', [file]);
      if (rows.length) {
        console.log(`  SKIP  ${file}  (ya ejecutada)`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrDir, file), 'utf8');
      console.log(`  RUN   ${file}`);
      await aplicarMigracion(client, file, sql);
      console.log(`  OK    ${file}`);
    }
  } finally {
    client.release();
  }

  await pool.end();
  console.log('\nMigraciones completadas.');
}

run().catch(e => { console.error('[ERROR migración]', e.message); process.exit(1); });
