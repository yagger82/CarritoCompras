'use strict';
/**
 * SET DE PRUEBAS END-TO-END DEL CARRITO (10 casos)
 * =================================================
 * Recorre el ciclo completo: carga de catálogo → carrito → pedido.
 * Corre contra un servidor real por HTTP. Cada caso es independiente:
 * crea sus propios carritos y limpia lo que escribió en la base.
 *
 * Requisitos: servidor en marcha y PostgreSQL accesible (.env).
 *
 *   node _test_carrito_10casos.js
 *   node _test_carrito_10casos.js --solo 4      (ejecuta un caso)
 *
 * Aislamiento: NO usa el catálogo ni los precios reales; los casos que
 * necesitan precios concretos crean un producto propio y lo borran al final.
 */
'use strict';

const fs = require('fs');
const path = require('path');

/* ── Variables de entorno ─────────────────────────────── */
(function () {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  fs.readFileSync(f, 'utf8').split('\n').forEach((l) => {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  });
})();

const db = require('./backend/db');
const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

/* ── Utilidades de reporte ────────────────────────────── */
let fallos = 0;
let verificaciones = 0;

function check(nombre, condicion, detalle) {
  verificaciones += 1;
  const marca = condicion ? 'PASS' : 'FALLA';
  if (!condicion) fallos += 1;
  const cola = detalle ? '  [' + detalle + ']' : '';
  console.log(`    ${marca.padEnd(5)}  ${nombre}${cola}`);
}

async function api(method, ruta, cuerpo) {
  const opciones = { method, headers: {} };
  if (cuerpo !== undefined) {
    opciones.headers['Content-Type'] = 'application/json';
    opciones.body = JSON.stringify(cuerpo);
  }
  const resp = await fetch(BASE + ruta, opciones);
  let datos = null;
  try { datos = await resp.json(); } catch (_) { datos = null; }
  return { status: resp.status, datos };
}

const centavos = (v) => Math.round(Number(v) * 100);
const iguales = (a, b) => centavos(a) === centavos(b);

/* ── Registro de recursos para limpieza ───────────────── */
const tokensCreados = [];
const productosCreados = [];
const pedidosCreados = [];

async function nuevoCarrito() {
  const r = await api('POST', '/api/carritos', {});
  if (r.datos && r.datos.token) tokensCreados.push(r.datos.token);
  return r;
}

/** Crea un producto de prueba con precio controlado. */
let secuencia = 0;
async function productoPrueba({ precio = '1000.00', mostrar = true, activo = true, moneda = 'PYG' } = {}) {
  secuencia += 1;
  const sufijo = process.env.TEST_RUN_ID + '-' + secuencia;
  const cat = await db.queryOne(
    "SELECT c.id FROM categoria c JOIN rubro r ON r.id=c.rubro_id WHERE r.activo AND c.activo ORDER BY c.id LIMIT 1"
  );
  if (!cat) throw new Error('No hay categoría activa para crear productos de prueba');
  const fila = await db.queryOne(`
    INSERT INTO producto
      (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, activo, orden)
    VALUES ($1,$2,'Producto de prueba automatizada',$3,$4,$5,$6,$7)
    RETURNING id
  `, [cat.id, 'ZZ Test ' + sufijo, precio, moneda, mostrar, activo, 30000 + secuencia]);
  productosCreados.push(fila.id);
  return fila.id;
}

async function limpiar() {
  for (const id of productosCreados) {
    try {
      // pedido_detalle es histórico: si algo quedó atado, no se borra el producto.
      await db.query('DELETE FROM carrito_item WHERE producto_id = $1', [id]);
      await db.query('DELETE FROM producto WHERE id = $1', [id]);
    } catch (_) { /* el producto quedó referenciado por un pedido: se deja */ }
  }
  for (const token of tokensCreados) {
    try {
      await db.query(
        'DELETE FROM carrito WHERE token_sesion = $1 AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.carrito_id = carrito.id)',
        [token]
      );
    } catch (_) { /* ignorar */ }
  }
  for (const numero of pedidosCreados) {
    try {
      const p = await db.queryOne('SELECT id, carrito_id FROM pedido WHERE numero_pedido = $1', [numero]);
      if (!p) continue;
      await db.query('DELETE FROM pago WHERE pedido_id = $1', [p.id]);
      await db.query('DELETE FROM pedido_entrega WHERE pedido_id = $1', [p.id]);
      await db.query('DELETE FROM pedido_detalle WHERE pedido_id = $1', [p.id]);
      await db.query('DELETE FROM pedido WHERE id = $1', [p.id]);
      await db.query("UPDATE carrito SET estado='abierto' WHERE id = $1", [p.carrito_id]);
    } catch (_) { /* ignorar */ }
  }
}

/* ══════════════════════════════════════════════════════
   CASOS
   ══════════════════════════════════════════════════════ */

/** CASO 1 — El catálogo público trae productos y un id numérico usable. */
async function caso1() {
  const r = await api('GET', '/config');
  check('GET /config responde 200', r.status === 200, r.status);
  const productos = (r.datos && r.datos.productos) || [];
  check('el catálogo trae productos', productos.length > 0, productos.length + ' productos');

  const sinId = productos.filter((p) => !Number.isInteger(p.producto_id));
  check('todos los productos tienen producto_id entero', sinId.length === 0,
    sinId.length ? sinId.length + ' sin id' : 'todos ok');

  const idsUnicos = new Set(productos.map((p) => p.producto_id));
  check('los producto_id no se repiten', idsUnicos.size === productos.length,
    idsUnicos.size + '/' + productos.length);

  // El catálogo no debe filtrar el precio de productos que lo ocultan.
  const conPrecio = productos.filter((p) => p.precio !== null && p.precio !== undefined);
  const ocultosConPrecio = productos.filter((p) => p.mostrar_precio === false && p.precio !== null);
  check('ningún producto con precio oculto expone importe', ocultosConPrecio.length === 0,
    conPrecio.length + ' con precio visible de ' + productos.length);
}

/** CASO 2 — Crear carrito: token válido, estado abierto, vacío. */
async function caso2() {
  const r = await nuevoCarrito();
  check('POST /api/carritos responde 200/201', r.status === 200 || r.status === 201, r.status);
  const c = r.datos || {};
  check('devuelve un token de 64 hex', /^[a-f0-9]{64}$/.test(c.token || ''), (c.token || '').slice(0, 10) + '…');
  check('el carrito nace en estado abierto', c.estado === 'abierto', c.estado);
  check('el carrito nace vacío', Array.isArray(c.items) && c.items.length === 0);
  check('el subtotal inicial es cero', iguales(c.subtotal || 0, 0), c.subtotal);
  check('el carrito tiene fecha de expiración', !!c.expira_at, c.expira_at);

  const g = await api('GET', '/api/carritos/' + c.token);
  check('GET con ese token devuelve el mismo carrito', g.status === 200 && g.datos.token === c.token, g.status);
}

/** CASO 3 — Agregar producto con precio: importes calculados por el servidor. */
async function caso3() {
  const prod = await productoPrueba({ precio: '7700.00' });
  const c = (await nuevoCarrito()).datos;

  const r = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 3 });
  check('agregar producto responde 200', r.status === 200, r.status);
  const linea = (r.datos.items || []).find((i) => i.producto_id === prod);
  check('la línea aparece en el carrito', !!linea);
  check('la cantidad es la enviada', linea && linea.cantidad === 3, linea && linea.cantidad);
  check('el precio unitario es el del catálogo', linea && iguales(linea.precio_unitario, '7700.00'),
    linea && linea.precio_unitario);
  check('el subtotal de la línea es precio × cantidad', linea && iguales(linea.subtotal, '23100.00'),
    linea && linea.subtotal);
  check('el subtotal del carrito lo calcula el servidor', iguales(r.datos.subtotal, '23100.00'), r.datos.subtotal);

  // El cliente no puede imponer el precio.
  const manipulado = await api('POST', `/api/carritos/${c.token}/items`,
    { producto_id: prod, cantidad: 1, precio_unitario: '1.00' });
  const linea2 = (manipulado.datos.items || []).find((i) => i.producto_id === prod);
  check('enviar precio_unitario propio no altera el importe',
    iguales(linea2.precio_unitario, '7700.00'), linea2 && linea2.precio_unitario);
}

/** CASO 4 — Un producto sin precio publicado no se puede agregar. */
async function caso4() {
  const prod = await productoPrueba({ precio: '5000.00', mostrar: false });
  const c = (await nuevoCarrito()).datos;

  const r = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 1 });
  check('agregar producto con precio oculto se rechaza', r.status === 400, r.status);
  check('el motivo es precio_oculto', r.datos && r.datos.codigo === 'precio_oculto', r.datos && r.datos.codigo);

  const g = await api('GET', '/api/carritos/' + c.token);
  check('el carrito sigue vacío tras el rechazo', (g.datos.items || []).length === 0,
    (g.datos.items || []).length);

  // Producto sin precio en absoluto.
  const sinPrecio = await productoPrueba({ precio: null, mostrar: true });
  const r2 = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: sinPrecio, cantidad: 1 });
  check('un producto sin importe también se rechaza', r2.status === 400,
    r2.status + ' ' + (r2.datos && r2.datos.codigo));
}

/** CASO 5 — Cantidades, acumulación y límites. */
async function caso5() {
  const prod = await productoPrueba({ precio: '1000.00' });
  const c = (await nuevoCarrito()).datos;

  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 2 });
  const r2 = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 3 });
  const linea = (r2.datos.items || []).find((i) => i.producto_id === prod);
  check('agregar dos veces acumula la cantidad', linea && linea.cantidad === 5, linea && linea.cantidad);
  check('no duplica la línea, la suma', (r2.datos.items || []).length === 1, (r2.datos.items || []).length);

  const patch = await api('PATCH', `/api/carritos/${c.token}/items/${prod}`, { cantidad: 7 });
  const linea7 = (patch.datos.items || []).find((i) => i.producto_id === prod);
  check('PATCH fija la cantidad exacta', linea7 && linea7.cantidad === 7, linea7 && linea7.cantidad);

  const cero = await api('PATCH', `/api/carritos/${c.token}/items/${prod}`, { cantidad: 0 });
  check('cantidad 0 se rechaza', cero.status === 400, cero.status + ' ' + (cero.datos && cero.datos.codigo));

  const negativo = await api('PATCH', `/api/carritos/${c.token}/items/${prod}`, { cantidad: -2 });
  check('cantidad negativa se rechaza', negativo.status === 400, negativo.status);

  const exceso = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 999 });
  check('superar el máximo por producto se rechaza', exceso.status === 400,
    exceso.status + ' ' + (exceso.datos && exceso.datos.codigo));
}

/** CASO 6 — Quitar líneas y vaciar el carrito. */
async function caso6() {
  const a = await productoPrueba({ precio: '1100.00' });
  const b = await productoPrueba({ precio: '2200.00' });
  const c = (await nuevoCarrito()).datos;

  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: a, cantidad: 1 });
  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: b, cantidad: 1 });
  const g1 = await api('GET', '/api/carritos/' + c.token);
  check('el carrito tiene dos líneas', (g1.datos.items || []).length === 2, (g1.datos.items || []).length);

  const del = await api('DELETE', `/api/carritos/${c.token}/items/${a}`);
  check('DELETE de una línea responde 200', del.status === 200, del.status);
  check('quedan una línea', (del.datos.items || []).length === 1, (del.datos.items || []).length);
  check('el subtotal se recalcula', iguales(del.datos.subtotal, '2200.00'), del.datos.subtotal);

  const delOtra = await api('DELETE', `/api/carritos/${c.token}/items/${a}`);
  check('quitar una línea inexistente da 404', delOtra.status === 404,
    delOtra.status + ' ' + (delOtra.datos && delOtra.datos.codigo));

  const vaciar = await api('DELETE', `/api/carritos/${c.token}/items`);
  check('vaciar deja el carrito sin líneas', (vaciar.datos.items || []).length === 0,
    (vaciar.datos.items || []).length);
}

/** CASO 7 — Tokens inválidos y carritos inexistentes. */
async function caso7() {
  const malFormado = await api('GET', '/api/carritos/abc');
  check('token mal formado responde 400', malFormado.status === 400,
    malFormado.status + ' ' + (malFormado.datos && malFormado.datos.codigo));

  const inexistente = await api('GET', '/api/carritos/' + 'a'.repeat(64));
  check('token válido pero inexistente responde 404', inexistente.status === 404,
    inexistente.status + ' ' + (inexistente.datos && inexistente.datos.codigo));

  const agregarFantasma = await api('POST', `/api/carritos/${'b'.repeat(64)}/items`,
    { producto_id: 1, cantidad: 1 });
  check('no se puede agregar a un carrito inexistente', agregarFantasma.status === 404,
    agregarFantasma.status);

  const prodInexistente = await productoPrueba({ precio: '900.00' });
  const c = (await nuevoCarrito()).datos;
  const r = await api('POST', `/api/carritos/${c.token}/items`,
    { producto_id: 99999999, cantidad: 1 });
  check('agregar un producto inexistente responde 404', r.status === 404,
    r.status + ' ' + (r.datos && r.datos.codigo));
  void prodInexistente;
}

/** CASO 8 — Validación de los datos del comprador. */
async function caso8() {
  const prod = await productoPrueba({ precio: '1000.00' });
  const c = (await nuevoCarrito()).datos;
  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 1 });

  const base = { modalidad: 'retiro_local', metodo_pago: 'pago_al_retirar', precios_confirmados: [] };

  const sinNombre = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, base, { telefono: '0981123456' }));
  check('pedido sin nombre se rechaza', sinNombre.status === 400,
    sinNombre.status + ' ' + (sinNombre.datos && sinNombre.datos.codigo));

  const sinTelefono = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, base, { nombre: 'Ana Test' }));
  check('pedido sin teléfono se rechaza', sinTelefono.status === 400, sinTelefono.status);

  const telCorto = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, base, { nombre: 'Ana Test', telefono: '12' }));
  check('teléfono demasiado corto se rechaza', telCorto.status === 400,
    telCorto.status + ' ' + (telCorto.datos && telCorto.datos.codigo));

  const correoMalo = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, base, { nombre: 'Ana Test', telefono: '0981123456', correo: 'no-es-correo' }));
  check('correo inválido se rechaza', correoMalo.status === 400,
    correoMalo.status + ' ' + (correoMalo.datos && correoMalo.datos.codigo));

  const entrega = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, base, { nombre: 'Ana Test', telefono: '0981123456', modalidad: 'entrega' }));
  check('entrega a domicilio se rechaza con mensaje claro', entrega.status === 400,
    entrega.status + ' ' + (entrega.datos && entrega.datos.codigo));
  check('el mensaje explica el retiro en local',
    /retirar|retiro|local/i.test((entrega.datos && entrega.datos.error) || ''),
    (entrega.datos && entrega.datos.error || '').slice(0, 55) + '…');

  const g = await api('GET', '/api/carritos/' + c.token);
  check('ningún rechazo alteró el carrito', (g.datos.items || []).length === 1 && g.datos.estado === 'abierto',
    g.datos.estado + ' / ' + (g.datos.items || []).length + ' línea');
}

/** CASO 9 — Blindaje de precios: confirmación obligatoria y detección de cambio. */
async function caso9() {
  const prod = await productoPrueba({ precio: '10000.00' });
  const c = (await nuevoCarrito()).datos;
  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: prod, cantidad: 2 });

  const datos = { nombre: 'Beto Test', telefono: '0981999888', modalidad: 'retiro_local', metodo_pago: 'pago_al_retirar' };

  const sinConfirmar = await api('POST', `/api/carritos/${c.token}/pedido`, datos);
  check('sin precios_confirmados responde 409', sinConfirmar.status === 409,
    sinConfirmar.status + ' ' + (sinConfirmar.datos && sinConfirmar.datos.codigo));
  check('el código es confirmacion_precios_requerida',
    sinConfirmar.datos && sinConfirmar.datos.codigo === 'confirmacion_precios_requerida',
    sinConfirmar.datos && sinConfirmar.datos.codigo);
  check('el 409 trae el resumen para mostrar al cliente',
    !!(sinConfirmar.datos && sinConfirmar.datos.resumen),
    sinConfirmar.datos && sinConfirmar.datos.resumen && sinConfirmar.datos.resumen.subtotal);

  const precioFalso = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, datos, { precios_confirmados: [{ producto_id: prod, precio_unitario: '1.00' }] }));
  check('un precio manipulado se rechaza con 409', precioFalso.status === 409,
    precioFalso.status + ' ' + (precioFalso.datos && precioFalso.datos.codigo));
  check('el código es precio_cambiado',
    precioFalso.datos && precioFalso.datos.codigo === 'precio_cambiado',
    precioFalso.datos && precioFalso.datos.codigo);

  const prodAjeno = await productoPrueba({ precio: '500.00' });
  const intruso = await api('POST', `/api/carritos/${c.token}/pedido`,
    Object.assign({}, datos, { precios_confirmados: [
      { producto_id: prod, precio_unitario: '10000.00' },
      { producto_id: prodAjeno, precio_unitario: '500.00' },
    ] }));
  check('confirmar un producto que no está en el carrito se rechaza', intruso.status === 400,
    intruso.status + ' ' + (intruso.datos && intruso.datos.codigo));

  const g = await api('GET', '/api/carritos/' + c.token);
  check('el carrito sigue abierto tras los rechazos', g.datos.estado === 'abierto', g.datos.estado);
}

/** CASO 10 — Pedido completo: totales, estados, idempotencia y bloqueo. */
async function caso10() {
  const a = await productoPrueba({ precio: '12500.00' });
  const b = await productoPrueba({ precio: '3300.00' });
  const c = (await nuevoCarrito()).datos;

  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: a, cantidad: 2 }); // 25000
  await api('POST', `/api/carritos/${c.token}/items`, { producto_id: b, cantidad: 3 }); //  9900
  const esperado = '34900.00';

  const r = await api('POST', `/api/carritos/${c.token}/pedido`, {
    nombre: 'Carla Test',
    telefono: '0981222333',
    correo: 'carla@test.com',
    observacion: 'Retiro el sábado por la mañana.',
    modalidad: 'retiro_local',
    metodo_pago: 'pago_al_retirar',
    precios_confirmados: [
      { producto_id: a, precio_unitario: '12500.00' },
      { producto_id: b, precio_unitario: '3300.00' },
    ],
  });
  if (r.datos && r.datos.numero_pedido) pedidosCreados.push(r.datos.numero_pedido);

  check('el pedido se crea con 201', r.status === 201, r.status);
  const p = r.datos || {};
  check('devuelve número de pedido SA-YYYYMMDD-XXXXXX', /^SA-\d{8}-[0-9A-F]{6}$/.test(p.numero_pedido || ''),
    p.numero_pedido);
  check('el total lo calcula el servidor', iguales(p.total, esperado), p.total + ' esperado ' + esperado);
  check('el subtotal coincide con las líneas', iguales(p.subtotal, esperado), p.subtotal);
  check('el retiro no cobra envío', iguales(p.costo_entrega || 0, 0), p.costo_entrega);
  check('el pedido queda pendiente de confirmación', p.estado === 'pendiente_confirmacion', p.estado);
  check('la modalidad registrada es retiro_local', p.modalidad === 'retiro_local', p.modalidad);
  check('el pago queda pendiente', p.estado_pago === 'pendiente', p.estado_pago);
  check('el detalle tiene dos líneas', (p.items || []).length === 2, (p.items || []).length);

  const lineaA = (p.items || []).find((i) => i.producto_id === a);
  check('el detalle guarda el nombre y el importe vigente',
    lineaA && iguales(lineaA.precio_unitario, '12500.00') && lineaA.cantidad === 2,
    lineaA && lineaA.precio_unitario + ' × ' + lineaA.cantidad);

  // Idempotencia: reenviar no duplica.
  const reenvio = await api('POST', `/api/carritos/${c.token}/pedido`, {
    nombre: 'Carla Test', telefono: '0981222333',
    modalidad: 'retiro_local', metodo_pago: 'pago_al_retirar', precios_confirmados: [],
  });
  check('reenviar devuelve el mismo pedido', reenvio.datos && reenvio.datos.numero_pedido === p.numero_pedido,
    reenvio.datos && reenvio.datos.numero_pedido);

  const totalPedidos = await db.queryOne(
    'SELECT count(*)::int AS n FROM pedido p JOIN carrito k ON k.id = p.carrito_id WHERE k.token_sesion = $1',
    [c.token]
  );
  check('no se creó un segundo pedido', totalPedidos.n === 1, totalPedidos.n + ' pedido(s)');

  const g = await api('GET', '/api/carritos/' + c.token);
  check('el carrito queda cerrado', g.datos.estado === 'convertido', g.datos.estado);

  const tras = await api('POST', `/api/carritos/${c.token}/items`, { producto_id: a, cantidad: 1 });
  check('el carrito convertido no admite cambios', tras.status === 409,
    tras.status + ' ' + (tras.datos && tras.datos.codigo));
}

/* ══════════════════════════════════════════════════════
   EJECUCIÓN
   ══════════════════════════════════════════════════════ */

const CASOS = [
  ['Catálogo público: productos y identificadores válidos', caso1],
  ['Creación de carrito: token, estado e importes iniciales', caso2],
  ['Agregar producto con precio: cálculo del servidor', caso3],
  ['Producto sin precio publicado: rechazo controlado', caso4],
  ['Cantidades: acumulación, PATCH y límites', caso5],
  ['Quitar líneas y vaciar el carrito', caso6],
  ['Tokens inválidos y recursos inexistentes', caso7],
  ['Validación de los datos del comprador', caso8],
  ['Blindaje de precios: confirmación obligatoria', caso9],
  ['Pedido completo: totales, idempotencia y bloqueo', caso10],
];

(async () => {
  // Identificador único para no chocar con datos reales.
  process.env.TEST_RUN_ID = Date.now().toString(36).toUpperCase();

  console.log('');
  console.log('══════════════════════════════════════════════════════════');
  console.log(' PRUEBAS E2E DEL CARRITO — 10 CASOS');
  console.log(' Servidor: ' + BASE);
  console.log(' Ejecución: ' + process.env.TEST_RUN_ID);
  console.log('══════════════════════════════════════════════════════════');

  const solo = process.argv.indexOf('--solo');
  const filtro = solo !== -1 ? parseInt(process.argv[solo + 1], 10) : null;

  let ejecutados = 0;
  for (let i = 0; i < CASOS.length; i += 1) {
    const numero = i + 1;
    if (filtro !== null && filtro !== numero) continue;
    ejecutados += 1;
    const [titulo, fn] = CASOS[i];
    console.log('');
    console.log(` CASO ${numero}/10 — ${titulo}`);
    console.log(' ' + '─'.repeat(56));
    try {
      await fn();
    } catch (e) {
      fallos += 1;
      verificaciones += 1;
      console.log('    FALLA  el caso lanzó una excepción: ' + e.message);
      console.log('           ' + (e.stack || '').split('\n')[1].trim());
    }
  }

  await limpiar();
  await db.pool.end();

  console.log('');
  console.log('══════════════════════════════════════════════════════════');
  if (fallos === 0) {
    console.log(` RESULTADO: las ${verificaciones} comprobaciones pasaron (${ejecutados} casos).`);
  } else {
    console.log(` RESULTADO: ${fallos} de ${verificaciones} comprobaciones FALLARON (${ejecutados} casos).`);
  }
  console.log('══════════════════════════════════════════════════════════');
  console.log('');
  process.exit(fallos === 0 ? 0 : 1);
})().catch((e) => {
  console.error('ERROR FATAL:', e.message);
  process.exit(1);
});
