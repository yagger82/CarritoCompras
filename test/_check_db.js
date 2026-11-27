'use strict';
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
const { Pool } = require('pg');
const { opcionesPool } = require('./backend/pg_config');
const pool = new Pool(opcionesPool());
(async () => {
  const d = await pool.query('SELECT current_database() AS db, version() AS v');
  console.log('BD:', d.rows[0].db);
  const l = await pool.query('SELECT datname FROM pg_database WHERE datistemplate = FALSE ORDER BY datname');
  console.log('Bases:', l.rows.map((r) => r.datname).join(', '));
  const m = await pool.query('SELECT nombre FROM _migrations ORDER BY nombre').catch(() => ({ rows: [] }));
  console.log('Migraciones:', m.rows.map((r) => r.nombre).join(', ') || '(ninguna)');
  const p = await pool.query('SELECT count(*)::int AS n FROM producto').catch(() => ({ rows: [{ n: -1 }] }));
  console.log('Productos:', p.rows[0].n);
  await pool.end();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
