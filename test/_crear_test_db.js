'use strict';
/* Crea la base de pruebas san_antonio_test si no existe. Solo para verificación. */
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
const admin = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: parseInt(process.env.PGPORT || '5432', 10),
  database: 'postgres',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
});
(async () => {
  const existe = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', ['san_antonio_test']);
  if (existe.rows.length) {
    console.log('san_antonio_test ya existe');
  } else {
    await admin.query('CREATE DATABASE san_antonio_test');
    console.log('san_antonio_test creada');
  }
  await admin.end();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
