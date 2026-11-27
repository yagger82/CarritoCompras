'use strict';
/*
 * Prueba de CLIC REAL en un DOM simulado (jsdom).
 * Carga index.html tal como lo sirve el servidor, ejecuta los scripts y
 * simula los clics del visitante. No forma parte del producto.
 */
const { JSDOM, VirtualConsole } = require('jsdom');

const BASE = 'http://127.0.0.1:3000';
let fallos = 0;
const check = (n, c, x) => {
  console.log((c ? '  OK   ' : '  FALLA') + '  ' + n + (x ? '  -> ' + x : ''));
  if (!c) fallos += 1;
};
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const html = await (await fetch(BASE + '/')).text();

  // Consola del navegador: cualquier error de JS debe verse aquí.
  const errores = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errores.push('jsdomError: ' + e.message));
  vc.on('error', (...a) => errores.push('console.error: ' + a.join(' ')));

  // jsdom NO implementa fetch. Hay que inyectarlo ANTES de que se ejecute el
  // <script> inline que llama a fetch('/config'); si no, revienta con
  // ReferenceError y CONFIG nunca se puebla. beforeParse corre justo a tiempo.
  const dom = new JSDOM(html, {
    url: BASE + '/',
    runScripts: 'dangerously',
    resources: undefined,       // no descargar CSS/fuentes externas
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o) => fetch(new URL(u, BASE).href, o);
    },
  });

  const { window } = dom;
  window.HTMLCanvasElement.prototype.getContext = () => null;

  // Carga manual de js/carrito.js (jsdom no descarga resources).
  const js = await (await fetch(BASE + '/js/carrito.js')).text();

  // Da tiempo a que el <script> inline resuelva /config y pinte el catálogo.
  await esperar(1200);

  // `CONFIG` se declara con const dentro del <script>: no vive en window.
  // Se comprueba el resultado real del render, que es lo que importa.
  const tarjetas = window.document.querySelectorAll('#price-grid [data-producto-card]');
  check('el catálogo se renderizó desde /config', tarjetas.length > 0, String(tarjetas.length) + ' tarjetas');

  const tel = window.document.getElementById('info-telefono');
  check('los datos de contacto se rellenaron', tel && tel.textContent.trim().length > 5,
    tel && tel.textContent.trim());

  // Ejecuta carrito.js dentro del DOM.
  const scriptEl = window.document.createElement('script');
  scriptEl.textContent = js;
  window.document.body.appendChild(scriptEl);
  await esperar(300);

  check('window.Carrito existe', typeof window.Carrito === 'object' && window.Carrito !== null);
  check('no hubo errores de JS al cargar', errores.length === 0, errores.join(' | '));

  // ── Botones "Agregar" en el catálogo ──
  const botonesAgregar = window.document.querySelectorAll('[data-add-cart]');
  check('hay botones Agregar en las tarjetas', botonesAgregar.length > 0, String(botonesAgregar.length));

  const btnCarrito = window.document.getElementById('btn-carrito');
  check('existe el botón del carrito', !!btnCarrito);

  // ── CLIC 1: agregar un producto ──
  const primero = botonesAgregar[0];
  const idProducto = primero.getAttribute('data-add-cart');
  console.log('       agregando producto_id=' + idProducto);

  // Intercepta el fetch para ver si agregar() llega a la red.
  const peticiones = [];
  const fetchOriginal = window.fetch;
  window.fetch = (u, o) => {
    peticiones.push((o && o.method ? o.method : 'GET') + ' ' + u);
    return fetchOriginal(u, o);
  };

  primero.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await esperar(1500);
  console.log('       peticiones HTTP vistas: ' + (peticiones.join(', ') || '(ninguna)'));

  const carritoActual = window.document.getElementById('carrito-contador');
  check('el contador del carrito sube a 1', carritoActual && carritoActual.textContent === '1',
    carritoActual && carritoActual.textContent);
  check('el badge se hace visible', carritoActual && carritoActual.classList.contains('visible'));

  // ── CLIC 2: abrir el panel ──
  btnCarrito.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await esperar(200);
  const panel = window.document.getElementById('carrito-panel');
  check('el panel se abre al hacer clic', panel && panel.classList.contains('open'));
  check('el panel es visible para lectores de pantalla',
    panel && panel.getAttribute('aria-hidden') === 'false');

  const lineas = window.document.querySelectorAll('#carrito-cuerpo .cart-line');
  check('el panel muestra 1 línea', lineas.length === 1, String(lineas.length));

  const textoPanel = (window.document.getElementById('carrito-cuerpo') || {}).textContent || '';
  check('la línea muestra un nombre de producto', textoPanel.trim().length > 5, textoPanel.trim().slice(0, 60));

  // ── CLIC 3: botón + dentro del panel ──
  const mas = window.document.querySelector('#carrito-cuerpo [data-accion="mas"]');
  check('existe el botón + en el panel', !!mas);
  if (mas) {
    mas.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await esperar(1500);
    const cont = window.document.getElementById('carrito-contador');
    check('el contador sube a 2 tras pulsar +', cont && cont.textContent === '2', cont && cont.textContent);
  }

  // ── Botón "Continuar con el pedido" ──
  const seguir = window.document.getElementById('btn-ir-pedido');
  check('existe el botón Continuar con el pedido', !!seguir);

  // ── Errores acumulados durante los clics ──
  check('sin errores de JS durante los clics', errores.length === 0, errores.join(' | '));

  // ── Cierre del panel ──
  const cerrar = window.document.getElementById('cerrar-carrito');
  cerrar.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await esperar(150);
  check('el panel se cierra', panel && !panel.classList.contains('open'));

  console.log(fallos === 0 ? '\nCLIC: todas las comprobaciones pasaron.' : '\nCLIC: ' + fallos + ' fallaron.');
  dom.window.close();
  process.exit(fallos === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
