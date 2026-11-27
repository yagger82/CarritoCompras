/**
 * Módulo de acceso a PostgreSQL.
 * Expone un Pool y funciones de consulta reutilizables.
 */
'use strict';

const { Pool } = require('pg');
const { opcionesPool } = require('./pg_config');

const pool = new Pool(opcionesPool());

pool.on('error', (err) => {
  console.error('[DB] Error inesperado en pool:', err.message);
});

/**
 * Ejecuta una consulta y devuelve las filas.
 * @param {string} sql
 * @param {any[]}  params
 * @returns {Promise<any[]>}
 */
async function query(sql, params) {
  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Ejecuta una consulta y devuelve la primera fila o null.
 */
async function queryOne(sql, params) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

/** Convierte "7:00 p.m." o "19:00" a TIME de PostgreSQL (HH:MM). */
function parseHora(str) {
  if (str == null) return null;
  const raw = String(str).trim();
  if (!raw) return null;
  const m = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(a\.m\.|p\.m\.|am|pm)?$/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2];
  const ap = (m[3] || '').toLowerCase();
  if (h > 23 || parseInt(min, 10) > 59) return null;
  if (ap.startsWith('p') && h < 12) h += 12;
  if (ap.startsWith('a') && h === 12) h = 0;
  if (h > 23) return null;
  return String(h).padStart(2, '0') + ':' + min;
}

function precioSql(v) {
  if (v == null || v === '') return null;
  const texto = String(v).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(texto)) return null;
  const partes = texto.split('.');
  return `${partes[0]}.${(partes[1] || '').padEnd(2, '0')}`;
}

/* ════════════════════════════════════════════════════════
   LECTURA DE CONFIG PÚBLICO (equivalente al antiguo GET /config)
   ════════════════════════════════════════════════════════ */

/**
 * Construye el objeto de configuración público que espera index.html.
 * Mantiene el mismo contrato de datos que antes para no romper el frontend.
 */
async function armarConfig(panel) {
  // Empresa
  const emp = await queryOne(`
    SELECT e.*, d.direccion, d.ciudad, d.barrio, d.referencia, d.enlace_mapa
    FROM empresa e
    LEFT JOIN direccion_empresa d ON d.empresa_id = e.id AND d.activo = TRUE
    WHERE e.activo = TRUE
    ORDER BY e.id LIMIT 1
  `);
  if (!emp) throw new Error('Sin datos de empresa');

  const empId = emp.id;

  // Contactos
  const contactos = await query(`
    SELECT tipo, etiqueta, valor, es_principal, es_whatsapp, orden
    FROM contacto_empresa
    WHERE empresa_id = $1 AND activo = TRUE
    ORDER BY orden
  `, [empId]);

  const telRow  = contactos.find(c => c.tipo === 'telefono') || {};
  // El WhatsApp público SOLO sale de un contacto marcado explícitamente como
  // apto para ese canal (es_whatsapp = TRUE). El teléfono general NO se usa como
  // respaldo: publicar un número en un canal que no le corresponde es un error.
  // Si no hay ninguno marcado, `contacto.whatsapp` queda vacío y el frontend
  // no publica un enlace de WhatsApp.
  const waRow   = contactos.find(c => c.es_whatsapp)        || {};
  const emailRow= contactos.find(c => c.tipo === 'email')   || {};

  // Redes
  const redes = await query(`
    SELECT plataforma, url, activo FROM red_social
    WHERE empresa_id = $1 ORDER BY orden
  `, [empId]);

  // Claves normalizadas (facebook, instagram, tiktok…). El formato público de
  // /config mantiene las mismas claves de siempre: facebook, instagram, tiktok.
  const redMap = {};
  redes.forEach(r => {
    const key = String(r.plataforma || '').trim().toLowerCase();
    const url = r.url == null ? '' : String(r.url).trim();
    const enlaceValido = url !== '' && url !== '#';
    redMap[key] = (panel || (r.activo && enlaceValido)) ? url : '#';
  });

  // Horarios
  const hors = await query(`
    SELECT etiqueta, apertura::text, cierre::text, cerrado, dia_semana, orden
    FROM horario_atencion
    WHERE empresa_id = $1 AND activo = TRUE
    ORDER BY orden
  `, [empId]);

  // Mapea a la forma { semana: {dias,apertura,cierre}, domingo: {dias,apertura,cierre} }
  const horSemana  = hors.find(h => h.dia_semana === 9 || h.dia_semana === 8) || hors.find(h => h.dia_semana <= 5) || {};
  const horDomingo = hors.find(h => h.dia_semana === 6) || {};

  function fmtHora(t) {
    if (!t) return '';
    const [h, m] = t.split(':');
    const hh = parseInt(h, 10);
    const ampm = hh < 12 ? 'a.m.' : 'p.m.';
    const h12 = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh;
    return `${h12}:${m} ${ampm}`;
  }

  // Estadísticas
  const stats = await query(`
    SELECT numero, label, activo, orden FROM estadistica
    WHERE empresa_id = $1 ${panel ? '' : 'AND activo = TRUE'}
    ORDER BY orden
  `, [empId]);

  // Hero
  const hero = await queryOne(`
    SELECT badge, titulo, descripcion, imagen_url, activo FROM portada
    WHERE empresa_id = $1 ${panel ? '' : 'AND activo = TRUE'}
    ORDER BY orden LIMIT 1
  `, [empId]);

  // Testimonios
  const testis = await query(`
    SELECT nombre, rol, iniciales, estrellas, texto, activo, orden FROM testimonio
    WHERE empresa_id = $1 ${panel ? '' : 'AND activo = TRUE'}
    ORDER BY orden
  `, [empId]);

  const secciones = await query(`
    SELECT codigo, nombre, activo, orden FROM seccion_sitio ORDER BY orden, id
  `);

  // Rubros → categorías → productos.
  // En público solo entra lo publicable: rubro, categoría y producto activos.
  const rubros = await query(`
    SELECT id, nombre, slug, descripcion, icono, color, bg, activo, orden
    FROM rubro
    ${panel ? '' : 'WHERE activo = TRUE'}
    ORDER BY orden, id
  `);

  const categoriasDb = await query(`
    SELECT c.id, c.rubro_id, c.slug, c.nombre, c.descripcion, c.icono, c.color, c.bg,
           c.activo, c.orden, r.slug AS rubro_slug, r.nombre AS rubro_nombre
    FROM categoria c
    JOIN rubro r ON r.id = c.rubro_id
    ${panel ? '' : 'WHERE c.activo = TRUE AND r.activo = TRUE'}
    ORDER BY r.orden, c.orden, c.id
  `);

  const productosDb = await query(`
    SELECT p.id, p.categoria_id, p.nombre, p.descripcion,
           p.precio, p.moneda, p.mostrar_precio,
           p.imagen_url AS imagen, p.icono, p.destacado, p.activo, p.orden, p.slug_legacy,
           c.slug AS categoria_slug, r.slug AS rubro_slug, r.nombre AS rubro_nombre
    FROM producto p
    JOIN categoria c ON c.id = p.categoria_id
    JOIN rubro r ON r.id = c.rubro_id
    ${panel ? '' : 'WHERE p.activo = TRUE AND c.activo = TRUE AND r.activo = TRUE'}
    ORDER BY r.orden, c.orden, p.orden, p.id
  `);

  // ── Construir formato compatible con el frontend actual ──

  // categorias: { slug: { label, icon, color, bg, rubro_slug } }
  function precioNum(v) {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  const categoriasMap = {};
  for (const c of categoriasDb) {
    categoriasMap[c.slug] = {
      id:           c.id,
      label:        c.nombre,
      icon:         c.icono || 'bi-tag',
      color:        c.color || '#1a3a5c',
      bg:           c.bg    || '#e8edf4',
      descripcion:  c.descripcion || '',
      rubro_slug:   c.rubro_slug || null,
      rubro_id:     c.rubro_id,
      rubro_nombre: c.rubro_nombre || '',
      activo:       !!c.activo,
      orden:        c.orden || 0,
    };
  }

  // productos: array con campo categoria=slug.
  // El precio público solo viaja si el producto está activo, tiene importe y mostrar_precio.
  // `producto_id` es siempre el id numérico de PostgreSQL: es el identificador que
  // usan las operaciones del carrito. `id` conserva el contrato anterior (el slug
  // antiguo en algunos productos), por compatibilidad.
  const productos = productosDb.map(p => {
    const bruto = precioNum(p.precio);
    const visible = (p.mostrar_precio && bruto != null) ? bruto : null;
    return {
      id:             panel ? p.id : (p.slug_legacy || String(p.id)),
      producto_id:    p.id,
      nombre:         p.nombre,
      descripcion:    p.descripcion || '',
      categoria:      p.categoria_slug || '',
      categoria_id:   p.categoria_id,
      rubro_slug:     p.rubro_slug || '',
      rubro_nombre:   p.rubro_nombre || '',
      precio:         panel ? bruto : visible,
      moneda:         String(p.moneda || 'PYG').trim(),
      mostrar_precio: !!p.mostrar_precio,
      imagen:         p.imagen || '',
      icono:          p.icono || '',
      destacado:      !!p.destacado,
      activo:         !!p.activo,
      orden:          p.orden || 0,
    };
  });

  // rubros: array para secciones dinámicas
  const rubrosPublicos = rubros.map(r => ({
    id:          r.id,
    nombre:      r.nombre,
    slug:        r.slug,
    descripcion: r.descripcion || '',
    icono:       r.icono || 'bi-tag',
    color:       r.color || '#1a3a5c',
    bg:          r.bg    || '#e8edf4',
    activo:      r.activo,
    orden:       r.orden,
  }));

  return {
    empresa: {
      nombre:       emp.nombre,
      razon_social: emp.razon_social || '',
      ruc:          emp.ruc || '',
      slogan:       emp.slogan      || '',
      descripcion:  emp.descripcion || '',
      fundacion:    emp.fundacion == null ? null : Number(emp.fundacion),
      logo_icon:    emp.logo_icon   || 'bi-book-half',
    },
    contacto: {
      direccion:  emp.direccion   || '',
      telefono:   telRow.valor    || '',
      whatsapp:   waRow.valor     || '',
      email:      emailRow.valor  || '',
      facebook:   redMap['facebook']  || '#',
      instagram:  redMap['instagram'] || '#',
      tiktok:     redMap['tiktok']    || '#',
    },
    horarios: {
      semana: {
        dias:     horSemana.etiqueta || '',
        apertura: fmtHora(horSemana.apertura),
        cierre:   fmtHora(horSemana.cierre),
      },
      domingo: {
        dias:     horDomingo.etiqueta || '',
        apertura: fmtHora(horDomingo.apertura),
        cierre:   fmtHora(horDomingo.cierre),
      },
    },
    estadisticas: stats.map(s => ({ numero: s.numero || '–', label: s.label })),
    hero: hero ? {
      badge:       hero.badge       || '',
      titulo:      hero.titulo      || '',
      descripcion: hero.descripcion || '',
      imagen_url:  hero.imagen_url  || '',
    } : { badge:'', titulo:'', descripcion:'', imagen_url:'' },
    testimonios: testis.map(t => ({
      nombre:    t.nombre,
      rol:       t.rol,
      iniciales: t.iniciales,
      estrellas: t.estrellas == null ? null : Number(t.estrellas),
      texto:     t.texto,
      activo:    !!t.activo,
      orden:     t.orden || 0,
    })),
    categorias:  categoriasMap,
    productos,
    rubros:      rubrosPublicos,
    secciones:   secciones.map(s => ({
      codigo: s.codigo,
      nombre: s.nombre,
      activo: !!s.activo,
      orden:  s.orden || 0,
    })),
  };
}

async function getConfigPublico() {
  return armarConfig(false);
}

async function getConfigPanel() {
  return armarConfig(true);
}

/* ════════════════════════════════════════════════════════
   API ADMIN — RUBROS
   ════════════════════════════════════════════════════════ */
async function listarRubros() {
  return query('SELECT * FROM rubro ORDER BY orden, id');
}

async function obtenerRubro(id) {
  return queryOne('SELECT * FROM rubro WHERE id=$1', [id]);
}

async function crearRubro(data) {
  return queryOne(`
    INSERT INTO rubro (nombre, slug, descripcion, icono, color, bg, activo, orden)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    RETURNING *
  `, [data.nombre, data.slug, data.descripcion||null, data.icono||null,
      data.color||null, data.bg||null,
      data.activo !== false, data.orden||0]);
}

async function actualizarRubro(id, data) {
  return queryOne(`
    UPDATE rubro SET nombre=$1, slug=$2, descripcion=$3, icono=$4,
      color=$5, bg=$6, activo=$7, orden=$8
    WHERE id=$9 RETURNING *
  `, [data.nombre, data.slug, data.descripcion||null, data.icono||null,
      data.color||null, data.bg||null,
      data.activo !== false, data.orden||0, id]);
}

async function toggleRubro(id, activo) {
  return queryOne('UPDATE rubro SET activo=$1 WHERE id=$2 RETURNING *', [activo, id]);
}

/* ════════════════════════════════════════════════════════
   API ADMIN — CATEGORÍAS
   ════════════════════════════════════════════════════════ */
async function listarCategorias(rubroId) {
  if (rubroId) {
    return query(`
      SELECT c.*, r.nombre AS rubro_nombre, r.slug AS rubro_slug
      FROM categoria c JOIN rubro r ON r.id = c.rubro_id
      WHERE c.rubro_id=$1 ORDER BY c.orden, c.id
    `, [rubroId]);
  }
  return query(`
    SELECT c.*, r.nombre AS rubro_nombre, r.slug AS rubro_slug
    FROM categoria c JOIN rubro r ON r.id = c.rubro_id
    ORDER BY r.orden, c.orden, c.id
  `);
}

async function obtenerCategoria(id) {
  return queryOne(`
    SELECT c.*, r.nombre AS rubro_nombre, r.slug AS rubro_slug FROM categoria c
    JOIN rubro r ON r.id = c.rubro_id WHERE c.id=$1
  `, [id]);
}

async function crearCategoria(data) {
  const row = await queryOne(`
    INSERT INTO categoria (rubro_id, slug, nombre, descripcion, icono, color, bg, activo, orden)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id
  `, [data.rubro_id, data.slug, data.nombre, data.descripcion||null,
      data.icono||null, data.color||null, data.bg||null,
      data.activo !== false, data.orden||0]);
  return obtenerCategoria(row.id);
}

async function actualizarCategoria(id, data) {
  const row = await queryOne(`
    UPDATE categoria SET rubro_id=$1, slug=$2, nombre=$3, descripcion=$4,
      icono=$5, color=$6, bg=$7, activo=$8, orden=$9
    WHERE id=$10 RETURNING id
  `, [data.rubro_id, data.slug, data.nombre, data.descripcion||null,
      data.icono||null, data.color||null, data.bg||null,
      data.activo !== false, data.orden||0, id]);
  return row ? obtenerCategoria(row.id) : null;
}

async function toggleCategoria(id, activo) {
  return queryOne('UPDATE categoria SET activo=$1 WHERE id=$2 RETURNING *', [activo, id]);
}

/* ════════════════════════════════════════════════════════
   API ADMIN — PRODUCTOS
   ════════════════════════════════════════════════════════ */
async function listarProductos(categoriaId) {
  const sql = categoriaId
    ? `SELECT p.*, c.nombre AS categoria_nombre, c.slug AS categoria_slug,
              r.nombre AS rubro_nombre
       FROM producto p
       JOIN categoria c ON c.id = p.categoria_id
       JOIN rubro r ON r.id = c.rubro_id
       WHERE p.categoria_id=$1 ORDER BY p.orden, p.id`
    : `SELECT p.*, c.nombre AS categoria_nombre, c.slug AS categoria_slug,
              r.nombre AS rubro_nombre
       FROM producto p
       JOIN categoria c ON c.id = p.categoria_id
       JOIN rubro r ON r.id = c.rubro_id
       ORDER BY r.orden, c.orden, p.orden, p.id`;
  return query(sql, categoriaId ? [categoriaId] : []);
}

async function obtenerProducto(id) {
  return queryOne(`
    SELECT p.*, c.nombre AS categoria_nombre, c.slug AS categoria_slug,
           r.nombre AS rubro_nombre, r.slug AS rubro_slug, r.id AS rubro_id
    FROM producto p
    JOIN categoria c ON c.id = p.categoria_id
    JOIN rubro r ON r.id = c.rubro_id
    WHERE p.id=$1
  `, [id]);
}

async function crearProducto(data) {
  const row = await queryOne(`
    INSERT INTO producto
      (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio,
       imagen_url, icono, destacado, activo, orden)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id
  `, [data.categoria_id, data.nombre, data.descripcion||null,
      precioSql(data.precio), String(data.moneda || 'PYG').toUpperCase(), !!data.mostrar_precio,
      data.imagen_url || null, data.icono || null, !!data.destacado,
      data.activo !== false, data.orden || 0]);
  return obtenerProducto(row.id);
}

async function actualizarProducto(id, data) {
  const row = await queryOne(`
    UPDATE producto SET
      categoria_id=$1, nombre=$2, descripcion=$3, precio=$4, moneda=$5,
      mostrar_precio=$6, imagen_url=$7, icono=$8, destacado=$9, activo=$10, orden=$11
    WHERE id=$12 RETURNING id
  `, [data.categoria_id, data.nombre, data.descripcion||null,
      precioSql(data.precio), String(data.moneda || 'PYG').toUpperCase(), !!data.mostrar_precio,
      data.imagen_url || null, data.icono || null, !!data.destacado,
      data.activo !== false, data.orden || 0, id]);
  return row ? obtenerProducto(row.id) : null;
}

async function toggleProducto(id, activo) {
  return queryOne('UPDATE producto SET activo=$1 WHERE id=$2 RETURNING *', [activo, id]);
}

/* ════════════════════════════════════════════════════════
   API ADMIN — CONFIG GENERAL (empresa, contacto, etc.)
   ════════════════════════════════════════════════════════ */
async function getConfigAdmin() {
  const empId = (await queryOne('SELECT id FROM empresa WHERE activo=TRUE ORDER BY id LIMIT 1'))?.id;
  if (!empId) return null;

  const [emp, dir, contactos, hors, redes, portadaRow, stats, testis] = await Promise.all([
    queryOne('SELECT * FROM empresa WHERE id=$1', [empId]),
    queryOne('SELECT * FROM direccion_empresa WHERE empresa_id=$1 AND activo=TRUE LIMIT 1', [empId]),
    query('SELECT * FROM contacto_empresa WHERE empresa_id=$1 ORDER BY orden', [empId]),
    query('SELECT * FROM horario_atencion WHERE empresa_id=$1 ORDER BY orden', [empId]),
    query('SELECT * FROM red_social WHERE empresa_id=$1 ORDER BY orden', [empId]),
    queryOne('SELECT * FROM portada WHERE empresa_id=$1 AND activo=TRUE ORDER BY orden LIMIT 1', [empId]),
    query('SELECT * FROM estadistica WHERE empresa_id=$1 ORDER BY orden', [empId]),
    query('SELECT * FROM testimonio WHERE empresa_id=$1 ORDER BY orden', [empId]),
  ]);

  return { emp, dir, contactos, hors, redes, portada: portadaRow, stats, testis };
}

/* ── Error de validación de la configuración administrativa ── */
class ErrorConfig extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.codigoValidacion = 'config_invalida';
  }
}

function esObjetoPlano(v) {
  return v != null && typeof v === 'object' && !Array.isArray(v);
}

function revisarTexto(valor, campo, maximo, opcional) {
  if (valor === undefined) return;
  if (valor === null) {
    if (opcional) return;
    throw new ErrorConfig(`"${campo}" no puede ser nulo.`);
  }
  if (typeof valor !== 'string') throw new ErrorConfig(`"${campo}" debe ser texto.`);
  if (valor.length > maximo) throw new ErrorConfig(`"${campo}" supera ${maximo} caracteres.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(valor)) {
    throw new ErrorConfig(`"${campo}" contiene caracteres de control.`);
  }
}

function revisarEntero(valor, campo, minimo, maximo) {
  if (valor === undefined || valor === null || valor === '') return;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < minimo || n > maximo) {
    throw new ErrorConfig(`"${campo}" debe ser un entero entre ${minimo} y ${maximo}.`);
  }
}

/**
 * Valida la forma del payload de POST /config ANTES de abrir la transacción.
 * Solo se valida lo que llega: las secciones omitidas se dejan intactas.
 */
function validarConfigGeneral(data) {
  if (!esObjetoPlano(data)) throw new ErrorConfig('La configuración debe enviarse en un objeto JSON.');

  if (data.empresa !== undefined) {
    const e = data.empresa;
    if (!esObjetoPlano(e)) throw new ErrorConfig('"empresa" debe ser un objeto.');
    revisarTexto(e.nombre, 'empresa.nombre', 100, false);
    if (e.nombre !== undefined && !String(e.nombre).trim()) {
      throw new ErrorConfig('"empresa.nombre" es obligatorio.');
    }
    revisarTexto(e.razon_social, 'empresa.razon_social', 150, true);
    revisarTexto(e.ruc, 'empresa.ruc', 30, true);
    revisarTexto(e.slogan, 'empresa.slogan', 200, true);
    revisarTexto(e.descripcion, 'empresa.descripcion', 4000, true);
    revisarTexto(e.logo_icon, 'empresa.logo_icon', 80, true);
    if (e.logo_icon !== undefined && e.logo_icon !== null && e.logo_icon !== ''
        && !/^bi-[a-z0-9-]{1,60}$/.test(e.logo_icon)) {
      throw new ErrorConfig('"empresa.logo_icon" debe ser una clase de Bootstrap Icons.');
    }
    revisarEntero(e.fundacion, 'empresa.fundacion', 1800, 2100);
  }

  if (data.contacto !== undefined) {
    const c = data.contacto;
    if (!esObjetoPlano(c)) throw new ErrorConfig('"contacto" debe ser un objeto.');
    revisarTexto(c.direccion, 'contacto.direccion', 200, true);
    revisarTexto(c.telefono, 'contacto.telefono', 40, true);
    revisarTexto(c.whatsapp, 'contacto.whatsapp', 40, true);
    revisarTexto(c.email, 'contacto.email', 200, true);
    revisarTexto(c.facebook, 'contacto.facebook', 500, true);
    revisarTexto(c.instagram, 'contacto.instagram', 500, true);
    revisarTexto(c.tiktok, 'contacto.tiktok', 500, true);
    if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email)) {
      throw new ErrorConfig('"contacto.email" no tiene un formato válido.');
    }
  }

  if (data.horarios !== undefined) {
    const h = data.horarios;
    if (!esObjetoPlano(h)) throw new ErrorConfig('"horarios" debe ser un objeto.');
    for (const clave of ['semana', 'domingo']) {
      if (h[clave] === undefined) continue;
      const b = h[clave];
      if (!esObjetoPlano(b)) throw new ErrorConfig(`"horarios.${clave}" debe ser un objeto.`);
      revisarTexto(b.dias, `horarios.${clave}.dias`, 30, true);
      revisarTexto(b.apertura, `horarios.${clave}.apertura`, 20, true);
      revisarTexto(b.cierre, `horarios.${clave}.cierre`, 20, true);
      if (b.apertura && parseHora(b.apertura) == null) {
        throw new ErrorConfig(`"horarios.${clave}.apertura" no es una hora válida.`);
      }
      if (b.cierre && parseHora(b.cierre) == null) {
        throw new ErrorConfig(`"horarios.${clave}.cierre" no es una hora válida.`);
      }
    }
  }

  if (data.hero !== undefined) {
    const g = data.hero;
    if (!esObjetoPlano(g)) throw new ErrorConfig('"hero" debe ser un objeto.');
    revisarTexto(g.badge, 'hero.badge', 120, true);
    revisarTexto(g.titulo, 'hero.titulo', 300, true);
    revisarTexto(g.descripcion, 'hero.descripcion', 4000, true);
    revisarTexto(g.imagen_url, 'hero.imagen_url', 1000, true);
  }

  if (data.redes_sociales !== undefined) {
    const r = data.redes_sociales;
    if (!esObjetoPlano(r)) throw new ErrorConfig('"redes_sociales" debe ser un objeto.');
    for (const [plataforma, url] of Object.entries(r)) {
      if (!/^[a-z0-9_-]{1,40}$/i.test(plataforma)) {
        throw new ErrorConfig(`La red social "${plataforma}" tiene un nombre no admitido.`);
      }
      revisarTexto(url, `redes_sociales.${plataforma}`, 500, true);
    }
  }

  if (data.estadisticas !== undefined) {
    if (!Array.isArray(data.estadisticas)) throw new ErrorConfig('"estadisticas" debe ser una lista.');
    if (data.estadisticas.length > 12) throw new ErrorConfig('"estadisticas" admite como máximo 12 elementos.');
    data.estadisticas.forEach((s, i) => {
      if (!esObjetoPlano(s)) throw new ErrorConfig(`"estadisticas[${i}]" debe ser un objeto.`);
      revisarTexto(s.numero, `estadisticas[${i}].numero`, 20, true);
      revisarTexto(s.label, `estadisticas[${i}].label`, 80, false);
      if (s.label !== undefined && !String(s.label).trim()) {
        throw new ErrorConfig(`"estadisticas[${i}].label" es obligatorio.`);
      }
    });
  }

  if (data.testimonios !== undefined) {
    if (!Array.isArray(data.testimonios)) throw new ErrorConfig('"testimonios" debe ser una lista.');
    if (data.testimonios.length > 20) throw new ErrorConfig('"testimonios" admite como máximo 20 elementos.');
    data.testimonios.forEach((t, i) => {
      if (!esObjetoPlano(t)) throw new ErrorConfig(`"testimonios[${i}]" debe ser un objeto.`);
      revisarTexto(t.nombre, `testimonios[${i}].nombre`, 100, true);
      revisarTexto(t.rol, `testimonios[${i}].rol`, 80, true);
      revisarTexto(t.iniciales, `testimonios[${i}].iniciales`, 4, true);
      revisarTexto(t.texto, `testimonios[${i}].texto`, 2000, true);
      if (t.estrellas !== undefined && t.estrellas !== null && t.estrellas !== '') {
        const n = Number(t.estrellas);
        if (!Number.isFinite(n) || n < 0 || n > 5) {
          throw new ErrorConfig(`"testimonios[${i}].estrellas" debe estar entre 0 y 5.`);
        }
      }
      if (t.activo !== undefined && typeof t.activo !== 'boolean') {
        throw new ErrorConfig(`"testimonios[${i}].activo" debe ser booleano.`);
      }
    });
  }

  return true;
}

/* Enlace social: vacío o '#' se considera desactivado. */
function urlRedActiva(url) {
  const limpio = url == null ? '' : String(url).trim();
  return limpio !== '' && limpio !== '#';
}

/**
 * Guarda la configuración general en UNA sola conexión y UNA sola transacción.
 * Todas las lecturas internas (decidir si actualiza o inserta) usan el mismo
 * cliente para ver sus propias escrituras. Ante cualquier fallo: ROLLBACK.
 *
 * Semántica de secciones omitidas: si una sección no viene en el payload,
 * no se toca. Si viene, sus campos se escriben tal como llegan; un contacto
 * o una red con valor vacío se desactiva explícitamente.
 */
async function guardarConfigAdmin(data) {
  validarConfigGeneral(data);

  const client = await pool.connect();
  let enTransaccion = false;
  try {
    await client.query('BEGIN');
    enTransaccion = true;

    const empRow = await client.query(
      'SELECT id FROM empresa WHERE activo = TRUE ORDER BY id LIMIT 1 FOR UPDATE'
    );
    const empId = empRow.rows[0] ? empRow.rows[0].id : null;
    if (!empId) throw new Error('No hay empresa configurada');

    const { empresa: e, contacto: c, horarios: h, hero, estadisticas, testimonios, redes_sociales } = data;

    // ── Empresa ──
    if (e) {
      const actual = (await client.query('SELECT * FROM empresa WHERE id=$1 FOR UPDATE', [empId])).rows[0];
      const pick = (clave, columna, defecto) =>
        (e[clave] !== undefined ? e[clave] : (actual[columna] != null ? actual[columna] : defecto));
      await client.query(
        `UPDATE empresa SET nombre=$1, razon_social=$2, ruc=$3, slogan=$4, descripcion=$5,
           logo_icon=$6, fundacion=$7 WHERE id=$8`,
        [
          e.nombre !== undefined ? String(e.nombre).trim() : actual.nombre,
          pick('razon_social', 'razon_social', null),
          pick('ruc', 'ruc', null),
          pick('slogan', 'slogan', null),
          pick('descripcion', 'descripcion', null),
          e.logo_icon ? e.logo_icon : (actual.logo_icon || 'bi-book-half'),
          (e.fundacion === undefined || e.fundacion === '' || e.fundacion === null)
            ? actual.fundacion : Number(e.fundacion),
          empId,
        ]
      );
    }

    // ── Dirección ──
    if (c && c.direccion !== undefined) {
      const dir = await client.query(
        'SELECT id FROM direccion_empresa WHERE empresa_id=$1 ORDER BY id LIMIT 1 FOR UPDATE',
        [empId]
      );
      const valor = c.direccion ? String(c.direccion).trim() : '';
      if (dir.rows[0]) {
        if (valor === '') {
          await client.query('UPDATE direccion_empresa SET activo=FALSE WHERE id=$1', [dir.rows[0].id]);
        } else {
          await client.query(
            'UPDATE direccion_empresa SET direccion=$1, activo=TRUE WHERE id=$2',
            [valor, dir.rows[0].id]
          );
        }
      } else if (valor !== '') {
        await client.query(
          'INSERT INTO direccion_empresa (empresa_id, direccion, activo) VALUES ($1,$2,TRUE)',
          [empId, valor]
        );
      }
    }

    // ── Contactos (teléfono, WhatsApp, correo) ──
    // Omitir el campo no lo toca. Enviarlo vacío lo desactiva (no se borra).
    if (c) {
      const guardarContacto = async (tipo, valor, esWa, orden) => {
        if (valor === undefined) return;
        const limpio = valor ? String(valor).trim() : '';
        const fila = await client.query(
          'SELECT id FROM contacto_empresa WHERE empresa_id=$1 AND tipo=$2 ORDER BY id LIMIT 1 FOR UPDATE',
          [empId, tipo]
        );
        if (fila.rows[0]) {
          await client.query(
            'UPDATE contacto_empresa SET valor=$1, es_whatsapp=$2, activo=$3, orden=$4 WHERE id=$5',
            [limpio, esWa, limpio !== '', orden, fila.rows[0].id]
          );
        } else if (limpio !== '') {
          await client.query(
            `INSERT INTO contacto_empresa (empresa_id, tipo, valor, es_whatsapp, activo, orden)
             VALUES ($1,$2,$3,$4,TRUE,$5)`,
            [empId, tipo, limpio, esWa, orden]
          );
        }
      };
      await guardarContacto('telefono', c.telefono, false, 1);
      await guardarContacto('whatsapp', c.whatsapp, true, 2);
      await guardarContacto('email', c.email, false, 3);
    }

    // ── Horarios ──
    if (h) {
      for (const [dias, apertura, cierre, diaSemana, orden] of [
        [h.semana ? h.semana.dias : undefined, h.semana ? h.semana.apertura : undefined,
         h.semana ? h.semana.cierre : undefined, 9, 1],
        [h.domingo ? h.domingo.dias : undefined, h.domingo ? h.domingo.apertura : undefined,
         h.domingo ? h.domingo.cierre : undefined, 6, 2],
      ]) {
        if (dias === undefined && apertura === undefined && cierre === undefined) continue;
        const existente = await client.query(
          'SELECT id FROM horario_atencion WHERE empresa_id=$1 AND dia_semana=$2 ORDER BY id LIMIT 1 FOR UPDATE',
          [empId, diaSemana]
        );
        const ap = parseHora(apertura);
        const ci = parseHora(cierre);
        const textoDias = dias ? String(dias).trim() : null;
        const vacio = !textoDias && !ap && !ci;
        if (existente.rows[0]) {
          await client.query(
            `UPDATE horario_atencion
               SET etiqueta=$1, apertura=$2, cierre=$3, cerrado=$4, activo=$5, orden=$6
             WHERE id=$7`,
            [textoDias, ap, ci, vacio, !vacio, orden, existente.rows[0].id]
          );
        } else if (!vacio) {
          await client.query(
            `INSERT INTO horario_atencion
               (empresa_id, dia_semana, etiqueta, apertura, cierre, cerrado, activo, orden)
             VALUES ($1,$2,$3,$4,$5,FALSE,TRUE,$6)`,
            [empId, diaSemana, textoDias, ap, ci, orden]
          );
        }
      }
    }

    // ── Redes sociales ──
    // Contrato único (el mismo que usa el formulario del panel): { facebook, instagram, tiktok }.
    // Una red OMITIDA en el payload no se toca. Una red ENVIADA con cadena vacía o '#'
    // se desactiva: deja de publicarse y su icono se oculta en la web pública.
    // No se borran filas: se desactivan, para no perder el histórico de la fila.
    if (redes_sociales) {
      const ordenFijo = { facebook: 1, instagram: 2, tiktok: 3 };
      let indice = 0;
      for (const [plataforma, url] of Object.entries(redes_sociales)) {
        indice += 1;
        // undefined = clave omitida: no se toca nada.
        if (url === undefined) continue;
        const orden = ordenFijo[String(plataforma).toLowerCase()] || indice;
        const limpio = url === null ? '' : String(url).trim();
        const activo = urlRedActiva(limpio);
        const fila = await client.query(
          'SELECT id FROM red_social WHERE empresa_id=$1 AND LOWER(plataforma)=LOWER($2) ORDER BY id LIMIT 1 FOR UPDATE',
          [empId, plataforma]
        );
        if (fila.rows[0]) {
          // Se guarda la plataforma normalizada en minúsculas para que el
          // panel y la web pública siempre coincidan al leerla.
          await client.query(
            'UPDATE red_social SET plataforma=LOWER($1), url=$2, activo=$3, orden=$4 WHERE id=$5',
            [plataforma, limpio || '#', activo, orden, fila.rows[0].id]
          );
        } else if (limpio !== '') {
          await client.query(
            'INSERT INTO red_social (empresa_id, plataforma, url, activo, orden) VALUES ($1,$2,$3,$4,$5)',
            [empId, String(plataforma).toLowerCase(), limpio, activo, orden]
          );
        }
      }
    }

    // ── Portada / Hero ──
    if (hero) {
      const ph = await client.query(
        'SELECT id FROM portada WHERE empresa_id=$1 ORDER BY id LIMIT 1 FOR UPDATE',
        [empId]
      );
      if (ph.rows[0]) {
        await client.query(
          'UPDATE portada SET badge=$1, titulo=$2, descripcion=$3, imagen_url=$4 WHERE id=$5',
          [hero.badge || null, hero.titulo || null, hero.descripcion || null, hero.imagen_url || null, ph.rows[0].id]
        );
      } else {
        await client.query(
          'INSERT INTO portada (empresa_id, badge, titulo, descripcion, imagen_url, activo) VALUES ($1,$2,$3,$4,$5,TRUE)',
          [empId, hero.badge || null, hero.titulo || null, hero.descripcion || null, hero.imagen_url || null]
        );
      }
    }

    // ── Estadísticas ──
    if (estadisticas) {
      await client.query('DELETE FROM estadistica WHERE empresa_id=$1', [empId]);
      for (const [i, s] of estadisticas.entries()) {
        await client.query(
          'INSERT INTO estadistica (empresa_id, numero, label, activo, orden) VALUES ($1,$2,$3,TRUE,$4)',
          [empId, s.numero || '–', s.label || '', i]
        );
      }
    }

    // ── Testimonios ──
    if (testimonios) {
      await client.query('DELETE FROM testimonio WHERE empresa_id=$1', [empId]);
      for (const [i, t] of testimonios.entries()) {
        const estrellas = (t.estrellas === undefined || t.estrellas === null || t.estrellas === '')
          ? null : Number(t.estrellas);
        await client.query(
          `INSERT INTO testimonio
             (empresa_id, nombre, rol, iniciales, estrellas, texto, activo, orden)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [empId, t.nombre || null, t.rol || null, t.iniciales || null,
           estrellas, t.texto || null, t.activo !== false, i]
        );
      }
    }

    await client.query('COMMIT');
    enTransaccion = false;
    return { ok: true };
  } catch (error) {
    if (enTransaccion) {
      try { await client.query('ROLLBACK'); } catch (_) { /* la transacción ya no está abierta */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

/* ════════════════════════════════════════════════════════
   API ADMIN — PEDIDOS (bandeja)
   Consultas parametrizadas. Los datos del cliente solo viajan
   en estas respuestas, que server.js protege con sesión admin.
   ════════════════════════════════════════════════════════ */

/** Estados desde los que se puede confirmar la reserva. */
const ESTADOS_CONFIRMABLES = ['pendiente_confirmacion'];

function estadoConfirmable(estado) {
  return ESTADOS_CONFIRMABLES.includes(estado);
}

/** NUMERIC llega como texto con pg: se normaliza a número o null. */
function numeroONulo(valor) {
  if (valor === null || valor === undefined) return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

/**
 * Lista pedidos del más reciente al más antiguo.
 * @param {string} [busqueda] fragmento del número de pedido (sin distinguir mayúsculas)
 * @param {number} [limite]   máximo de filas (1..500, por defecto 200)
 */
async function listarPedidosAdmin(busqueda, limite) {
  const tope = Number.isInteger(limite) && limite > 0 && limite <= 500 ? limite : 200;
  const texto = busqueda == null ? '' : String(busqueda).trim();

  const filas = await query(`
    SELECT p.id, p.numero_pedido, p.estado, p.moneda,
           p.subtotal, p.costo_entrega, p.total, p.created_at,
           cl.nombre    AS cliente_nombre,
           cl.telefono  AS cliente_telefono,
           cl.correo    AS cliente_correo,
           pg.estado    AS pago_estado,
           pg.metodo    AS pago_metodo,
           pe.modalidad AS modalidad,
           (SELECT count(*)::int FROM pedido_detalle d WHERE d.pedido_id = p.id) AS lineas
    FROM pedido p
    JOIN cliente cl ON cl.id = p.cliente_id
    LEFT JOIN pago pg ON pg.pedido_id = p.id
    LEFT JOIN pedido_entrega pe ON pe.pedido_id = p.id
    WHERE ($1 = '' OR p.numero_pedido ILIKE '%' || $1 || '%')
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT $2
  `, [texto, tope]);

  return filas.map((f) => ({
    id:            f.id,
    numero_pedido: f.numero_pedido,
    estado:        f.estado,
    moneda:        String(f.moneda || 'PYG').trim(),
    subtotal:      numeroONulo(f.subtotal),
    costo_entrega: numeroONulo(f.costo_entrega),
    total:         numeroONulo(f.total),
    created_at:    f.created_at,
    cliente: {
      nombre:   f.cliente_nombre,
      telefono: f.cliente_telefono,
      correo:   f.cliente_correo || '',
    },
    pago:      { estado: f.pago_estado || null, metodo: f.pago_metodo || null },
    modalidad: f.modalidad || 'retiro_local',
    lineas:    f.lineas,
    confirmable: estadoConfirmable(f.estado),
  }));
}

/** Detalle completo de un pedido. Devuelve null si no existe. */
async function obtenerPedidoAdmin(id) {
  const cab = await queryOne(`
    SELECT p.id, p.numero_pedido, p.estado, p.moneda,
           p.subtotal, p.costo_entrega, p.total, p.observacion,
           p.created_at, p.updated_at,
           cl.id       AS cliente_id,
           cl.nombre   AS cliente_nombre,
           cl.telefono AS cliente_telefono,
           cl.correo   AS cliente_correo,
           pg.id       AS pago_id,
           pg.estado   AS pago_estado,
           pg.metodo   AS pago_metodo,
           pg.importe  AS pago_importe,
           pe.modalidad, pe.direccion, pe.referencia, pe.ciudad, pe.barrio,
           pe.costo     AS entrega_costo,
           pe.estado    AS entrega_estado
    FROM pedido p
    JOIN cliente cl ON cl.id = p.cliente_id
    LEFT JOIN pago pg ON pg.pedido_id = p.id
    LEFT JOIN pedido_entrega pe ON pe.pedido_id = p.id
    WHERE p.id = $1
  `, [id]);
  if (!cab) return null;

  const lineas = await query(`
    SELECT id, producto_id, nombre_producto, precio_unitario, cantidad, subtotal_linea
    FROM pedido_detalle
    WHERE pedido_id = $1
    ORDER BY id
  `, [id]);

  // WhatsApp de la empresa. Se expone como dato informativo del pedido;
  // el enlace "Contactar por WhatsApp" del panel usa el teléfono del cliente.
  const wa = await queryOne(`
    SELECT c.valor
    FROM contacto_empresa c
    JOIN empresa e ON e.id = c.empresa_id
    WHERE e.activo = TRUE AND c.activo = TRUE AND c.es_whatsapp = TRUE
    ORDER BY c.orden LIMIT 1
  `);

  return {
    id:            cab.id,
    numero_pedido: cab.numero_pedido,
    estado:        cab.estado,
    moneda:        String(cab.moneda || 'PYG').trim(),
    subtotal:      numeroONulo(cab.subtotal),
    costo_entrega: numeroONulo(cab.costo_entrega),
    total:         numeroONulo(cab.total),
    observacion:   cab.observacion || '',
    created_at:    cab.created_at,
    updated_at:    cab.updated_at,
    cliente: {
      id:       cab.cliente_id,
      nombre:   cab.cliente_nombre,
      telefono: cab.cliente_telefono,
      correo:   cab.cliente_correo || '',
    },
    pago: cab.pago_id
      ? {
          id:      cab.pago_id,
          estado:  cab.pago_estado,
          metodo:  cab.pago_metodo,
          importe: numeroONulo(cab.pago_importe),
        }
      : null,
    entrega: {
      modalidad:  cab.modalidad || 'retiro_local',
      direccion:  cab.direccion || '',
      referencia: cab.referencia || '',
      ciudad:     cab.ciudad || '',
      barrio:     cab.barrio || '',
      costo:      numeroONulo(cab.entrega_costo),
      estado:     cab.entrega_estado || null,
    },
    items: lineas.map((l) => ({
      id:              l.id,
      producto_id:     l.producto_id,
      nombre:          l.nombre_producto,
      precio_unitario: numeroONulo(l.precio_unitario),
      cantidad:        l.cantidad,
      subtotal:        numeroONulo(l.subtotal_linea),
    })),
    whatsapp_empresa: wa ? String(wa.valor) : '',
    confirmable:      estadoConfirmable(cab.estado),
  };
}

/**
 * Confirma la reserva de un pedido (estado → 'confirmado').
 *
 * El UPDATE es CONDICIONAL: solo aplica si el pedido sigue en un estado
 * confirmable. Dos solicitudes concurrentes no aplican la transición dos
 * veces; la segunda encuentra 0 filas. El estado del pago NO se modifica:
 * confirmar la reserva no equivale a cobrar.
 *
 * @returns {Promise<{ok:true, pedido:object}
 *   | {ok:false, motivo:'no_encontrado'|'estado_no_confirmable', estado?:string}>}
 */
async function confirmarPedidoAdmin(id) {
  const actualizado = await queryOne(`
    UPDATE pedido
       SET estado = 'confirmado'
     WHERE id = $1
       AND estado = ANY($2::varchar[])
    RETURNING id
  `, [id, ESTADOS_CONFIRMABLES]);

  if (!actualizado) {
    const actual = await queryOne('SELECT estado FROM pedido WHERE id = $1', [id]);
    if (!actual) return { ok: false, motivo: 'no_encontrado' };
    return { ok: false, motivo: 'estado_no_confirmable', estado: actual.estado };
  }
  return { ok: true, pedido: await obtenerPedidoAdmin(id) };
}

module.exports = {
  pool, query, queryOne,
  getConfigPublico, getConfigPanel, getConfigAdmin, guardarConfigAdmin,
  validarConfigGeneral, ErrorConfig,
  listarRubros,    obtenerRubro,    crearRubro,    actualizarRubro,    toggleRubro,
  listarCategorias,obtenerCategoria,crearCategoria,actualizarCategoria,toggleCategoria,
  listarProductos, obtenerProducto, crearProducto, actualizarProducto, toggleProducto,
  listarPedidosAdmin, obtenerPedidoAdmin, confirmarPedidoAdmin,
};
