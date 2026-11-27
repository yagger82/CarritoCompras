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
    enviando: false,
  };

  /** init() es idempotente: renderPage y el arranque propio pueden llamarlo. */
  var iniciado = false;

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
      throw err;
    }
    return datos;
  }

  /* ── Acceso al catálogo público ───────────────────────── */

  function productosCatalogo() {
    // `CONFIG` se declara con const dentro de <script id="site-config">: NO es
    // window.CONFIG. Antes se leía window.CONFIG (siempre undefined) y el
    // catálogo quedaba vacío, así que agregable() daba false y "Agregar"
    // no hacía nada. Se lee el global real.
    var cfg = (typeof CONFIG !== 'undefined' && CONFIG) ? CONFIG : (window.CONFIG || {});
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
    var nombre = (p && p.nombre) || item.nombre_producto || 'Producto';
    var precio = Number(item.precio_unitario);
    var cantidad = Number(item.cantidad) || 0;
    var moneda = item.moneda || 'PYG';
    var subtotal = isFinite(precio) ? precio * cantidad : null;
    var puedeMas = !(p && Number(p.controla_stock) === 1 && !p.disponible);
    return '<div class="cart-line" data-producto="' + escaparHtml(item.producto_id) + '">' +
      '<div class="cart-line-info">' +
        '<h3>' + escaparHtml(nombre) + '</h3>' +
        '<div class="line-price">' + escaparHtml(formatoMonto(precio, moneda)) + ' c/u</div>' +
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
        (puedeSeguir
          ? '<button type="button" class="btn btn-gold w-100 py-2 mt-1" id="btn-ir-pedido">' +
            '<i class="bi bi-bag-check me-2" aria-hidden="true"></i>Continuar con el pedido</button>'
          : '') +
        '<p class="small text-muted text-center mt-2 mb-0">' +
        'El importe final lo calcula la tienda con el precio vigente.</p>';
      var btnPedido = document.getElementById('btn-ir-pedido');
      if (btnPedido) btnPedido.addEventListener('click', abrirModalPedido);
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
    // Un carrito 'convertido' ya es un pedido: si se reutilizara, el servidor
    // devolvería ese mismo pedido viejo en lugar de crear uno nuevo.
    if (nuevoCarrito && nuevoCarrito.estado === 'convertido') {
      guardarToken(null);
      estado.carrito = null;
    }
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
        // Si el carrito guardado ya se convirtió en pedido, hay que empezar uno
        // nuevo: reutilizarlo haría que el servidor devolviera el pedido viejo.
        if (c.estado !== 'abierto') {
          guardarToken(null);
        } else {
          aplicarEstado(c);
          return token;
        }
      } catch (e) {
        // Token vencido o carrito inexistente: se empieza uno nuevo.
        if (e.status === 404 || e.codigo === 'no_encontrado' || e.codigo === 'carrito_no_encontrado' || e.codigo === 'token_invalido') {
          guardarToken(null);
        } else {
          throw e;
        }
      }
    }
    var nuevo = await peticion('POST', '/api/carritos', {});
    guardarToken(nuevo.token);
    aplicarEstado(nuevo);
    return nuevo.token;
  }

  async function agregar(productoId, cantidad) {
    var p = buscarProducto(productoId);
    if (!agregable(p)) {
      mostrarAviso('Este producto necesita consulta de precio en la tienda.', 'info');
      return;
    }
    var cant = Math.max(1, parseInt(cantidad, 10) || 1);
    estado.enviando = true;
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
    } finally {
      estado.enviando = false;
    }
  }

  async function cambiarCantidad(productoId, cantidad) {
    var token = estado.carrito && estado.carrito.token;
    if (!token) return;
    var cant = parseInt(cantidad, 10);
    if (!isFinite(cant)) return;
    try {
      var c;
      if (cant <= 0) {
        c = await peticion('DELETE', '/api/carritos/' + token + '/items/' + Number(productoId));
      } else {
        c = await peticion('PATCH', '/api/carritos/' + token + '/items/' + Number(productoId), { cantidad: cant });
      }
      aplicarEstado(c);
    } catch (e) {
      mostrarAviso(e.message, 'error');
    }
  }

  async function quitar(productoId) {
    var token = estado.carrito && estado.carrito.token;
    if (!token) return;
    try {
      var c = await peticion('DELETE', '/api/carritos/' + token + '/items/' + Number(productoId));
      aplicarEstado(c);
    } catch (e) {
      mostrarAviso(e.message, 'error');
    }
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
        var nombre = (p && p.nombre) || it.nombre_producto || 'Producto';
        var subtotal = Number(it.precio_unitario) * Number(it.cantidad);
        return '<li class="d-flex justify-content-between gap-2 py-1">' +
          '<span>' + escaparHtml(nombre) + ' <span class="text-muted small">×' + (Number(it.cantidad) || 0) + '</span></span>' +
          '<span class="fw-semibold">' +
            (isFinite(subtotal) ? escaparHtml(formatoMonto(subtotal, c.moneda)) : 'Consultar') +
          '</span></li>';
      }).join('');
    }
    var totalPedido = document.getElementById('pedido-total-monto');
    if (totalPedido) {
      totalPedido.textContent = (c.subtotal === null || c.subtotal === undefined)
        ? 'Se confirma en la tienda'
        : formatoMonto(c.subtotal, c.moneda);
    }

    // Valores por defecto a partir de los datos de contacto reales.
    var cfg = window.CONFIG || {};
    var tel = (cfg.contacto && cfg.contacto.telefono) ? cfg.contacto.telefono : '';
    var telInput = document.getElementById('pedido-telefono');
    if (telInput && !telInput.value) telInput.value = tel.replace(/[^\d+\s-]/g, '').trim();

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

  function estadoBotonEnviar(activo) {
    var btn = document.getElementById('btn-confirmar-pedido');
    if (!btn) return;
    btn.disabled = !activo;
    btn.innerHTML = activo
      ? '<i class="bi bi-check2-circle me-2" aria-hidden="true"></i>Confirmar pedido'
      : '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Enviando…';
  }

  /** Precios vigentes del carrito, en el formato que pide el servidor. */
  function preciosConfirmados(c) {
    return c.items.map(function (it) {
      return { producto_id: Number(it.producto_id), precio_unitario: it.precio_unitario };
    });
  }

  /**
   * Envía el pedido. El servidor exige confirmar explícitamente los precios
   * vigentes; si alguno cambió entre la vista y el envío, responde 409 con
   * `precio_cambiado` y los importes nuevos. En ese caso se actualiza el
   * resumen y se pide al visitante que vuelva a confirmar: nunca se cobra
   * un importe distinto al que vio sin avisar.
   */
  async function confirmarPedido(evento) {
    if (evento) evento.preventDefault();
    if (estado.enviando) return;
    var token = estado.carrito && estado.carrito.token;
    if (!token) {
      mostrarAviso('No hay un carrito activo.', 'error');
      return;
    }

    var datos = datosFormularioPedido();
    var aviso = document.getElementById('pedido-error');
    var errorForm = validarFormularioPedido(datos);
    if (errorForm) {
      if (aviso) { aviso.textContent = errorForm; aviso.classList.remove('d-none'); }
      return;
    }
    if (aviso) aviso.classList.add('d-none');

    var carrito = estado.carrito;
    if (!carrito || !carrito.items || !carrito.items.length) {
      if (aviso) { aviso.textContent = 'Tu carrito está vacío.'; aviso.classList.remove('d-none'); }
      return;
    }

    var cuerpo = Object.assign({}, datos, { precios_confirmados: preciosConfirmados(carrito) });

    estado.enviando = true;
    estadoBotonEnviar(false);
    try {
      var resp = await peticion('POST', '/api/carritos/' + token + '/pedido', cuerpo);
      guardarToken(null);
      estado.carrito = null;
      renderPanel();
      refrescarTarjetas();
      mostrarExitoPedido(resp);
    } catch (e) {
      if (e.codigo === 'precio_cambiado') {
        // El resumen que devuelve el servidor es la versión vigente.
        if (e.resumen) {
          estado.carrito = Object.assign({}, estado.carrito, e.resumen);
          renderPanel();
          refrescarTarjetas();
        }
        abrirModalPedido();
        var texto = 'Los precios se actualizaron. Revisa el nuevo total y confirma de nuevo.';
        if (aviso) { aviso.textContent = texto; aviso.classList.remove('d-none'); }
        estadoBotonEnviar(true);
        return;
      }
      if (e.codigo === 'confirmacion_precios_requerida' && e.resumen) {
        estado.carrito = Object.assign({}, estado.carrito, e.resumen);
        renderPanel();
      }
      if (aviso) { aviso.textContent = e.message; aviso.classList.remove('d-none'); }
      estadoBotonEnviar(true);
    } finally {
      estado.enviando = false;
    }
  }

  function mostrarExitoPedido(resp) {
    var el = document.getElementById('modalPedido');
    var contenido = document.getElementById('pedido-contenido');
    var exito = document.getElementById('pedido-exito');
    if (!contenido || !exito) return;

    var numero = resp && resp.numero_pedido ? resp.numero_pedido : '';
    var total = resp && resp.total !== undefined && resp.total !== null
      ? formatoMonto(resp.total, resp.moneda) : null;
    var avisoPago = resp && resp.estado === 'pendiente_confirmacion'
      ? 'La tienda se comunicará contigo para confirmar disponibilidad, importe final y forma de pago.'
      : 'Recibimos tu pedido.';

    exito.innerHTML =
      '<div class="pedido-exito">' +
        '<div class="icon-ok"><i class="bi bi-check-lg" aria-hidden="true"></i></div>' +
        '<h3 class="h5 mb-2">¡Gracias, recibimos tu pedido!</h3>' +
        (numero ? '<p class="mb-1">Número de pedido</p><p class="pedido-numero">' + escaparHtml(numero) + '</p>' : '') +
        (total ? '<p class="mb-2">Importe: <strong>' + escaparHtml(total) + '</strong></p>' : '') +
        '<p class="text-muted small mb-3">' + escaparHtml(avisoPago) + '</p>' +
        '<button type="button" class="btn btn-gold px-4" data-bs-dismiss="modal">Cerrar</button>' +
      '</div>';

    contenido.classList.add('d-none');
    exito.classList.remove('d-none');

    var wa = (window.CONFIG && window.CONFIG.contacto && window.CONFIG.contacto.whatsapp) || '';
    if (wa) {
      var texto = 'Hola, acabo de enviar el pedido ' + numero + '.';
      var enlace = document.createElement('a');
      enlace.href = 'https://wa.me/' + wa.replace(/\D/g, '') + '?text=' + encodeURIComponent(texto);
      enlace.target = '_blank';
      enlace.rel = 'noopener noreferrer';
      enlace.className = 'btn btn-outline-primary px-4 ms-2';
      enlace.innerHTML = '<i class="bi bi-whatsapp me-1" aria-hidden="true"></i>Avisar por WhatsApp';
      var zona = exito.querySelector('.pedido-exito');
      if (zona) zona.appendChild(enlace);
    }
  }

  function restaurarModalPedido() {
    var contenido = document.getElementById('pedido-contenido');
    var exito = document.getElementById('pedido-exito');
    if (contenido) contenido.classList.remove('d-none');
    if (exito) { exito.classList.add('d-none'); exito.innerHTML = ''; }
    var aviso = document.getElementById('pedido-error');
    if (aviso) { aviso.classList.add('d-none'); aviso.textContent = ''; }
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
        var linea = lineaPorProducto(prodId);
        var actual = linea ? Number(linea.cantidad) : 0;
        if (accion === 'mas') cambiarCantidad(prodId, actual + 1);
        else if (accion === 'menos') cambiarCantidad(prodId, actual - 1);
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
    var token = leerToken();
    if (!token || !TOKEN_VALIDO.test(token)) {
      estado.cargando = false;
      renderPanel();
      return;
    }
    try {
      var c = await peticion('GET', '/api/carritos/' + token);
      estado.cargando = false;
      aplicarEstado(c);
    } catch (e) {
      estado.cargando = false;
      if (e.status === 404 || e.codigo === 'token_invalido') guardarToken(null);
      estado.carrito = null;
      renderPanel();
    }
  }

  /* API pública usada por index.html */
  window.Carrito = {
    init: init,
    agregar: agregar,
    cambiarCantidad: cambiarCantidad,
    quitar: quitar,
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
