'use strict';
const fs = require('fs');
const path = require('path');
fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n').forEach((l) => {
  const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
});
const db = require('./backend/db');
(async () => {
  const r = await db.query(
    "SELECT column_name, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'producto' ORDER BY ordinal_position"
  );
  r.forEach((c) => console.log(c.column_name.padEnd(18), 'null=' + c.is_nullable, 'def=' + (c.column_default || '-')));
  await db.pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
