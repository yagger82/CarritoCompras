/**
 * Carrito de compras de la landing pública.
 *
 * El token del carrito lo genera el servidor (POST /api/carritos) y se guarda
 * en localStorage solo para que el visitante recupere su carrito al volver.
 * Los importes que se muestran aquí son una previsualización: el total real
 * lo calcula el servidor al confirmar el pedido (POST /api/carritos/:token/pedido)
 * consultando el precio vigente de cada producto.
 *
 * No se inventan precios: si un producto no tiene precio visible, se muestra
 * "Consultar precio" y no se puede agregar al carrito.
 */
(function () {
  'use strict';

  var CLAVE_TOKEN = 'sanantonio_carrito_token';

  /** Estado local mínimo. `carrito` es la respuesta del servidor. */
  var estado = {
    carrito: null,
    cargando: false,
    registrando: false,
    recuperando: false,
    vaciando: false,
    preciosCambiados: false,
  };

  /** init() es idempotente: renderPage y el arranque propio pueden llamarlo. */
  var iniciado = false;

  /**
   * Las mutaciones (agregar, cambiar cantidad, quitar, vaciar y registrar)
   * pasan por esta cola. Nunca hay dos solicitudes simultáneas y una respuesta
   * atrasada no puede pisar el estado de una operación posterior.
   */
  var colaOperaciones = Promise.resolve();
  var creandoCarrito = null;

  function enCola(tarea) {
    var turno = colaOperaciones.then(
      function () { return tarea(); },
      function () { return tarea(); }
    );
    colaOperaciones = turno.then(function () {}, function () {});
    return turno;
  }

  /* ── Utilidades ───────────────────────────────────────── */

  function formatoMonto(valor, moneda) {
    var mon = String(moneda || 'PYG').trim() || 'PYG';
    var n = Number(valor);
    if (!isFinite(n)) return '—';
    try {
      var dec = (mon === 'PYG' && Math.round(n * 100) % 100 === 0) ? 0 : 2;
      return new Intl.NumberFormat('es-PY', {
        style: 'currency', currency: mon, maximumFractionDigits: dec,
      }).format(n);
    } catch (e) {
      return 'Gs. ' + n;
    }
  }

  function escaparHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function leerToken() {
    try { return localStorage.getItem(CLAVE_TOKEN) || null; } catch (e) { return null; }
  }

  function guardarToken(token) {
    try {
      if (token) localStorage.setItem(CLAVE_TOKEN, token);
      else localStorage.removeItem(CLAVE_TOKEN);
    } catch (e) { /* almacenamiento no disponible: el carrito vive solo en memoria */ }
  }

  var TOKEN_VALIDO = /^[a-f0-9]{64}$/;

  /** Petición JSON con manejo uniforme de errores del API de carrito. */
  async function peticion(method, ruta, cuerpo) {
    var opciones = { method: method, headers: {} };
    if (cuerpo !== undefined) {
      opciones.headers['Content-Type'] = 'application/json';
      opciones.body = JSON.stringify(cuerpo);
    }
    var resp;
    try {
      resp = await fetch(ruta, opciones);
    } catch (e) {
      var red = new Error('No pudimos conectar con la tienda. Revisa tu conexión e intenta de nuevo.');
      red.codigo = 'sin_conexion';
      throw red;
    }
    var datos = null;
    try { datos = await resp.json(); } catch (e) { datos = null; }
    if (!resp.ok) {
      var err = new Error((datos && datos.error) || 'No se pudo completar la operación.');
      err.codigo = (datos && datos.codigo) || 'error';
      err.status = resp.status;
      // La API adjunta datos útiles en los 409 (resumen vigente,
      // productos_afectados, etc.). Sin copiarlos el carrito no podría
      // mostrar el precio anterior/vigente ni actualizar el total.
      if (datos && typeof datos === 'object') {
        Object.keys(datos).forEach(function (clave) {
          if (clave !== 'error' && clave !== 'codigo' && clave !== 'status') {
            err[clave] = datos[clave];
          }
        });
      }
      throw err;
    }
    return datos;
  }

  /* ── Acceso al catálogo público ───────────────────────── */

  /**
   * `CONFIG` se declara con const dentro de <script id="site-config">, así que
   * NO es window.CONFIG. El catálogo y la pantalla de éxito leen la misma
   * referencia que expone la landing en window.ConfigWeb.
   */
  function configActual() {
    if (window.ConfigWeb && typeof window.ConfigWeb.get === 'function') {
      return window.ConfigWeb.get() || {};
    }
    return (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : (window.CONFIG || {});
  }

  function productosCatalogo() {
    var cfg = configActual();
    return Array.isArray(cfg.productos) ? cfg.productos : [];
  }

  /** Busca un producto del catálogo por su id numérico de base de datos. */
  function buscarProducto(productoId) {
    var id = Number(productoId);
    return productosCatalogo().filter(function (p) {
      return Number(p.producto_id) === id;
    })[0] || null;
  }

  function precioVisible(producto) {
    if (!producto) return null;
    var n = Number(producto.precio);
    return (producto.precio !== null && producto.precio !== undefined && isFinite(n)) ? n : null;
  }

  function agregable(producto) {
    return !!producto && producto.activo !== false && precioVisible(producto) !== null;
  }

  /* ── Líneas locales (para pintar la tarjeta de producto) ─ */

  function lineaPorProducto(productoId) {
    var c = estado.carrito;
    if (!c || !Array.isArray(c.items)) return null;
    var id = Number(productoId);
    return c.items.filter(function (it) { return Number(it.producto_id) === id; })[0] || null;
  }

  /* ── Render del contador ──────────────────────────────── */

  function totalUnidades() {
    var c = estado.carrito;
    if (!c || !Array.isArray(c.items)) return 0;
    return c.items.reduce(function (acc, it) {
      return acc + (Number(it.cantidad) || 0);
    }, 0);
  }

  function actualizarContador() {
    var badge = document.getElementById('carrito-contador');
    if (!badge) return;
    var n = totalUnidades();
    badge.textContent = String(n);
    badge.classList.toggle('visible', n > 0);
    var boton = document.getElementById('btn-carrito');
    if (boton) {
      boton.setAttribute('aria-label',
        n > 0 ? 'Abrir el carrito de compras, ' + n + (n === 1 ? ' producto' : ' productos')
              : 'Abrir el carrito de compras');
    }
  }

  /* ── Render del panel lateral ─────────────────────────── */

  function lineaHtml(item) {
    var p = buscarProducto(item.producto_id);
    var nombre = (p && p.nombre) || item.nombre || item.nombre_producto || 'Producto';
    var precioNum = Number(item.precio_unitario);
    var precio = (item.precio_unitario === null || item.precio_unitario === undefined || !isFinite(precioNum))
      ? null : precioNum;
    var cantidad = Number(item.cantidad) || 0;
    var moneda = item.moneda || 'PYG';
    var subtotal = precio === null ? null : precio * cantidad;
    var puedeMas = !(p && Number(p.controla_stock) === 1 && !p.disponible);
    return '<div class="cart-line" data-producto="' + escaparHtml(item.producto_id) + '">' +
      '<div class="cart-line-info">' +
        '<h3>' + escaparHtml(nombre) + '</h3>' +
        '<div class="line-price">' + (precio === null ? 'Precio a confirmar' : escaparHtml(formatoMonto(precio, moneda)) + ' c/u') + '</div>' +
        '<div class="qty-control" role="group" aria-label="Cantidad de ' + escaparHtml(nombre) + '">' +
          '<button type="button" data-accion="menos" data-producto="' + escaparHtml(item.producto_id) + '"' +
            ' aria-label="Quitar una unidad de ' + escaparHtml(nombre) + '">&minus;</button>' +
          '<span class="qty-value" aria-live="polite">' + cantidad + '</span>' +
          '<button type="button" data-accion="mas" data-producto="' + escaparHtml(item.producto_id) + '"' +
            (puedeMas ? '' : ' disabled') +
            ' aria-label="Agregar una unidad de ' + escaparHtml(nombre) + '">+</button>' +
        '</div>' +
        '<div class="line-subtotal">' +
          (subtotal === null ? 'Consultar precio' : escaparHtml(formatoMonto(subtotal, moneda))) +
        '</div>' +
      '</div>' +
      '<button type="button" class="btn-remove" data-accion="quitar" data-producto="' + escaparHtml(item.producto_id) + '"' +
        ' aria-label="Quitar ' + escaparHtml(nombre) + ' del carrito">' +
        '<i class="bi bi-x-lg" aria-hidden="true"></i></button>' +
    '</div>';
  }

  function renderPanel() {
    var cuerpo = document.getElementById('carrito-cuerpo');
    var pie = document.getElementById('carrito-pie');
    if (!cuerpo) return;

    var c = estado.carrito;
    if (estado.cargando && !c) {
      cuerpo.innerHTML = '<div class="cart-empty"><i class="bi bi-arrow-repeat" aria-hidden="true"></i>' +
        'Cargando tu carrito…</div>';
      if (pie) pie.innerHTML = '';
      return;
    }

    // Recuperación: la respuesta del registro se perdió o la página se recargó.
    // El token sigue siendo válido y el servidor devuelve el pedido existente
    // si se reintenta el registro, sin crear uno duplicado.
    if (c && c.estado === 'convertido') {
      cuerpo.innerHTML = '<div class="cart-empty"><i class="bi bi-bag-check" aria-hidden="true"></i>' +
        '<p class="mb-1 fw-semibold">Este carrito ya fue registrado como pedido.</p>' +
        '<p class="small mb-0">Puedes recuperar el número de pedido sin volver a enviarlo.</p></div>';
      if (pie) {
        pie.innerHTML =
          '<button type="button" class="btn btn-gold w-100 py-2" id="btn-recuperar-pedido">' +
          '<i class="bi bi-receipt me-2" aria-hidden="true"></i>Ver número de pedido</button>';
        var btnRecuperar = document.getElementById('btn-recuperar-pedido');
        if (btnRecuperar) btnRecuperar.addEventListener('click', recuperarPedido);
      }
      actualizarContador();
      return;
    }

    if (!c || !Array.isArray(c.items) || c.items.length === 0) {
      cuerpo.innerHTML = '<div class="cart-empty"><i class="bi bi-cart-x" aria-hidden="true"></i>' +
        '<p class="mb-1 fw-semibold">Tu carrito está vacío.</p>' +
        '<p class="small mb-0">Agrega productos desde el catálogo para continuar.</p></div>';
      if (pie) pie.innerHTML = '';
      actualizarContador();
      return;
    }

    cuerpo.innerHTML = c.items.map(lineaHtml).join('');
    if (pie) {
      var aviso = avisosDeEntrega(c);
      var subtotalTxt = (c.subtotal === null || c.subtotal === undefined)
        ? '' :
        '<div class="cart-total-row"><span>Total estimado</span>' +
          '<span class="amount">' + escaparHtml(formatoMonto(c.subtotal, c.moneda)) + '</span></div>';
      var puedeSeguir = String(c.moneda || 'PYG').trim() === 'PYG';
      pie.innerHTML = aviso + subtotalTxt +
        '<button type="button" class="btn btn-outline-secondary btn-sm w-100 mb-2" id="btn-vaciar-carrito">' +
          '<i class="bi bi-trash3 me-1" aria-hidden="true"></i>Vaciar carrito</button>' +
        (puedeSeguir
          ? '<button type="button" class="btn btn-gold w-100 py-2" id="btn-ir-pedido">' +
            '<i class="bi bi-bag-check me-2" aria-hidden="true"></i>Continuar con el pedido</button>'
          : '') +
        '<p class="small text-muted text-center mt-2 mb-0">' +
        'El importe final lo calcula la tienda con el precio vigente.</p>';
      var btnPedido = document.getElementById('btn-ir-pedido');
      if (btnPedido) btnPedido.addEventListener('click', abrirModalPedido);
      var btnVaciar = document.getElementById('btn-vaciar-carrito');
      if (btnVaciar) btnVaciar.addEventListener('click', function () {
        if (confirm('¿Vaciar todos los productos del carrito?')) vaciar();
      });
    }
    actualizarContador();
  }

  /** Repinta todos los controles de producto visibles en el catálogo. */
  function refrescarTarjetas() {
    if (typeof window.actualizarControlesProducto === 'function') {
      window.actualizarControlesProducto();
    }
  }

  /** El servidor solo admite retiro en el local y moneda PYG: se dice sin rodeos. */
  function avisosDeEntrega(c) {
    var monedaOk = String(c.moneda || 'PYG').trim() === 'PYG';
    var avisoEntrega = '<div class="cart-warning"><i class="bi bi-shop me-1" aria-hidden="true"></i>' +
      'Por ahora los pedidos se retiran en el local. No realizamos envíos a domicilio.</div>';
    var avisoMoneda = monedaOk ? '' :
      '<div class="cart-warning"><i class="bi bi-currency-exchange me-1" aria-hidden="true"></i>' +
      'Por ahora solo se aceptan pedidos en guaraníes (PYG).</div>';
    return avisoEntrega + avisoMoneda;
  }

  function aplicarEstado(nuevoCarrito) {
    estado.carrito = nuevoCarrito;
    if (nuevoCarrito && nuevoCarrito.token) guardarToken(nuevoCarrito.token);
    // Un carrito 'convertido' se conserva para poder recuperar el número de
    // pedido con el mismo token. Al agregar un producto nuevo, asegurarCarrito()
    // detecta que ya no está abierto y crea uno distinto.
    renderPanel();
    refrescarTarjetas();
  }

  /* ── Panel abrir / cerrar ─────────────────────────────── */

  function abrirPanel() {
    var panel = document.getElementById('carrito-panel');
    var overlay = document.getElementById('carrito-overlay');
    var boton = document.getElementById('btn-carrito');
    if (!panel || !overlay) return;
    panel.classList.add('open');
    overlay.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    panel.setAttribute('aria-modal', 'true');
    if (boton) boton.setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
    var cerrar = document.getElementById('cerrar-carrito');
    if (cerrar) cerrar.focus();
  }

  function cerrarPanel() {
    var panel = document.getElementById('carrito-panel');
    var overlay = document.getElementById('carrito-overlay');
    var boton = document.getElementById('btn-carrito');
    if (!panel || !overlay) return;
    panel.classList.remove('open');
    overlay.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.setAttribute('aria-modal', 'false');
    if (boton) boton.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
    if (boton) boton.focus();
  }

  /* ── Operaciones contra el servidor ───────────────────── */

  async function asegurarCarrito() {
    var token = leerToken();
    if (token && TOKEN_VALIDO.test(token)) {
      try {
        var c = await peticion('GET', '/api/carritos/' + token);
        if (c.estado !== 'abierto') {
          // Convertido o expirado: para seguir comprando hace falta otro carrito.
          // El token viejo solo se descarta después de comprobar su estado.
          guardarToken(null);
        } else {
          aplicarEstado(c);
          return token;
        }
      } catch (e) {
        // Token vencido o carrito inexistente: se empieza uno nuevo.
        // Un error de red NO borra el token: se puede reintentar sin duplicar.
        if (e.status === 404 || e.codigo === 'no_encontrado' || e.codigo === 'carrito_no_encontrado' || e.codigo === 'token_invalido') {
          guardarToken(null);
        } else {
          throw e;
        }
      }
    }

    // Una sola creación en vuelo aunque dos acciones lleguen casi juntas.
    if (!creandoCarrito) {
      creandoCarrito = peticion('POST', '/api/carritos', {})
        .then(function (nuevo) {
          guardarToken(nuevo.token);
          aplicarEstado(nuevo);
          return nuevo.token;
        })
        .finally(function () { creandoCarrito = null; });
    }
    return creandoCarrito;
  }

  function agregar(productoId, cantidad) {
    var p = buscarProducto(productoId);
    if (!agregable(p)) {
      mostrarAviso('Este producto necesita consulta de precio en la tienda.', 'info');
      return Promise.resolve();
    }
    if (estado.registrando) {
      mostrarAviso('Espera a que termine el registro del pedido.', 'info');
      return Promise.resolve();
    }
    var cant = Math.max(1, parseInt(cantidad, 10) || 1);
    return enCola(async function () {
      try {
        var token = await asegurarCarrito();
        var c = await peticion('POST', '/api/carritos/' + token + '/items', {
          producto_id: Number(productoId),
          cantidad: cant,
        });
        aplicarEstado(c);
        mostrarAviso('Agregado al carrito: ' + p.nombre, 'ok');
      } catch (e) {
        mostrarAviso(e.message, 'error');
      }
    });
  }

  /** Aplica una cantidad absoluta; el token se lee al ejecutar, no al hacer clic. */
  async function aplicarCantidad(productoId, cantidad) {
    var c = estado.carrito;
    var token = c && c.token;
    if (!token) return;
    var cant = parseInt(cantidad, 10);
    if (!isFinite(cant)) return;
    try {
      var resp;
      if (cant <= 0) {
        resp = await peticion('DELETE', '/api/carritos/' + token + '/items/' + Number(productoId));
      } else {
        resp = await peticion('PATCH', '/api/carritos/' + token + '/items/' + Number(productoId), { cantidad: cant });
      }
      aplicarEstado(resp);
    } catch (e) {
      mostrarAviso(e.message, 'error');
    }
  }

  function cambiarCantidad(productoId, cantidad) {
    if (estado.registrando) return Promise.resolve();
    return enCola(function () { return aplicarCantidad(productoId, cantidad); });
  }

  /**
   * Suma o resta unidades dentro de la cola. Así dos clics rápidos en "+"
   * se resuelven uno después del otro y ninguno pisa la cantidad del otro.
   */
  function ajustarCantidad(productoId, delta) {
    if (estado.registrando) return Promise.resolve();
    return enCola(async function () {
      var linea = lineaPorProducto(productoId);
      var actual = linea ? Number(linea.cantidad) : 0;
      var paso = parseInt(delta, 10) || 0;
      var objetivo = actual + paso;
      if (actual <= 0 && objetivo <= 0) return;
      await aplicarCantidad(productoId, objetivo);
    });
  }

  async function quitarAhora(productoId) {
    var token = estado.carrito && estado.carrito.token;
    if (!token) return;
    try {
      var c = await peticion('DELETE', '/api/carritos/' + token + '/items/' + Number(productoId));
      aplicarEstado(c);
    } catch (e) {
      mostrarAviso(e.message, 'error');
    }
  }

  function quitar(productoId) {
    if (estado.registrando) return Promise.resolve();
    return enCola(function () { return quitarAhora(productoId); });
  }

  /**
   * Vacía el carrito con DELETE /api/carritos/:token/items.
   * Solo se aplica el resultado confirmado por la API; si falla, el último
   * estado confirmado queda intacto para poder reintentar.
   */
  function vaciar() {
    if (estado.registrando || estado.vaciando) return Promise.resolve();
    estado.vaciando = true;
    return enCola(async function () {
      try {
        var c = estado.carrito;
        var token = c && c.token;
        if (!token || !Array.isArray(c.items) || !c.items.length) return;
        var resp = await peticion('DELETE', '/api/carritos/' + token + '/items');
        aplicarEstado(resp);
        mostrarAviso('Carrito vacío.', 'ok');
      } catch (e) {
        mostrarAviso('No se pudo vaciar el carrito: ' + e.message + ' Intenta de nuevo.', 'error');
      } finally {
        estado.vaciando = false;
      }
    });
  }

  /** Recupera el pedido existente usando el mismo token, sin crear otro. */
  function recuperarPedido() {
    if (estado.registrando || estado.recuperando) return Promise.resolve();
    estado.recuperando = true;
    var boton = document.getElementById('btn-recuperar-pedido');
    if (boton) {
      boton.disabled = true;
      boton.innerHTML = '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Recuperando…';
    }

    return enCola(async function () {
      try {
        var c = estado.carrito;
        var token = c && c.token;
        if (!token) {
          mostrarAviso('No hay un carrito para recuperar.', 'error');
          return;
        }

        var resp = await peticion('POST', '/api/carritos/' + token + '/pedido', {});
        if (!resp || !resp.numero_pedido) {
          mostrarAviso('La tienda no devolvió el número del pedido. Intenta de nuevo.', 'error');
          return;
        }

        // Reutiliza la vista de confirmación y abre el modal. Solo se limpia
        // el token cuando el número ya está visible para el cliente.
        if (!(await mostrarExitoPedido(resp))) {
          mostrarAviso('El pedido se recuperó, pero no se pudo mostrar la confirmación. Intenta de nuevo.', 'error');
          return;
        }

        guardarToken(null);
        estado.carrito = null;
        renderPanel();
        refrescarTarjetas();
      } catch (e) {
        mostrarAviso('No se pudo recuperar el pedido: ' + e.message + ' Intenta de nuevo.', 'error');
      } finally {
        estado.recuperando = false;
        // Si falló, el panel sigue en estado «convertido» y vuelve a habilitar
        // el botón para reintentar con el mismo token.
        if (estado.carrito) renderPanel();
      }
    });
  }

  /* ── Avisos al visitante ──────────────────────────────── */

  function mostrarAviso(texto, tipo) {
    var zona = document.getElementById('carrito-avisos');
    if (!zona) return;
    var clases = {
      ok:    'alert-success',
      error: 'alert-danger',
      info:  'alert-secondary',
    };
    var div = document.createElement('div');
    div.className = 'alert ' + (clases[tipo] || 'alert-secondary') + ' py-2 px-3 small mb-2';
    div.setAttribute('role', 'status');
    div.textContent = texto;
    zona.appendChild(div);
    setTimeout(function () {
      if (div.parentNode) div.parentNode.removeChild(div);
    }, 4500);
  }

  /* ── Modal de confirmación de pedido ──────────────────── */

  function abrirModalPedido() {
    var c = estado.carrito;
    if (!c || !c.items || !c.items.length) return;

    var resumen = document.getElementById('pedido-resumen');
    if (resumen) {
      resumen.innerHTML = c.items.map(function (it) {
        var p = buscarProducto(it.producto_id);
        var nombre = (p && p.nombre) || it.nombre || it.nombre_producto || 'Producto';
        var precioNum = Number(it.precio_unitario);
        var subtotal = (it.precio_unitario === null || it.precio_unitario === undefined || !isFinite(precioNum))
          ? null : precioNum * (Number(it.cantidad) || 0);
        return '<li class="d-flex justify-content-between gap-2 py-1">' +
          '<span>' + escaparHtml(nombre) + ' <span class="text-muted small">×' + (Number(it.cantidad) || 0) + '</span></span>' +
          '<span class="fw-semibold">' +
            (subtotal !== null && isFinite(subtotal) ? escaparHtml(formatoMonto(subtotal, c.moneda)) : 'Consultar') +
          '</span></li>';
      }).join('');
    }
    var totalPedido = document.getElementById('pedido-total-monto');
    if (totalPedido) {
      var totalMostrar = (c.total !== undefined && c.total !== null) ? c.total : c.subtotal;
      totalPedido.textContent = (totalMostrar === null || totalMostrar === undefined)
        ? 'Se confirma en la tienda'
        : formatoMonto(totalMostrar, c.moneda);
    }

    // Valor por defecto a partir del teléfono real de la tienda (si existe).
    var contacto = (window.ConfigWeb ? window.ConfigWeb.contacto() : (configActual().contacto || {}));
    var tel = (window.TelefonoWA ? window.TelefonoWA.visible(contacto.telefono) : '') || '';
    var telInput = document.getElementById('pedido-telefono');
    if (telInput && !telInput.value) telInput.value = tel;

    if (window.bootstrap && window.bootstrap.Modal) {
      var el = document.getElementById('modalPedido');
      if (el) {
        var m = window.bootstrap.Modal.getOrCreateInstance(el);
        m.show();
      }
    }
  }

  function datosFormularioPedido() {
    var vl = function (id) {
      var el = document.getElementById(id);
      return el ? String(el.value || '').trim() : '';
    };
    var metodoEl = document.querySelector('input[name="pedido-metodo-pago"]:checked');
    return {
      nombre:      vl('pedido-nombre'),
      telefono:    vl('pedido-telefono'),
      correo:      vl('pedido-correo'),
      observacion: vl('pedido-observacion'),
      // El servidor acepta solo retiro en el local en esta etapa.
      modalidad:   'retiro_local',
      metodo_pago: metodoEl ? metodoEl.value : 'pago_al_retirar',
    };
  }

  function validarFormularioPedido(datos) {
    if (!datos.nombre)   return 'Indica tu nombre.';
    if (!datos.telefono) return 'Indica un teléfono de contacto.';
    if (datos.telefono.replace(/\D/g, '').length < 6) return 'El teléfono parece incompleto.';
    if (datos.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(datos.correo)) return 'El correo no tiene un formato válido.';
    if (datos.metodo_pago !== 'pago_al_retirar' && datos.metodo_pago !== 'transferencia') {
      return 'Elige una forma de pago.';
    }
    return null;
  }

  function estadoBotonEnviar(activo, etiqueta) {
    var btn = document.getElementById('btn-confirmar-pedido');
    if (!btn) return;
    btn.disabled = !activo;
    btn.innerHTML = activo
      ? '<i class="bi bi-check2-circle me-2" aria-hidden="true"></i>' + (etiqueta || 'Confirmar pedido')
      : '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Enviando…';
  }

  function avisoErrorPedido(contenido, esHtml) {
    var aviso = document.getElementById('pedido-error');
    if (!aviso) return;
    if (esHtml) aviso.innerHTML = contenido;
    else aviso.textContent = contenido;
    aviso.classList.remove('d-none');
  }

  function ocultarErrorPedido() {
    var aviso = document.getElementById('pedido-error');
    if (aviso) { aviso.classList.add('d-none'); aviso.textContent = ''; }
  }

  /** Precios vigentes del carrito, en el formato que pide el servidor. */
  function preciosConfirmados(c) {
    return c.items.map(function (it) {
      return { producto_id: Number(it.producto_id), precio_unitario: it.precio_unitario };
    });
  }

  function htmlPreciosAfectados(afectados, resumen) {
    var moneda = (resumen && resumen.moneda) || (estado.carrito && estado.carrito.moneda) || 'PYG';
    var items = (Array.isArray(afectados) ? afectados : []).map(function (a) {
      var antes = (a.precio_confirmado === null || a.precio_confirmado === undefined)
        ? 'sin precio confirmado'
        : formatoMonto(a.precio_confirmado, moneda);
      var ahora = formatoMonto(a.precio_vigente, moneda);
      var subtotal = formatoMonto(a.subtotal, moneda);
      return '<li class="mb-1"><strong>' + escaparHtml(a.nombre || 'Producto') + '</strong> (×' +
        (Number(a.cantidad) || 0) + '): antes ' + escaparHtml(antes) + ' → ahora ' +
        escaparHtml(ahora) + ' · subtotal ' + escaparHtml(subtotal) + '</li>';
    }).join('');
    var total = (resumen && resumen.total !== undefined && resumen.total !== null)
      ? formatoMonto(resumen.total, moneda)
      : '';
    return '<p class="fw-semibold mb-1">Los precios de estos productos cambiaron:</p>' +
      '<ul class="mb-2 ps-3">' + (items || '<li>Revisa el resumen actualizado.</li>') + '</ul>' +
      (total ? '<p class="mb-1">Nuevo total: <strong>' + escaparHtml(total) + '</strong></p>' : '') +
      '<p class="mb-0">Revisa el resumen y confirma de nuevo para registrar el pedido.</p>';
  }

  /**
   * Envía el pedido. El servidor exige confirmar explícitamente los precios
   * vigentes; si alguno cambió entre la vista y el envío, responde 409 con
   * `precio_cambiado` y los importes nuevos. En ese caso se actualiza el
   * resumen, se listan los productos afectados y se pide otra confirmación:
   * nunca se cobra un importe distinto al que vio sin avisar.
   */
  async function confirmarPedido(evento) {
    if (evento) evento.preventDefault();
    if (estado.registrando) return;

    var datos = datosFormularioPedido();
    var errorForm = validarFormularioPedido(datos);
    if (errorForm) {
      avisoErrorPedido(errorForm);
      return;
    }
    ocultarErrorPedido();

    var carrito = estado.carrito;
    if (!carrito || !carrito.items || !carrito.items.length) {
      avisoErrorPedido('Tu carrito está vacío.');
      return;
    }

    estado.registrando = true;
    estadoBotonEnviar(false);
    try {
      await enCola(async function () {
        var actual = estado.carrito;
        var token = actual && actual.token;
        if (!token) {
          avisoErrorPedido('No hay un carrito activo.');
          return;
        }
        if (!Array.isArray(actual.items) || !actual.items.length) {
          avisoErrorPedido('Tu carrito está vacío.');
          return;
        }

        var cuerpo = Object.assign({}, datos, { precios_confirmados: preciosConfirmados(actual) });
        try {
          var resp = await peticion('POST', '/api/carritos/' + token + '/pedido', cuerpo);
          if (!resp || !resp.numero_pedido) {
            avisoErrorPedido('El pedido se registró, pero la tienda no devolvió el número. ' +
              'Conservamos tu carrito para reintentar sin duplicarlo.');
            return;
          }
          if (!(await mostrarExitoPedido(resp))) {
            avisoErrorPedido('El pedido se registró, pero no se pudo mostrar la confirmación. ' +
              'Conservamos tu carrito para reintentar sin duplicarlo.');
            return;
          }
          guardarToken(null);
          estado.carrito = null;
          estado.preciosCambiados = false;
          renderPanel();
          refrescarTarjetas();
        } catch (e) {
          if (e.codigo === 'precio_cambiado') {
            // El resumen que devuelve el servidor es la versión vigente.
            if (e.resumen) {
              estado.carrito = Object.assign({}, estado.carrito, e.resumen);
              renderPanel();
              refrescarTarjetas();
            }
            estado.preciosCambiados = true;
            abrirModalPedido();
            avisoErrorPedido(htmlPreciosAfectados(e.productos_afectados, e.resumen), true);
            return;
          }
          if (e.codigo === 'confirmacion_precios_requerida' && e.resumen) {
            estado.carrito = Object.assign({}, estado.carrito, e.resumen);
            renderPanel();
            refrescarTarjetas();
          }
          if (e.codigo === 'sin_conexion') {
            // El token se conserva. Si el servidor alcanzó a crear el pedido,
            // el reintento devuelve ese mismo pedido y no crea otro.
            avisoErrorPedido('No sabemos si el pedido quedó registrado porque se perdió la conexión. ' +
              'Tu carrito y su token se conservan: vuelve a intentar y no se creará un pedido duplicado.');
            return;
          }
          avisoErrorPedido(e.message);
        }
      });
    } finally {
      estado.registrando = false;
      estadoBotonEnviar(true, estado.preciosCambiados ? 'Confirmar nuevo total' : 'Confirmar pedido');
    }
  }

  function estadoPedidoTexto(estadoPedido) {
    var mapa = {
      pendiente_confirmacion: 'Pendiente de confirmación',
      confirmado: 'Confirmado',
      preparando: 'Preparando',
      listo: 'Listo',
      entregado: 'Entregado',
      cancelado: 'Cancelado',
    };
    return mapa[estadoPedido] || 'Pendiente de confirmación';
  }

  function copiarTextoLegacy(texto) {
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = texto;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(area);
      if (ok) resolve();
      else reject(new Error('No se pudo copiar'));
    });
  }

  function copiarTexto(texto) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(texto).catch(function () {
        return copiarTextoLegacy(texto);
      });
    }
    return copiarTextoLegacy(texto);
  }

  function copiarNumeroPedido(numero, boton) {
    copiarTexto(numero).then(function () {
      if (boton) boton.innerHTML = '<i class="bi bi-check2 me-1" aria-hidden="true"></i>Copiado';
    }).catch(function () {
      // Si el portapapeles no está disponible, se deja el número seleccionado
      // para que el visitante pueda copiarlo manualmente.
      var nodo = document.getElementById('pedido-numero-exito');
      if (nodo && window.getSelection && document.createRange) {
        var rango = document.createRange();
        rango.selectNodeContents(nodo);
        var seleccion = window.getSelection();
        seleccion.removeAllRanges();
        seleccion.addRange(rango);
      }
      mostrarAviso('No se pudo copiar automáticamente. Selecciona el número y cópialo.', 'info');
    });
  }

  function abrirModalConfirmacion() {
    return new Promise(function (resolve) {
      var el = document.getElementById('modalPedido');
      if (!el) { resolve(false); return; }
      // El modal ya está visible con la confirmación preparada.
      if (el.classList.contains('show')) { resolve(true); return; }
      if (!window.bootstrap || !window.bootstrap.Modal) { resolve(false); return; }

      var resuelto = false;
      var esperaCancelacion = null;
      var esperaMaxima = null;

      function limpiar() {
        el.removeEventListener('shown.bs.modal', alMostrar);
        el.removeEventListener('show.bs.modal', alIntentar);
        if (esperaCancelacion) {
          clearTimeout(esperaCancelacion);
          esperaCancelacion = null;
        }
        if (esperaMaxima) {
          clearTimeout(esperaMaxima);
          esperaMaxima = null;
        }
      }

      function terminar(valor) {
        if (resuelto) return;
        resuelto = true;
        limpiar();
        resolve(valor);
      }

      function alMostrar() {
        terminar(true);
      }

      function alIntentar(evento) {
        // show.bs.modal es cancelable. Se comprueba después de que corran
        // todos los listeners para detectar un preventDefault() externo.
        esperaCancelacion = setTimeout(function () {
          esperaCancelacion = null;
          if (evento.defaultPrevented) terminar(false);
        }, 0);
      }

      el.addEventListener('shown.bs.modal', alMostrar);
      el.addEventListener('show.bs.modal', alIntentar);

      // Si Bootstrap nunca dispara shown ni show, no dejar la promesa colgada.
      esperaMaxima = setTimeout(function () {
        esperaMaxima = null;
        terminar(false);
      }, 5000);

      try {
        window.bootstrap.Modal.getOrCreateInstance(el).show();
      } catch (e) {
        terminar(false);
      }
    });
  }

  function mostrarExitoPedido(resp) {
    var contenido = document.getElementById('pedido-contenido');
    var exito = document.getElementById('pedido-exito');
    if (!contenido || !exito) return false;

    var numero = resp && resp.numero_pedido ? String(resp.numero_pedido) : '';
    if (!numero) return false;
    var total = resp && resp.total !== undefined && resp.total !== null
      ? formatoMonto(resp.total, resp.moneda) : null;
    var estadoTexto = estadoPedidoTexto(resp && resp.estado);
    var avisoPago = resp && resp.estado === 'pendiente_confirmacion'
      ? 'La tienda se comunicará contigo para confirmar disponibilidad, importe final y forma de pago.'
      : 'Recibimos tu pedido.';

    var textoWa = 'Hola, acabo de registrar el pedido ' + numero + '. Quisiera confirmar la reserva.';
    var waHref = (numero && window.ConfigWeb) ? window.ConfigWeb.linkWhatsApp(textoWa) : null;
    var botonWa = waHref
      ? '<a class="btn btn-outline-primary px-4" href="' + escaparHtml(waHref) + '"' +
        ' target="_blank" rel="noopener noreferrer">' +
        '<i class="bi bi-whatsapp me-1" aria-hidden="true"></i>Enviar por WhatsApp</a>'
      : '<p class="small text-muted mt-2 mb-0">WhatsApp no está disponible en este momento. ' +
        'El número de pedido queda visible y se puede copiar.</p>';
    var botonCopiar = '<button type="button" class="btn btn-outline-secondary px-4" id="btn-copiar-pedido">' +
      '<i class="bi bi-clipboard me-1" aria-hidden="true"></i>Copiar número</button>';

    exito.innerHTML =
      '<div class="pedido-exito">' +
        '<div class="icon-ok"><i class="bi bi-check-lg" aria-hidden="true"></i></div>' +
        '<h3 class="h5 mb-2">Pedido registrado</h3>' +
        '<p class="mb-1 text-muted small">Número de pedido</p>' +
        '<p class="pedido-numero mb-2" id="pedido-numero-exito">' + escaparHtml(numero) + '</p>' +
        '<p class="mb-2"><span class="badge bg-warning text-dark">' + escaparHtml(estadoTexto) + '</span></p>' +
        (total ? '<p class="mb-2">Importe: <strong>' + escaparHtml(total) + '</strong></p>' : '') +
        '<p class="text-muted small mb-3">' + escaparHtml(avisoPago) + '</p>' +
        '<div class="d-flex flex-wrap justify-content-center gap-2">' +
          botonWa + botonCopiar +
          '<button type="button" class="btn btn-gold px-4" data-bs-dismiss="modal">Cerrar</button>' +
        '</div>' +
      '</div>';

    contenido.classList.add('d-none');
    exito.classList.remove('d-none');

    var btnCopiar = document.getElementById('btn-copiar-pedido');
    if (btnCopiar) {
      btnCopiar.addEventListener('click', function () { copiarNumeroPedido(numero, btnCopiar); });
    }

    return abrirModalConfirmacion();
  }

  function restaurarModalPedido() {
    var contenido = document.getElementById('pedido-contenido');
    var exito = document.getElementById('pedido-exito');
    if (contenido) contenido.classList.remove('d-none');
    if (exito) { exito.classList.add('d-none'); exito.innerHTML = ''; }
    estado.preciosCambiados = false;
    ocultarErrorPedido();
    estadoBotonEnviar(true);
  }

  /* ── Arranque ─────────────────────────────────────────── */

  function enlazarEventos() {
    var boton = document.getElementById('btn-carrito');
    if (boton) boton.addEventListener('click', abrirPanel);

    var cerrar = document.getElementById('cerrar-carrito');
    if (cerrar) cerrar.addEventListener('click', cerrarPanel);

    var overlay = document.getElementById('carrito-overlay');
    if (overlay) overlay.addEventListener('click', cerrarPanel);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        var panel = document.getElementById('carrito-panel');
        if (panel && panel.classList.contains('open')) cerrarPanel();
      }
    });

    // Delegación: botones de cantidad dentro del panel del carrito.
    var cuerpo = document.getElementById('carrito-cuerpo');
    if (cuerpo) {
      cuerpo.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-accion]') : null;
        if (!btn || !cuerpo.contains(btn)) return;
        var accion = btn.getAttribute('data-accion');
        var prodId = btn.getAttribute('data-producto');
        if (accion === 'mas') ajustarCantidad(prodId, 1);
        else if (accion === 'menos') ajustarCantidad(prodId, -1);
        else if (accion === 'quitar') quitar(prodId);
      });
    }

    var formPedido = document.getElementById('form-pedido');
    if (formPedido) formPedido.addEventListener('submit', confirmarPedido);

    var modalPedido = document.getElementById('modalPedido');
    if (modalPedido) modalPedido.addEventListener('hidden.bs.modal', restaurarModalPedido);
  }

  async function init() {
    // init() puede llamarse dos veces (renderPage tras /config y el arranque
    // propio si carrito.js se ejecuta después). Los listeners no se duplican.
    if (iniciado) return;
    iniciado = true;
    enlazarEventos();
    estado.cargando = true;
    renderPanel();

    // La lectura inicial pasa por la misma cola: si el visitante hace clic en
    // "Agregar" mientras llega /config, la respuesta inicial no pisa el estado.
    await enCola(async function () {
      var token = leerToken();
      if (!token || !TOKEN_VALIDO.test(token)) return;
      try {
        var c = await peticion('GET', '/api/carritos/' + token);
        aplicarEstado(c);
      } catch (e) {
        // Un fallo de red conserva el token para reintentar. Solo se descarta
        // cuando el servidor confirma que el carrito ya no existe.
        if (e.status === 404 || e.codigo === 'token_invalido') guardarToken(null);
        estado.carrito = null;
      }
    }).finally(function () {
      estado.cargando = false;
      renderPanel();
    });
  }

  /* API pública usada por index.html */
  window.Carrito = {
    init: init,
    agregar: agregar,
    cambiarCantidad: cambiarCantidad,
    ajustarCantidad: ajustarCantidad,
    quitar: quitar,
    vaciar: vaciar,
    abrir: abrirPanel,
    lineaPorProducto: lineaPorProducto,
    buscarProducto: buscarProducto,
    agregable: agregable,
    formatoMonto: formatoMonto,
    totalUnidades: totalUnidades,
  };

  // Arranque propio: si este script se carga después de que index.html ya
  // llamó a arrancarCarrito(), no había nada que arrancar. init() es
  // idempotente, así que el doble intento es seguro.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
