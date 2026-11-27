'use strict';
/*
 * Regenera backend/config/config.json a partir de PostgreSQL.
 *
 * Motivo: el archivo original quedó con bytes de reemplazo (U+FFFD) en lugar
 * de las letras acentuadas ("librer◻a"). La base de datos sí conserva los
 * textos correctos, así que se exporta desde ahí como fuente fiable.
 *
 * Mantiene la estructura original: empresa, contacto, horarios, estadisticas,
 * hero, productos, categorias, testimonios (sin rubros ni secciones, que
 * nunca existieron en este archivo).
 *
 * Uso:  node _regen_config.js
 */
const fs = require('fs');
const path = require('path');

(function loadEnv() {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return;
  fs.readFileSync(f, 'utf8').split('\n').forEach((l) => {
    const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  });
})();

const { Pool } = require('pg');
const { opcionesPool } = require('./backend/pg_config');

const DESTINO = path.join(__dirname, 'backend', 'config', 'config.json');

function hora12(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':');
  const hh = parseInt(h, 10);
  const ampm = hh < 12 ? 'a.m.' : 'p.m.';
  const h12 = hh === 0 ? 12 : hh > 12 ? hh - 12 : hh;
  return `${h12}:${m} ${ampm}`;
}

(async () => {
  const pool = new Pool(opcionesPool());
  const q = (sql, p) => pool.query(sql, p).then((r) => r.rows);

  const emp = (await q(`
    SELECT e.*, d.direccion
    FROM empresa e
    LEFT JOIN direccion_empresa d ON d.empresa_id = e.id AND d.activo = TRUE
    WHERE e.activo = TRUE ORDER BY e.id LIMIT 1
  `))[0];
  if (!emp) throw new Error('Sin datos de empresa en la base');

  const contactos = await q(`
    SELECT tipo, valor, es_whatsapp FROM contacto_empresa
    WHERE empresa_id = $1 AND activo = TRUE ORDER BY orden
  `, [emp.id]);
  const redes = await q(
    'SELECT plataforma, url, activo FROM red_social WHERE empresa_id = $1 ORDER BY orden',
    [emp.id]
  );
  const hors = await q(`
    SELECT etiqueta, apertura::text, cierre::text, dia_semana
    FROM horario_atencion WHERE empresa_id = $1 AND activo = TRUE ORDER BY orden
  `, [emp.id]);
  const stats = await q(
    'SELECT numero, label FROM estadistica WHERE empresa_id = $1 AND activo = TRUE ORDER BY orden',
    [emp.id]
  );
  const hero = (await q(
    'SELECT badge, titulo, descripcion, imagen_url FROM portada WHERE empresa_id = $1 AND activo = TRUE ORDER BY orden LIMIT 1',
    [emp.id]
  ))[0] || {};
  const testis = await q(`
    SELECT nombre, rol, iniciales, estrellas, texto FROM testimonio
    WHERE empresa_id = $1 AND activo = TRUE ORDER BY orden
  `, [emp.id]);

  const catsDb = await q(`
    SELECT c.slug, c.id, c.nombre, c.icono, c.color, c.bg, r.slug AS rubro_slug
    FROM categoria c JOIN rubro r ON r.id = c.rubro_id
    WHERE c.activo = TRUE AND r.activo = TRUE
    ORDER BY r.orden, c.orden, c.id
  `);
  const prodsDb = await q(`
    SELECT p.slug_legacy AS slug, p.id, p.nombre, p.descripcion, p.precio::text AS precio,
           p.moneda, p.mostrar_precio, p.imagen_url, p.destacado, c.slug AS categoria
    FROM producto p
    JOIN categoria c ON c.id = p.categoria_id
    JOIN rubro r ON r.id = c.rubro_id
    WHERE p.activo = TRUE AND c.activo = TRUE AND r.activo = TRUE
    ORDER BY r.orden, c.orden, p.orden, p.id
  `);

  const tel = contactos.find((c) => c.tipo === 'telefono') || {};
  const wa  = contactos.find((c) => c.es_whatsapp) || {};
  const mail= contactos.find((c) => c.tipo === 'email') || {};
  const redMap = {};
  for (const r of redes) {
    redMap[String(r.plataforma).toLowerCase()] = r.activo ? (r.url || '#') : '#';
  }
  const sem = hors.find((h) => h.dia_semana === 9) || hors.find((h) => h.dia_semana <= 5) || {};
  const dom = hors.find((h) => h.dia_semana === 6) || {};

  const categorias = {};
  for (const c of catsDb) {
    categorias[c.slug] = {
      label: c.nombre,
      icon: c.icono || 'bi-tag',
      color: c.color || '#1a3a5c',
      bg: c.bg || '#e8edf4',
      ...(c.rubro_slug ? { rubro_slug: c.rubro_slug } : {}),
    };
  }

  const productos = prodsDb.map((p) => ({
    id: p.slug || String(p.id),
    nombre: p.nombre,
    categoria: p.categoria,
    precio: (p.mostrar_precio && p.precio != null) ? Number(p.precio) : null,
    descripcion: p.descripcion || '',
    imagen: p.imagen_url || '',
    destacado: !!p.destacado,
    activo: true,
  }));

  const salida = {
    empresa: {
      nombre: emp.nombre,
      slogan: emp.slogan || '',
      descripcion: emp.descripcion || '',
      fundacion: emp.fundacion == null ? null : Number(emp.fundacion),
      logo_icon: emp.logo_icon || 'bi-book-half',
    },
    contacto: {
      direccion: emp.direccion || '',
      telefono: tel.valor || '',
      whatsapp: wa.valor || '',
      email: mail.valor || '',
      facebook: redMap.facebook || '#',
      instagram: redMap.instagram || '#',
      tiktok: redMap.tiktok || '#',
    },
    horarios: {
      semana: { dias: sem.etiqueta || '', apertura: hora12(sem.apertura), cierre: hora12(sem.cierre) },
      domingo: { dias: dom.etiqueta || '', apertura: hora12(dom.apertura), cierre: hora12(dom.cierre) },
    },
    estadisticas: stats.map((s) => ({ numero: s.numero || '–', label: s.label })),
    hero: {
      badge: hero.badge || '',
      titulo: hero.titulo || '',
      descripcion: hero.descripcion || '',
      imagen_url: hero.imagen_url || '',
    },
    productos,
    categorias,
    testimonios: testis.map((t) => ({
      nombre: t.nombre,
      rol: t.rol,
      iniciales: t.iniciales,
      estrellas: t.estrellas == null ? null : Number(t.estrellas),
      texto: t.texto,
    })),
  };

  // Respaldo del archivo actual antes de sobrescribir.
  if (fs.existsSync(DESTINO)) {
    const bak = DESTINO + '.bak';
    fs.copyFileSync(DESTINO, bak);
    console.log('  Respaldo creado: backend/config/config.json.bak');
  }

  fs.writeFileSync(DESTINO, JSON.stringify(salida, null, 2) + '\n', 'utf8');

  const check = fs.readFileSync(DESTINO, 'utf8');
  console.log('  Escrito: backend/config/config.json');
  console.log('  Contiene U+FFFD:', check.includes('\uFFFD'));
  console.log('  Contiene "librería":', check.includes('librería'));
  console.log('  JSON válido:', (() => { try { JSON.parse(check); return true; } catch { return false; } })());
  console.log(`  productos: ${productos.length}  categorias: ${Object.keys(categorias).length}  testimonios: ${salida.testimonios.length}`);

  await pool.end();
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
