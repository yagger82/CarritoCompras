'use strict';
const http = require('http');
const fs = require('fs'), path = require('path');

(function(){
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  fs.readFileSync(f,'utf8').split('\n').forEach(l => {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g,'');
  });
})();

const PASS = process.env.ADMIN_PASSWORD || '';
const H = '127.0.0.1', PORT = 3000;

function req(method, u, body, cookie) {
  return new Promise(resolve => {
    const headers = {};
    if (body)   { headers['Content-Type']='application/json'; headers['Content-Length']=Buffer.byteLength(body); }
    if (cookie) headers['Cookie'] = cookie;
    const r = http.request({ hostname:H, port:PORT, path:u, method, headers }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve({ s: res.statusCode, b: d, h: res.headers }));
    });
    r.on('error', e => resolve({ s: 0, b: e.message, h: {} }));
    if (body) r.write(body);
    r.end();
  });
}

async function run() {
  const results = [];

  // 1. GET /config desde PostgreSQL
  const r1 = await req('GET', '/config');
  let cfg = {};
  try { cfg = JSON.parse(r1.b); } catch(e) { console.error('Error parsing /config:', r1.b.substring(0,200)); }
  results.push(['GET /config → 200',                     r1.s === 200]);
  results.push(['config.rubros es array con ≥2 rubros',  Array.isArray(cfg.rubros) && cfg.rubros.length >= 2]);
  results.push(['config.productos tiene ≥9 productos',   Array.isArray(cfg.productos) && cfg.productos.length >= 9]);
  results.push(['config.empresa.nombre = San Antonio',   cfg.empresa?.nombre === 'San Antonio']);
  results.push(['config.categorias tiene cuadernos',     !!cfg.categorias?.cuadernos]);
  results.push(['Rubro libreria activo en rubros',        cfg.rubros?.some(r => r.slug === 'libreria' && r.activo)]);

  // 2. Precio: Cuaderno tiene 9500 (mostrar_precio=true)
  const cuaderno = cfg.productos?.find(p => p.nombre.includes('Cuaderno universitario'));
  results.push(['Cuaderno precio=9500',                  cuaderno?.precio === 9500]);

  // 3. Sin precio: Mochila tiene precio=null (mostrar_precio=false)
  const mochila = cfg.productos?.find(p => p.nombre.includes('Mochila'));
  results.push(['Mochila precio=null',                   mochila?.precio === null]);

  // 4. API Rubros pública
  const r2 = await req('GET', '/api/rubros');
  let rubros = [];
  try { rubros = JSON.parse(r2.b); } catch(e) {}
  results.push(['GET /api/rubros → 200',                 r2.s === 200]);
  results.push(['Rubro libreria en DB',                  rubros.some(r => r.slug === 'libreria')]);
  results.push(['Rubro ferreteria en DB',                rubros.some(r => r.slug === 'ferreteria')]);

  // 5. API Categorías pública
  const r3 = await req('GET', '/api/categorias');
  let cats = [];
  try { cats = JSON.parse(r3.b); } catch(e) {}
  results.push(['GET /api/categorias → 200',             r3.s === 200]);
  results.push(['Categoría cuadernos en DB',             cats.some(c => c.slug === 'cuadernos')]);

  // 6. POST sin auth → 401
  const r4 = await req('POST', '/api/rubros', JSON.stringify({nombre:'X',slug:'x'}));
  results.push(['POST /api/rubros sin sesión → 401',     r4.s === 401]);

  // 7. Login
  const lb = JSON.stringify({ password: PASS });
  const rl = await req('POST', '/login', lb);
  const cookie = ((rl.h['set-cookie'] || [])[0] || '').split(';')[0];
  results.push(['Login correcto → 200',                  rl.s === 200]);

  // 8. Crear rubro con auth
  const nuevoSlug = 'test-rubro-' + Date.now();
  const r5 = await req('POST', '/api/rubros',
    JSON.stringify({ nombre:'Rubro Test', slug: nuevoSlug, icono:'bi-tag',
                     color:'#1a3a5c', bg:'#e8edf4', activo:true, orden:99 }),
    cookie
  );
  const nuevoRubro = (() => { try { return JSON.parse(r5.b); } catch(e) { return {}; } })();
  results.push(['POST /api/rubros con auth → 201',       r5.s === 201]);
  results.push(['Nuevo rubro tiene id',                  !!nuevoRubro.id]);

  // 9. Toggle rubro → inactivo
  if (nuevoRubro.id) {
    const r6 = await req('PATCH', `/api/rubros/${nuevoRubro.id}/toggle`,
      JSON.stringify({ activo: false }), cookie);
    const toggled = (() => { try { return JSON.parse(r6.b); } catch(e) { return {}; } })();
    results.push(['PATCH toggle rubro → activo:false',   r6.s === 200 && toggled.activo === false]);

    // 10. Config público no incluye el rubro inactivo
    const r7 = await req('GET', '/config');
    let cfg2 = {};
    try { cfg2 = JSON.parse(r7.b); } catch(e) {}
    results.push(['Rubro inactivo no aparece en /config', !cfg2.rubros?.some(r => r.slug === nuevoSlug)]);
  }

  // 11. Crear categoría asociada a rubro existente
  const rubroLibId = rubros.find(r => r.slug === 'libreria')?.id;
  if (rubroLibId) {
    const r8 = await req('POST', '/api/categorias',
      JSON.stringify({ rubro_id: rubroLibId, nombre:'Cat Test', slug:'cat-test-'+Date.now(),
                       icono:'bi-tag', color:'#1a3a5c', bg:'#e8edf4', activo:true, orden:99 }),
      cookie
    );
    results.push(['POST /api/categorias → 201',          r8.s === 201]);
  }

  // 12. Crear producto
  const catCuadId = cats.find(c => c.slug === 'cuadernos')?.id;
  if (catCuadId) {
    const r9 = await req('POST', '/api/productos',
      JSON.stringify({ categoria_id: catCuadId, nombre:'Prod Test', descripcion:'test',
                       precio: 15000, moneda:'PYG', mostrar_precio:true,
                       imagen_url:'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?auto=format&fit=crop&w=400&q=80',
                       destacado:false, activo:true, orden:99 }),
      cookie
    );
    const nuevoProd = (() => { try { return JSON.parse(r9.b); } catch(e) { return {}; } })();
    results.push(['POST /api/productos → 201',           r9.s === 201]);

    // Toggle producto → inactivo → no aparece en /config
    if (nuevoProd.id) {
      await req('PATCH', `/api/productos/${nuevoProd.id}/toggle`,
        JSON.stringify({ activo: false }), cookie);
      const r10 = await req('GET', '/config');
      let cfg3 = {};
      try { cfg3 = JSON.parse(r10.b); } catch(e) {}
      results.push(['Producto inactivo no aparece en /config',
        !cfg3.productos?.some(p => p.nombre === 'Prod Test')]);
    }
  }

  // Imprimir
  console.log('\n  ════════════════════════════════════════');
  console.log('    TEST INTEGRACIÓN POSTGRESQL — San Antonio');
  console.log('  ════════════════════════════════════════\n');
  let pass = 0, fail = 0;
  results.forEach(([label, ok]) => {
    console.log('  ' + (ok ? 'PASS' : 'FAIL') + '  ' + label);
    if (ok) pass++; else fail++;
  });
  console.log(`\n  ${pass} PASS / ${fail} FAIL\n`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error('Error en test:', e.message); process.exit(1); });
