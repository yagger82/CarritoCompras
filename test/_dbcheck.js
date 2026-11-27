'use strict';
require('./_env').cargarEnv();
console.log('PGPASSWORD cargada:', (process.env.PGPASSWORD || '').length, 'caracteres');
console.log('PGDATABASE:', process.env.PGDATABASE);
const db = require('./backend/db');
(async () => {
  try {
    const r = await db.queryOne('SELECT current_database() AS db');
    console.log('DB OK ->', r.db);
    const t = await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
    );
    console.log('tablas:', t.map((x) => x.table_name).join(', '));
    const m = await db.query('SELECT nombre FROM _migrations ORDER BY nombre');
    console.log('migraciones:', m.map((x) => x.nombre).join(', '));
  } catch (e) {
    console.log('DB ERROR:', e.message);
  }
  await db.pool.end();
})();
