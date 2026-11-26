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
  const waRow   = contactos.find(c => c.es_whatsapp)        || {};
  const emailRow= contactos.find(c => c.tipo === 'email')   || {};

  // Redes
  const redes = await query(`
    SELECT plataforma, url, activo FROM red_social
    WHERE empresa_id = $1 ORDER BY orden
  `, [empId]);

  const redMap = {};
  redes.forEach(r => {
    const key = String(r.plataforma || '').toLowerCase();
    const url = r.url || '';
    if (panel) redMap[key] = url;
    else redMap[key] = (r.activo && url && url !== '#') ? url : '#';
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
  const productos = productosDb.map(p => {
    const bruto = precioNum(p.precio);
    const visible = (p.mostrar_precio && bruto != null) ? bruto : null;
    return {
      id:             panel ? p.id : (p.slug_legacy || String(p.id)),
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

async function guardarConfigAdmin(data) {
  const empId = (await queryOne('SELECT id FROM empresa WHERE activo=TRUE ORDER BY id LIMIT 1'))?.id;
  if (!empId) throw new Error('No hay empresa configurada');

  const { empresa: e, contacto: c, horarios: h, hero, estadisticas, testimonios, redes_sociales } = data;

  // Empresa
    if (e) {
    await query(`UPDATE empresa SET nombre=$1, razon_social=$2, ruc=$3, slogan=$4, descripcion=$5,
      logo_icon=$6, fundacion=$7 WHERE id=$8`,
      [e.nombre, e.razon_social || null, e.ruc || null, e.slogan||null, e.descripcion||null,
       e.logo_icon||'bi-book-half', e.fundacion||1998, empId]);
  }

  // Dirección
  if (c && c.direccion !== undefined) {
    const dir = await queryOne('SELECT id FROM direccion_empresa WHERE empresa_id=$1 LIMIT 1', [empId]);
    if (dir) {
      await query('UPDATE direccion_empresa SET direccion=$1 WHERE id=$2', [c.direccion, dir.id]);
    } else {
      await query('INSERT INTO direccion_empresa (empresa_id, direccion, activo) VALUES ($1,$2,TRUE)', [empId, c.direccion]);
    }
  }

  // Contactos: actualizar por tipo
  if (c) {
    const updateContacto = async (tipo, valor, esWa, esEmail) => {
      const existing = await queryOne(
        'SELECT id FROM contacto_empresa WHERE empresa_id=$1 AND tipo=$2 ORDER BY id LIMIT 1',
        [empId, tipo]
      );
      if (existing) {
        await query('UPDATE contacto_empresa SET valor=$1 WHERE id=$2', [valor, existing.id]);
      } else {
        await query(`INSERT INTO contacto_empresa (empresa_id, tipo, valor, es_whatsapp, activo, orden)
          VALUES ($1,$2,$3,$4,TRUE,$5)`,
          [empId, tipo, valor, esWa, esEmail ? 3 : (esWa ? 2 : 1)]);
      }
    };
    if (c.telefono) await updateContacto('telefono', c.telefono, false, false);
    if (c.whatsapp) await updateContacto('whatsapp', c.whatsapp, true, false);
    if (c.email)    await updateContacto('email',    c.email,    false, true);
  }

  // Horarios
  if (h) {
    for (const [clave, dias, apertura, cierre, dia_semana] of [
      ['semana',  h.semana?.dias,   h.semana?.apertura,  h.semana?.cierre,  9],
      ['domingo', h.domingo?.dias,  h.domingo?.apertura, h.domingo?.cierre, 6],
    ]) {
      const existing = await queryOne(
        'SELECT id FROM horario_atencion WHERE empresa_id=$1 AND dia_semana=$2 LIMIT 1',
        [empId, dia_semana]
      );
      const ap = parseHora(apertura);
      const ci = parseHora(cierre);
      const vacio = !dias && !ap && !ci;

      if (existing) {
        await query(`UPDATE horario_atencion
          SET etiqueta=$1, apertura=$2, cierre=$3, cerrado=$4, activo=$5 WHERE id=$6`,
          [vacio ? null : (dias || null), vacio ? null : ap, vacio ? null : ci, vacio, !vacio, existing.id]);
      } else if (dias && !vacio) {
        await query(`INSERT INTO horario_atencion (empresa_id, dia_semana, etiqueta, apertura, cierre, cerrado, activo, orden)
          VALUES ($1,$2,$3,$4,$5,FALSE,TRUE,$6)`,
          [empId, dia_semana, dias, ap, ci, dia_semana === 9 ? 1 : 2]);
      }
    }
  }

  // Redes sociales
  if (redes_sociales) {
    for (const [plat, url] of Object.entries(redes_sociales)) {
      const existing = await queryOne(
        'SELECT id FROM red_social WHERE empresa_id=$1 AND LOWER(plataforma)=LOWER($2) LIMIT 1',
        [empId, plat]
      );
      const activa = url && url !== '#';
      if (existing) {
        await query('UPDATE red_social SET url=$1, activo=$2 WHERE id=$3', [url||'#', activa, existing.id]);
      } else {
        await query('INSERT INTO red_social (empresa_id, plataforma, url, activo, orden) VALUES ($1,$2,$3,$4,$5)',
          [empId, plat, url||'#', activa, 99]);
      }
    }
  }

  // Portada / Hero
  if (hero) {
    const ph = await queryOne('SELECT id FROM portada WHERE empresa_id=$1 LIMIT 1', [empId]);
    if (ph) {
      await query('UPDATE portada SET badge=$1, titulo=$2, descripcion=$3, imagen_url=$4 WHERE id=$5',
        [hero.badge||null, hero.titulo||null, hero.descripcion||null, hero.imagen_url||null, ph.id]);
    } else {
      await query('INSERT INTO portada (empresa_id, badge, titulo, descripcion, imagen_url, activo) VALUES ($1,$2,$3,$4,$5,TRUE)',
        [empId, hero.badge||null, hero.titulo||null, hero.descripcion||null, hero.imagen_url||null]);
    }
  }

  // Estadísticas
  if (estadisticas) {
    await query('DELETE FROM estadistica WHERE empresa_id=$1', [empId]);
    for (const [i, s] of estadisticas.entries()) {
      await query('INSERT INTO estadistica (empresa_id, numero, label, activo, orden) VALUES ($1,$2,$3,TRUE,$4)',
        [empId, s.numero||'–', s.label||'', i]);
    }
  }

  // Testimonios
  if (testimonios) {
    await query('DELETE FROM testimonio WHERE empresa_id=$1', [empId]);
    for (const [i, t] of testimonios.entries()) {
      await query(`INSERT INTO testimonio
        (empresa_id, nombre, rol, iniciales, estrellas, texto, activo, orden)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [empId, t.nombre||null, t.rol||null, t.iniciales||null,
         t.estrellas||0, t.texto||null, t.activo !== false, i]);
    }
  }

  return { ok: true };
}

module.exports = {
  pool, query, queryOne,
  getConfigPublico, getConfigPanel, getConfigAdmin, guardarConfigAdmin,
  listarRubros,    obtenerRubro,    crearRubro,    actualizarRubro,    toggleRubro,
  listarCategorias,obtenerCategoria,crearCategoria,actualizarCategoria,toggleCategoria,
  listarProductos, obtenerProducto, crearProducto, actualizarProducto, toggleProducto,
};
