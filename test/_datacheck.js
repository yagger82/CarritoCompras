'use strict';
require('./_env').cargarEnv();
const db = require('./backend/db');
(async () => {
  const c = await db.query(
    'SELECT id, empresa_id, tipo, etiqueta, valor, es_principal, es_whatsapp, activo, orden FROM contacto_empresa ORDER BY id'
  );
  console.log('=== contacto_empresa ===');
  c.forEach((r) => console.log(
    'id=' + r.id, '| tipo=' + r.tipo, '| es_wa=' + r.es_whatsapp, '| activo=' + r.activo,
    '| valor="' + (r.valor === null ? 'NULL' : r.valor) + '"'
  ));

  const r = await db.query('SELECT id, empresa_id, plataforma, url, activo, orden FROM red_social ORDER BY id');
  console.log('\n=== red_social ===');
  r.forEach((x) => console.log('id=' + x.id, '| plataforma=' + x.plataforma, '| activo=' + x.activo, '| url="' + x.url + '"'));

  const e = await db.queryOne('SELECT id, nombre, slogan, descripcion, fundacion FROM empresa WHERE activo=TRUE ORDER BY id LIMIT 1');
  console.log('\n=== empresa ===');
  console.log(JSON.stringify(e, null, 2));

  const p = await db.query('SELECT id, numero_pedido, estado, total::text AS total, created_at FROM pedido ORDER BY id DESC LIMIT 10');
  console.log('\n=== pedidos existentes: ' + p.length + ' ===');
  p.forEach((x) => console.log('id=' + x.id, x.numero_pedido, x.estado, x.total));
  await db.pool.end();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
