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
 * o no queda nada. Los archivos pueden incluir BEGIN/COMMIT propios; el
 * ejecutor los reconoce como sentencias de nivel superior y los omite,
 * porque la transaccion real la abre y la cierra este ejecutor. El contenido
 * de funciones PL/pgSQL (dentro de $$...$$) no se confunde con transacciones.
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
 * Divide un script SQL en sentencias de nivel superior.
 *
 * No usa una expresión regular línea por línea: recorre el texto y respeta
 *   - cadenas '...' (incluidas E'...' con escapes),
 *   - identificadores "...",
 *   - comentarios -- y /* ... *\/ (anidados),
 *   - bloques dollar-quoted $$ ... $$ o $tag$ ... $tag$.
 *
 * Los BEGIN/COMMIT interiores de una función PL/pgSQL quedan dentro del
 * bloque dollar-quoted y, por tanto, nunca se confunden con transacciones.
 */
function dividirSentencias(sql) {
  const sentencias = [];
  let actual = '';
  let i = 0;
  let estado = 'normal';
  let etiquetaDolar = '';
  let profundidadComentario = 0;
  let escapeCadena = false;

  const entrarCadena = (indice) => {
    // E'...' permite escapes con barra invertida; '...' no.
    const anterior = sql[indice - 1] || '';
    const anterior2 = sql[indice - 2] || '';
    escapeCadena = (anterior === 'E' || anterior === 'e') && !/[A-Za-z0-9_$]/.test(anterior2);
    estado = 'cadena';
  };

  while (i < sql.length) {
    const c = sql[i];
    const dos = sql.slice(i, i + 2);

    if (estado === 'normal') {
      if (c === '-' && sql[i + 1] === '-') {
        estado = 'linea';
        actual += '--';
        i += 2;
        continue;
      }
      if (c === '/' && sql[i + 1] === '*') {
        estado = 'comentario';
        profundidadComentario = 1;
        actual += '/*';
        i += 2;
        continue;
      }
      if (c === "'") {
        actual += c;
        i += 1;
        entrarCadena(i - 1);
        continue;
      }
      if (c === '"') {
        estado = 'identificador';
        actual += c;
        i += 1;
        continue;
      }
      if (c === '$') {
        const resto = sql.slice(i);
        const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$/.exec(resto) || /^\$\$/.exec(resto);
        if (m) {
          etiquetaDolar = m[0];
          estado = 'dolar';
          actual += etiquetaDolar;
          i += etiquetaDolar.length;
          continue;
        }
      }
      if (c === ';') {
        sentencias.push(actual);
        actual = '';
        i += 1;
        continue;
      }
      actual += c;
      i += 1;
      continue;
    }

    if (estado === 'linea') {
      actual += c;
      i += 1;
      if (c === '\n') estado = 'normal';
      continue;
    }

    if (estado === 'comentario') {
      if (dos === '/*') {
        profundidadComentario += 1;
        actual += '/*';
        i += 2;
        continue;
      }
      if (dos === '*/') {
        profundidadComentario -= 1;
        actual += '*/';
        i += 2;
        if (profundidadComentario === 0) estado = 'normal';
        continue;
      }
      actual += c;
      i += 1;
      continue;
    }

    if (estado === 'cadena') {
      if (escapeCadena && c === '\\') {
        actual += c + (sql[i + 1] || '');
        i += 2;
        continue;
      }
      if (c === "'") {
        if (sql[i + 1] === "'") {
          actual += "''";
          i += 2;
          continue;
        }
        estado = 'normal';
      }
      actual += c;
      i += 1;
      continue;
    }

    if (estado === 'identificador') {
      if (c === '"') {
        if (sql[i + 1] === '"') {
          actual += '""';
          i += 2;
          continue;
        }
        estado = 'normal';
      }
      actual += c;
      i += 1;
      continue;
    }

    if (estado === 'dolar') {
      if (sql.startsWith(etiquetaDolar, i)) {
        actual += etiquetaDolar;
        i += etiquetaDolar.length;
        estado = 'normal';
        continue;
      }
      actual += c;
      i += 1;
      continue;
    }
  }

  // Un comentario de línea al final del archivo es válido; un bloque o una
  // cadena sin cerrar no lo es.
  if (estado === 'linea') estado = 'normal';
  if (estado !== 'normal') {
    throw new Error('El archivo de migración tiene una cadena, un comentario o un bloque $$ sin cerrar.');
  }
  if (actual.trim()) sentencias.push(actual);
  return sentencias;
}

/** Quita comentarios y espacios iniciales para reconocer el primer comando. */
function primerComando(sentencia) {
  let i = 0;
  while (i < sentencia.length) {
    while (i < sentencia.length && /\s/.test(sentencia[i])) i += 1;
    if (sentencia.startsWith('--', i)) {
      const fin = sentencia.indexOf('\n', i);
      if (fin === -1) return '';
      i = fin + 1;
      continue;
    }
    if (sentencia.startsWith('/*', i)) {
      let nivel = 1;
      i += 2;
      while (i < sentencia.length && nivel > 0) {
        if (sentencia.startsWith('/*', i)) { nivel += 1; i += 2; }
        else if (sentencia.startsWith('*/', i)) { nivel -= 1; i += 2; }
        else i += 1;
      }
      continue;
    }
    break;
  }
  return sentencia.slice(i);
}

/**
 * Ejecuta el SQL de una migración dentro de una transacción abierta por
 * este ejecutor.
 *
 * Los comandos de transacción del archivo (BEGIN/START TRANSACTION/COMMIT/END)
 * se omiten a nivel de sentencia: la transacción real la controla el llamador.
 * Así un COMMIT interno nunca confirma el SQL antes de registrar el archivo.
 * ROLLBACK/ABORT se rechazan para no romper la atomicidad del ejecutor.
 */
async function ejecutarSqlMigracion(client, sql) {
  // Un editor puede guardar el archivo con BOM; PostgreSQL no lo acepta.
  const limpioBom = String(sql).replace(/^\uFEFF/, '');
  const sentencias = dividirSentencias(limpioBom);
  for (const sentencia of sentencias) {
    const comando = primerComando(sentencia).trim();
    if (!comando) continue;
    if (/^(BEGIN|START\s+TRANSACTION|COMMIT|END)\b/i.test(comando)) continue;
    if (/^(ROLLBACK|ABORT)\b/i.test(comando)) {
      throw new Error('ROLLBACK/ABORT no está permitido dentro de un archivo de migración.');
    }
    await client.query(sentencia);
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
    await revertirMigracion(client, nombre, fs.readFileSync(downPath, 'utf8').replace(/^\uFEFF/, ''));
    console.log(`  OK    ${nombre} revertida`);
  } finally {
    client.release();
  }
}

async function run() {
  try {
    const downIdx = process.argv.indexOf('--down');
    if (downIdx !== -1) {
      await revertir(process.argv[downIdx + 1]);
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

    console.log('\nMigraciones completadas.');
  } finally {
    await pool.end();
  }
}

run().catch(e => { console.error('[ERROR migración]', e.message); process.exit(1); });
