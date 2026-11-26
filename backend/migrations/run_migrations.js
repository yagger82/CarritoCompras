/**
 * Carga el esquema y los datos iniciales en PostgreSQL.
 *
 * Requisitos: PostgreSQL en marcha y variables PGHOST, PGPORT, PGDATABASE,
 * PGUSER y PGPASSWORD (archivo .env en la raíz del proyecto).
 *
 *   npm run migrate
 *   node backend/migrations/run_migrations.js
 *
 * Revertir una migración que tenga archivo hermano "<nombre>.down.sql":
 *   npm run migrate:down -- 005_carrito_y_pedidos.sql
 *   node backend/migrations/run_migrations.js --down 005_carrito_y_pedidos.sql
 *
 * Los archivos *.down.sql no se aplican solos. La conexión usa DATABASE_URL
 * si está definida; si no, PGHOST, PGPORT, PGDATABASE, PGUSER y PGPASSWORD.
 *
 * Las migraciones ya aplicadas quedan en la tabla _migrations y no se repiten.
 * 001 crea las tablas. 002 copia los datos vigentes de backend/config/config.json.
 * El archivo config.json se conserva como fuente original.
 */
'use strict';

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

  console.log(`  DOWN  ${downFile}`);
  await pool.query(fs.readFileSync(downPath, 'utf8'));
  await pool.query('DELETE FROM _migrations WHERE nombre=$1', [nombre]);
  console.log(`  OK    ${nombre} revertida`);
}

async function run() {
  const downIdx = process.argv.indexOf('--down');
  if (downIdx !== -1) {
    await revertir(process.argv[downIdx + 1]);
    await pool.end();
    return;
  }

  const migrDir = __dirname;
  const files   = fs.readdirSync(migrDir)
    .filter(f => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort();

  // Tabla de control de migraciones
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      nombre VARCHAR(200) PRIMARY KEY,
      ejecutada_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  for (const file of files) {
    const { rows } = await pool.query('SELECT 1 FROM _migrations WHERE nombre=$1', [file]);
    if (rows.length) {
      console.log(`  SKIP  ${file}  (ya ejecutada)`);
      continue;
    }
    const sql = fs.readFileSync(path.join(migrDir, file), 'utf8');
    console.log(`  RUN   ${file}`);
    await pool.query(sql);
    await pool.query('INSERT INTO _migrations(nombre) VALUES($1)', [file]);
    console.log(`  OK    ${file}`);
  }

  await pool.end();
  console.log('\nMigraciones completadas.');
}

run().catch(e => { console.error('[ERROR migración]', e.message); process.exit(1); });
