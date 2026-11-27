'use strict';
/*
 * Verificación manual de la FASE 1 (no forma parte del producto).
 * 1) Una migración que falla a mitad NO deja tabla ni registro en _migrations.
 * 2) Una migración correcta deja tabla y registro juntos.
 * 3) El down.sql revierte de forma atómica.
 */
const fs = require('fs');
const path = require('path');
(function () {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  fs.readFileSync(f, 'utf8').split('\n').forEach((l) => {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  });
})();

const DIR = path.join(__dirname, 'backend', 'migrations');
const { Pool } = require('pg');
const { opcionesPool } = require('./backend/pg_config');
const pool = new Pool(opcionesPool());

/* Carga las funciones internas del ejecutor sin disparar run(). */
function cargarEjecutor() {
  const codigo = fs.readFileSync(path.join(DIR, 'run_migrations.js'), 'utf8')
    .replace(/run\(\)\.catch\([\s\S]*$/, 'module.exports = { aplicarMigracion, revertirMigracion, ejecutarSqlMigracion };\n');
  const modulo = { exports: {} };
  // eslint-disable-next-line no-new-func
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', codigo);
  fn((p) => require(p.startsWith('.') ? path.join(DIR, p) : p), modulo, modulo.exports,
     DIR, path.join(DIR, 'run_migrations.js'));
  return modulo.exports;
}

const FALLA = `-- migracion de prueba que falla a mitad
BEGIN;
CREATE TABLE zz_prueba_atomica (id INTEGER);
INSERT INTO zz_prueba_atomica VALUES (1);
SELECT esta_funcion_no_existe();
COMMIT;
`;

const OK = `-- migracion de prueba correcta, con dos bloques BEGIN/COMMIT
BEGIN;
CREATE TABLE zz_prueba_atomica (id INTEGER);
INSERT INTO zz_prueba_atomica VALUES (1);
COMMIT;
BEGIN;
ALTER TABLE zz_prueba_atomica ADD COLUMN nombre TEXT;
COMMIT;
`;

const DOWN = `BEGIN;
DROP TABLE IF EXISTS zz_prueba_atomica;
COMMIT;
`;

async function existeTabla(c, nombre) {
  const r = await c.query('SELECT to_regclass($1) AS t', ['public.' + nombre]);
  return r.rows[0].t !== null;
}

(async () => {
  const { aplicarMigracion, revertirMigracion } = cargarEjecutor();
  const client = await pool.connect();
  let fallos = 0;
  const check = (nombre, cond) => {
    console.log((cond ? '  OK   ' : '  FALLA') + '  ' + nombre);
    if (!cond) fallos += 1;
  };

  await client.query('DROP TABLE IF EXISTS zz_prueba_atomica');
  await client.query('DELETE FROM _migrations WHERE nombre LIKE $1', ['zz_%']);

  /* 1) Migración que falla a mitad */
  let error = null;
  try {
    await aplicarMigracion(client, 'zz_prueba_falla.sql', FALLA);
  } catch (e) { error = e; }
  check('la migración rota lanza error', !!error);
  check('la migración rota no crea la tabla (rollback real)', !(await existeTabla(client, 'zz_prueba_atomica')));
  const reg1 = await client.query('SELECT 1 FROM _migrations WHERE nombre=$1', ['zz_prueba_falla.sql']);
  check('la migración rota no deja registro en _migrations', reg1.rows.length === 0);

  /* 2) Migración correcta con dos bloques BEGIN/COMMIT */
  await aplicarMigracion(client, 'zz_prueba_ok.sql', OK);
  check('la migración correcta crea la tabla', await existeTabla(client, 'zz_prueba_atomica'));
  const reg2 = await client.query('SELECT 1 FROM _migrations WHERE nombre=$1', ['zz_prueba_ok.sql']);
  check('la migración correcta queda registrada', reg2.rows.length === 1);
  const col = await client.query(
    "SELECT 1 FROM information_schema.columns WHERE table_name='zz_prueba_atomica' AND column_name='nombre'"
  );
  check('el segundo bloque BEGIN/COMMIT se aplicó', col.rows.length === 1);

  /* 3) Reversión atómica */
  await revertirMigracion(client, 'zz_prueba_ok.sql', DOWN);
  check('el down.sql elimina la tabla', !(await existeTabla(client, 'zz_prueba_atomica')));
  const reg3 = await client.query('SELECT 1 FROM _migrations WHERE nombre=$1', ['zz_prueba_ok.sql']);
  check('el down.sql borra el registro', reg3.rows.length === 0);

  /* 4) El código real de verificación no queda en la base */
  const tablasZz = await client.query(
    "SELECT tablename FROM pg_tables WHERE tablename LIKE 'zz_%'"
  );
  check('no quedan tablas de prueba', tablasZz.rows.length === 0);

  client.release();
  await pool.end();
  console.log(fallos === 0 ? '\nATOMICIDAD: todas las comprobaciones pasaron.' : `\nATOMICIDAD: ${fallos} comprobaciones fallaron.`);
  process.exit(fallos === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
