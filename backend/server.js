/**
 * Servidor San Antonio
 * - Sirve archivos estáticos del frontend
 * - GET  /config      → configuración pública desde PostgreSQL
 * - POST /config      → guarda config general (requiere sesión)
 * - GET  /api/rubros             → listar rubros            (requiere sesión)
 * - POST /api/rubros             → crear rubro
 * - PUT  /api/rubros/:id         → actualizar rubro
 * - PATCH /api/rubros/:id/toggle → activar/desactivar rubro
 * - GET  /api/categorias         → listar categorías        (requiere sesión)
 * - POST /api/categorias         → crear categoría
 * - PUT  /api/categorias/:id     → actualizar categoría
 * - PATCH /api/categorias/:id/toggle
 * - GET  /api/productos          → listar productos         (requiere sesión)
 * - POST /api/productos          → crear producto
 * - PUT  /api/productos/:id      → actualizar producto
 * - PATCH /api/productos/:id/toggle
 * - GET  /api/config-admin       → config completa para el panel
 * - POST /api/carritos          → carrito anónimo
 * - GET  /api/carritos/:token
 * - POST /api/carritos/:token/items
 * - PATCH /api/carritos/:token/items/:productoId
 * - DELETE /api/carritos/:token/items/:productoId
 * - DELETE /api/carritos/:token/items
 * - POST /api/carritos/:token/pedido
 * - GET  /api/pedidos?q=&limite=   → bandeja de pedidos         (requiere sesión)
 * - GET  /api/pedidos/:id          → detalle de un pedido       (requiere sesión)
 * - POST /api/pedidos/:id/confirmar→ confirmar reserva          (requiere sesión)
 *
 * Variables de entorno (ver .env.example):
 *   ADMIN_PASSWORD, PORT, HOST, DATABASE_URL
 *   o bien PGHOST, PGPORT, PGDATABASE, PGUSER y PGPASSWORD
 */

'use strict';

const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

/* ── Cargar .env ── */
(function loadDotEnv() {
  const envFile = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envFile)) return;
  fs.readFileSync(envFile, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  });
})();

const db = require('./db');
const carritoApi = require('./carrito');
const sesiones = require('./sesiones');

const PORT       = parseInt(process.env.PORT || '3000', 10);
const EN_RAILWAY = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_PROJECT_ID);
const HOST       = process.env.HOST || (EN_RAILWAY ? '0.0.0.0' : '127.0.0.1');
const FRONTEND   = path.resolve(__dirname, '..', 'frontend');
const ADMIN_PASS = process.env.ADMIN_PASSWORD || '';

const MAX_BODY           = 256 * 1024;
const MAX_PASS_LEN       = 128;
const LOGIN_WINDOW_MS    = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

if (!ADMIN_PASS) {
  console.warn('[ADVERTENCIA] ADMIN_PASSWORD no definido. El panel no aceptará escrituras.');
}

/* ════ SESIONES ════════════════════════════════════════════ */
/* El token vive en la cookie. Su hash y su vencimiento están en admin_sesion. */
const loginAttempts = new Map();

function obtenerSesionDeCookie(cookieHeader) {
  if (!cookieHeader) return null;
  const m = cookieHeader.match(/(?:^|;\s*)session=([a-f0-9]{64})/);
  return m ? m[1] : null;
}

function loginBloqueado(ip) {
  const rec = loginAttempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.desde > LOGIN_WINDOW_MS) { loginAttempts.delete(ip); return false; }
  return rec.count >= LOGIN_MAX_ATTEMPTS;
}
function registrarFallido(ip) {
  const rec = loginAttempts.get(ip) || { count: 0, desde: Date.now() };
  if (Date.now() - rec.desde > LOGIN_WINDOW_MS) { rec.count = 0; rec.desde = Date.now(); }
  rec.count++;
  loginAttempts.set(ip, rec);
}
function resetarIntentos(ip) { loginAttempts.delete(ip); }

/* ════ HELPERS ════════════════════════════════════════════ */
const MIME = {
  '.html':'text/html; charset=utf-8', '.css':'text/css',
  '.js':'application/javascript',     '.json':'application/json',
  '.png':'image/png',                  '.jpg':'image/jpeg',
  '.ico':'image/x-icon',              '.svg':'image/svg+xml',
  '.woff2':'font/woff2',
};

function leerBody(req) {
  return new Promise((resolve, reject) => {
    let data = '', size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('Cuerpo demasiado grande')); return; }
      data += chunk;
    });
    req.on('end',   () => resolve(data));
    req.on('error', reject);
  });
}

function json(res, status, obj) {
  res.writeHead(status, {
    'Content-Type':           'application/json',
    'Cache-Control':          'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
}

function getIp(req) { return req.socket.remoteAddress || 'unknown'; }

function parsearId(segment) {
  const n = parseInt(segment, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/* ════ VALIDACIONES ════════════════════════════════════════ */
function urlSegura(str) {
  if (typeof str !== 'string') return false;
  if (!str || str === '#')     return true;
  try { return ['https:'].includes(new URL(str).protocol); }
  catch { return str.startsWith('/'); }
}
function colorValido(str) {
  return typeof str === 'string' && /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(str);
}
function iconoValido(str) {
  return typeof str === 'string' && /^bi-[a-z0-9-]{1,60}$/.test(str);
}
function slugValido(str) {
  return typeof str === 'string' && /^[a-z0-9_-]{1,80}$/.test(str);
}
function ordenValido(v) {
  if (v == null || v === '') return true;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 32767;
}
function responderDb(res, e) {
  console.error('[DB]', e.message);
  if (e.code === '23505') return json(res, 409, { error: 'Ya existe un registro con ese identificador (slug). Elige otro.' });
  if (e.code === '23503') return json(res, 400, { error: 'La relación no es válida. Revisa que el rubro o la categoría existan.' });
  if (e.code === '22P02' || e.code === '22003') return json(res, 400, { error: 'Hay un valor numérico que no se puede guardar.' });
  return json(res, 500, { error: 'No se pudo completar la operación. Intenta de nuevo.' });
}

function validarRubro(d) {
  if (!d || typeof d !== 'object') return 'objeto requerido';
  if (!d.nombre?.trim())           return '"nombre" requerido';
  if (!slugValido(d.slug))         return '"slug" solo minúsculas, números y guiones (máx 80)';
  if (d.icono && !iconoValido(d.icono)) return '"icono" debe ser clase Bootstrap Icons';
  if (d.color && !colorValido(d.color)) return '"color" debe ser hex #rgb o #rrggbb';
  if (d.bg    && !colorValido(d.bg))    return '"bg" debe ser hex #rgb o #rrggbb';
  if (!ordenValido(d.orden))            return '"orden" debe ser un entero entre 0 y 32767';
  return null;
}

function validarCategoria(d) {
  if (!d || typeof d !== 'object') return 'objeto requerido';
  if (!d.rubro_id || isNaN(Number(d.rubro_id))) return '"rubro_id" requerido';
  if (!d.nombre?.trim())           return '"nombre" requerido';
  if (!slugValido(d.slug))         return '"slug" solo minúsculas, números y guiones (máx 80)';
  if (d.icono && !iconoValido(d.icono)) return '"icono" debe ser clase Bootstrap Icons';
  if (d.color && !colorValido(d.color)) return '"color" debe ser hex';
  if (d.bg    && !colorValido(d.bg))    return '"bg" debe ser hex';
  if (!ordenValido(d.orden))            return '"orden" debe ser un entero entre 0 y 32767';
  return null;
}

function validarProducto(d) {
  if (!d || typeof d !== 'object')          return 'objeto requerido';
  if (!d.categoria_id || isNaN(Number(d.categoria_id))) return '"categoria_id" requerido';
  if (!d.nombre?.trim())                    return '"nombre" requerido';
  if (d.precio != null && d.precio !== '') {
    const texto = String(d.precio).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(texto)) return '"precio" debe ser un importe con hasta dos decimales, o vacío';
    const partes = texto.split('.');
    if (partes[0].length > 12) return '"precio" debe ser un importe válido o vacío';
    d.precio = `${partes[0]}.${(partes[1] || '').padEnd(2, '0')}`;
  } else {
    d.precio = null;
  }
  if (d.moneda && String(d.moneda).toUpperCase() !== 'PYG') return 'Por ahora la moneda del producto debe ser PYG';
  if (d.mostrar_precio && d.precio == null) return 'Para mostrar el precio indica un importe';
  if (!ordenValido(d.orden)) return '"orden" debe ser un entero entre 0 y 32767';
  if (d.icono && !iconoValido(d.icono)) return '"icono" debe ser clase Bootstrap Icons';
  if (d.imagen_url && !urlSegura(d.imagen_url)) return '"imagen_url" debe ser URL https';
  return null;
}

/* Validación del payload POST /config (config general).
 * La forma completa (tipos, longitudes, horas, enlaces sociales) la valida
 * db.validarConfigGeneral dentro del mismo módulo que escribe. Aquí solo
 * se revisan los enlaces con reglas de seguridad de URL que el panel usa. */
function validarConfigGeneral(obj) {
  if (!obj || typeof obj !== 'object') return 'objeto requerido';
  if (obj.hero?.imagen_url && !urlSegura(obj.hero.imagen_url))
    return 'hero.imagen_url debe ser URL https';
  const redes = obj.redes_sociales;
  if (redes !== undefined && (redes === null || typeof redes !== 'object' || Array.isArray(redes)))
    return 'redes_sociales debe ser un objeto';
  if (redes) {
    for (const [plataforma, url] of Object.entries(redes)) {
      if (!/^[a-z0-9_-]{1,40}$/i.test(plataforma)) return 'red social con nombre no admitido';
      if (url && url !== '#' && !urlSegura(url)) return 'URL de red social inválida';
    }
  }
  return null;
}

/* ════ SERVIDOR ═══════════════════════════════════════════ */
const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';
  const url    = rawUrl.split('?')[0];
  const method = (req.method || 'GET').toUpperCase();

  res.setHeader('X-Content-Type-Options',  'nosniff');
  res.setHeader('X-Frame-Options',         'SAMEORIGIN');
  res.setHeader('Referrer-Policy',         'strict-origin-when-cross-origin');

  /* ── Helper autenticación ── */
  const sid = obtenerSesionDeCookie(req.headers.cookie);
  const auth = await sesiones.sesionValida(sid);

  /* ════════════════════════════════════════════════════════
     AUTH
     ════════════════════════════════════════════════════════ */
  if (method === 'GET' && url === '/session') {
    return json(res, 200, { autenticado: auth });
  }

  if (method === 'POST' && url === '/login') {
    const clientIp = getIp(req);
    if (loginBloqueado(clientIp))
      return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' });
    if (!ADMIN_PASS)
      return json(res, 503, { error: 'Autenticación no configurada.' });

    let body, datos;
    try { body = await leerBody(req); datos = JSON.parse(body); }
    catch { return json(res, 400, { error: 'JSON inválido' }); }

    if (typeof datos.password !== 'string' || datos.password.length > MAX_PASS_LEN) {
      registrarFallido(clientIp);
      return json(res, 401, { error: 'Credenciales incorrectas.' });
    }

    const h1 = crypto.createHmac('sha256','san-antonio-login').update(datos.password).digest();
    const h2 = crypto.createHmac('sha256','san-antonio-login').update(ADMIN_PASS).digest();
    if (!crypto.timingSafeEqual(h1, h2)) {
      registrarFallido(clientIp);
      return json(res, 401, { error: 'Credenciales incorrectas.' });
    }

    resetarIntentos(clientIp);
    let newSid;
    try { newSid = await sesiones.crearSesion(); }
    catch (error) {
      console.error('[login]', error.message);
      if (error.codigo === 'sesiones_no_disponibles') {
        return json(res, 503, { error: 'El panel todavía no puede guardar la sesión. Aplica las migraciones pendientes.' });
      }
      return json(res, 500, { error: 'No se pudo iniciar la sesión.' });
    }
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `session=${newSid}; HttpOnly; SameSite=Strict; Path=/${secure}`);
    return json(res, 200, { ok: true });
  }

  if (method === 'POST' && url === '/logout') {
    await sesiones.cerrarSesion(sid);
    res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }

  /* ════════════════════════════════════════════════════════
     GET /config — datos públicos para index.html
     ════════════════════════════════════════════════════════ */
  if (method === 'GET' && url === '/config') {
    try {
      const cfg = await db.getConfigPublico();
      res.writeHead(200, { 'Content-Type':'application/json', 'Cache-Control':'no-store' });
      return res.end(JSON.stringify(cfg));
    } catch (e) {
      console.error('[/config]', e.message);
      return json(res, 500, { error: 'Error al leer configuración' });
    }
  }

  /* ════════════════════════════════════════════════════════
     POST /config — guarda config general (requiere sesión)
     ════════════════════════════════════════════════════════ */
  if (method === 'POST' && url === '/config') {
    if (!auth) return json(res, 401, { error: 'No autenticado.' });

    let body, obj;
    try { body = await leerBody(req); obj = JSON.parse(body); }
    catch { return json(res, 400, { error: 'JSON inválido' }); }

    const errVal = validarConfigGeneral(obj);
    if (errVal) return json(res, 400, { error: errVal });

    try {
      await db.guardarConfigAdmin(obj);
      return json(res, 200, { ok: true });
    } catch (e) {
      if (e && e.codigoValidacion === 'config_invalida') {
        return json(res, 400, { error: e.message, codigo: 'config_invalida' });
      }
      console.error('[POST /config]', e.message);
      return json(res, 500, { error: 'Error al guardar' });
    }
  }

  /* ════════════════════════════════════════════════════════
     GET /api/config-admin — config completa para el panel
     ════════════════════════════════════════════════════════ */
  if (method === 'GET' && url === '/api/config-admin') {
    if (!auth) return json(res, 401, { error: 'No autenticado.' });
    try {
      const cfg = await db.getConfigPanel();
      return json(res, 200, cfg);
    } catch (e) {
      console.error('[/api/config-admin]', e.message);
      return json(res, 500, { error: 'Error al leer config admin' });
    }
  }

  /* ════════════════════════════════════════════════════════
     API RUBROS
     ════════════════════════════════════════════════════════ */
  if (url === '/api/rubros') {
    if (method === 'GET') {
      // Solo el panel usa la lista completa (incluye inactivos).
      // La landing pública recibe el catálogo filtrado por GET /config.
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      try { return json(res, 200, await db.listarRubros()); }
      catch (e) { return responderDb(res, e); }
    }
    if (method === 'POST') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      let body, d;
      try { body = await leerBody(req); d = JSON.parse(body); }
      catch { return json(res, 400, { error: 'JSON inválido' }); }
      const err = validarRubro(d);
      if (err) return json(res, 400, { error: err });
      try { return json(res, 201, await db.crearRubro(d)); }
      catch (e) { return responderDb(res, e); }
    }
  }

  // PUT /api/rubros/:id
  const mRubroPut = url.match(/^\/api\/rubros\/(\d+)$/);
  if (mRubroPut && method === 'PUT') {
    if (!auth) return json(res, 401, { error: 'No autenticado.' });
    const id = parsearId(mRubroPut[1]);
    if (!id) return json(res, 400, { error: 'ID inválido' });
    let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
    const err = validarRubro(d);
    if (err) return json(res, 400, { error: err });
    try {
      const r = await db.actualizarRubro(id, d);
      return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
    } catch (e) { return responderDb(res, e); }
  }

  // PATCH /api/rubros/:id/toggle
  const mRubroToggle = url.match(/^\/api\/rubros\/(\d+)\/toggle$/);
  if (mRubroToggle && method === 'PATCH') {
    if (!auth) return json(res, 401, { error: 'No autenticado.' });
    const id = parsearId(mRubroToggle[1]);
    if (!id) return json(res, 400, { error: 'ID inválido' });
    let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
    try {
      const r = await db.toggleRubro(id, !!d.activo);
      return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
    } catch (e) { return responderDb(res, e); }
  }

  /* ════════════════════════════════════════════════════════
     API CATEGORÍAS
     ════════════════════════════════════════════════════════ */
  if (url.startsWith('/api/categorias')) {
    const mBase   = url.match(/^\/api\/categorias$/);
    const mId     = url.match(/^\/api\/categorias\/(\d+)$/);
    const mToggle = url.match(/^\/api\/categorias\/(\d+)\/toggle$/);

    if (mBase && method === 'GET') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const qs = rawUrl.includes('?') ? new URLSearchParams(rawUrl.split('?')[1]) : null;
      const rubroId = qs ? qs.get('rubro_id') : null;
      try { return json(res, 200, await db.listarCategorias(rubroId ? parseInt(rubroId) : null)); }
      catch (e) { return responderDb(res, e); }
    }
    if (mBase && method === 'POST') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      const err = validarCategoria(d);
      if (err) return json(res, 400, { error: err });
      try { return json(res, 201, await db.crearCategoria(d)); }
      catch (e) { return responderDb(res, e); }
    }
    if (mId && method === 'PUT') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const id = parsearId(mId[1]);
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      const err = validarCategoria(d);
      if (err) return json(res, 400, { error: err });
      try {
        const r = await db.actualizarCategoria(id, d);
        return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
      } catch (e) { return responderDb(res, e); }
    }
    if (mToggle && method === 'PATCH') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const id = parsearId(mToggle[1]);
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      try {
        const r = await db.toggleCategoria(id, !!d.activo);
        return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
      } catch (e) { return responderDb(res, e); }
    }
  }

  /* ════════════════════════════════════════════════════════
     API PRODUCTOS
     ════════════════════════════════════════════════════════ */
  if (url.startsWith('/api/productos')) {
    const mBase   = url.match(/^\/api\/productos$/);
    const mId     = url.match(/^\/api\/productos\/(\d+)$/);
    const mToggle = url.match(/^\/api\/productos\/(\d+)\/toggle$/);

    if (mBase && method === 'GET') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const qs = rawUrl.includes('?') ? new URLSearchParams(rawUrl.split('?')[1]) : null;
      const catId = qs ? qs.get('categoria_id') : null;
      try { return json(res, 200, await db.listarProductos(catId ? parseInt(catId) : null)); }
      catch (e) { return responderDb(res, e); }
    }
    if (mBase && method === 'POST') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      const err = validarProducto(d);
      if (err) return json(res, 400, { error: err });
      try { return json(res, 201, await db.crearProducto(d)); }
      catch (e) { return responderDb(res, e); }
    }
    if (mId && method === 'PUT') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const id = parsearId(mId[1]);
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      const err = validarProducto(d);
      if (err) return json(res, 400, { error: err });
      try {
        const r = await db.actualizarProducto(id, d);
        return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
      } catch (e) { return responderDb(res, e); }
    }
    if (mToggle && method === 'PATCH') {
      if (!auth) return json(res, 401, { error: 'No autenticado.' });
      const id = parsearId(mToggle[1]);
      let d; try { d = JSON.parse(await leerBody(req)); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      try {
        const r = await db.toggleProducto(id, !!d.activo);
        return r ? json(res, 200, r) : json(res, 404, { error: 'No encontrado' });
      } catch (e) { return responderDb(res, e); }
    }
  }

  /* ════════════════════════════════════════════════════════
     API CARRITO Y PEDIDOS
     La sesión del panel no identifica compradores. El token
     del carrito viaja en la ruta y se guarda en token_sesion.
     ════════════════════════════════════════════════════════ */
  if (url === '/api/carritos' || url.startsWith('/api/carritos/')) {
    const mPedido = url.match(/^\/api\/carritos\/([a-f0-9]{64})\/pedido$/);
    const mItem   = url.match(/^\/api\/carritos\/([a-f0-9]{64})\/items\/(\d+)$/);
    const mItems  = url.match(/^\/api\/carritos\/([a-f0-9]{64})\/items$/);
    const mToken  = url.match(/^\/api\/carritos\/([a-f0-9]{64})$/);

    const responderCarrito = (error) => {
      if (error && error.status && error.codigo) return json(res, error.status, error.toJSON());
      console.error('[carrito]', error && error.message);
      return json(res, 500, { error: 'No se pudo completar la operación. Intenta de nuevo.', codigo: 'error_interno' });
    };

    const leerJson = async () => {
      let body;
      try { body = await leerBody(req); }
      catch (error) {
        if (error && error.message === 'Cuerpo demasiado grande') {
          throw new carritoApi.ErrorApi(413, 'cuerpo_demasiado_grande', 'La solicitud es demasiado grande.');
        }
        throw error;
      }
      if (!body) return {};
      try { return JSON.parse(body); }
      catch { throw new carritoApi.ErrorApi(400, 'json_invalido', 'JSON inválido'); }
    };

    try {
      if (method === 'POST' && url === '/api/carritos') {
        await leerJson();
        return json(res, 201, await carritoApi.crear());
      }
      if (mPedido && method === 'POST') {
        return json(res, 201, await carritoApi.crearPedido(mPedido[1], await leerJson()));
      }
      if (mItems && method === 'POST') {
        return json(res, 200, await carritoApi.agregar(mItems[1], await leerJson()));
      }
      if (mItems && method === 'DELETE') {
        return json(res, 200, await carritoApi.vaciar(mItems[1]));
      }
      if (mItem && method === 'PATCH') {
        return json(res, 200, await carritoApi.cambiarCantidad(mItem[1], mItem[2], await leerJson()));
      }
      if (mItem && method === 'DELETE') {
        return json(res, 200, await carritoApi.quitar(mItem[1], mItem[2]));
      }
      if (mToken && method === 'GET') {
        return json(res, 200, await carritoApi.obtener(mToken[1]));
      }
      if (url.startsWith('/api/carritos/')) {
        return json(res, 400, { error: 'El identificador del carrito no es válido.', codigo: 'token_invalido' });
      }
      return json(res, 404, { error: 'No encontramos esa ruta del carrito.', codigo: 'ruta_no_encontrada' });
    } catch (error) {
      return responderCarrito(error);
    }
  }

  /* ========================================================
     API PEDIDOS (bandeja administrativa)
     Todas requieren sesion. Solo aqui viajan los datos de
     contacto del cliente; la landing publica nunca los expone.
     ======================================================== */
  if (url === '/api/pedidos' || url.startsWith('/api/pedidos/')) {
    if (!auth) return json(res, 401, { error: 'No autenticado.' });

    // GET /api/pedidos?q=...&limite=...
    if (method === 'GET' && url === '/api/pedidos') {
      const qs     = rawUrl.includes('?') ? new URLSearchParams(rawUrl.split('?')[1]) : null;
      const q      = qs ? (qs.get('q') || '').slice(0, 40) : '';
      const limite = qs && qs.get('limite') ? parseInt(qs.get('limite'), 10) : undefined;
      try {
        const pedidos = await db.listarPedidosAdmin(q, limite);
        return json(res, 200, { pedidos });
      } catch (e) {
        console.error('[GET /api/pedidos]', e.message);
        return responderDb(res, e);
      }
    }

    // GET /api/pedidos/:id
    const mPedidoId = url.match(/^\/api\/pedidos\/(\d+)$/);
    if (mPedidoId && method === 'GET') {
      const id = parsearId(mPedidoId[1]);
      if (!id) return json(res, 400, { error: 'ID inv\u00e1lido' });
      try {
        const pedido = await db.obtenerPedidoAdmin(id);
        return pedido ? json(res, 200, pedido) : json(res, 404, { error: 'Pedido no encontrado' });
      } catch (e) {
        console.error('[GET /api/pedidos/:id]', e.message);
        return responderDb(res, e);
      }
    }

    // POST /api/pedidos/:id/confirmar
    const mConfirmar = url.match(/^\/api\/pedidos\/(\d+)\/confirmar$/);
    if (mConfirmar && method === 'POST') {
      const id = parsearId(mConfirmar[1]);
      if (!id) return json(res, 400, { error: 'ID inv\u00e1lido' });
      try {
        const r = await db.confirmarPedidoAdmin(id);
        if (r.ok) return json(res, 200, { ok: true, pedido: r.pedido });
        if (r.motivo === 'no_encontrado') {
          return json(res, 404, { error: 'Pedido no encontrado', codigo: r.motivo });
        }
        // 409: el pedido existe pero ya no está en un estado confirmable.
        return json(res, 409, {
          error: 'El pedido ya no se puede confirmar; estado actual: ' + r.estado + '.',
          codigo: r.motivo,
          estado: r.estado,
        });
      } catch (e) {
        console.error('[POST /api/pedidos/:id/confirmar]', e.message);
        return responderDb(res, e);
      }
    }

    return json(res, 404, { error: 'Ruta de pedido no encontrada.' });
  }

  /* ════════════════════════════════════════════════════════
     Archivos estáticos
     ════════════════════════════════════════════════════════ */
  const reqPath  = url === '/' ? 'index.html' : url.replace(/^\//, '');
  const filePath = path.resolve(FRONTEND, reqPath);
  const relativo = path.relative(FRONTEND, filePath);
  if (relativo.startsWith('..') || path.isAbsolute(relativo)) {
    res.writeHead(403); return res.end('Forbidden');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404); return res.end('Not found');
  }
  const ext  = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  ╔══════════════════════════════════════════════════╗');
  console.log('  ║     Librería San Antonio — Servidor listo        ║');
  console.log('  ╠══════════════════════════════════════════════════╣');
  console.log(`  ║  Landing page  →  http://${HOST}:${PORT}             ║`);
  console.log(`  ║  Panel admin   →  http://${HOST}:${PORT}/admin.html  ║`);
  console.log('  ╚══════════════════════════════════════════════════╝');
  console.log('');
  if (!ADMIN_PASS) console.log('  [!] Define ADMIN_PASSWORD en .env para habilitar el panel.');
  console.log('');
});
