-- =============================================================
-- Migración 002 — Datos iniciales migrados desde config.json
-- Fuente original: backend/config/config.json (conservada intacta)
-- =============================================================

-- ── EMPRESA ───────────────────────────────────────────────
INSERT INTO empresa (nombre, slogan, descripcion, logo_icon, fundacion)
VALUES (
  'San Antonio',
  'Tu tienda de librería y ferretería de confianza',
  'Tu librería, ferretería y punto de servicios financieros de confianza. Más de 25 años sirviendo a nuestra comunidad con calidad y dedicación.',
  'bi-book-half',
  1998
)
ON CONFLICT DO NOTHING;

-- ── DIRECCIÓN ─────────────────────────────────────────────
INSERT INTO direccion_empresa (empresa_id, direccion, ciudad, activo)
SELECT id, 'itaugua ybyraty', NULL, TRUE
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- ── CONTACTOS ─────────────────────────────────────────────
-- Teléfono
INSERT INTO contacto_empresa (empresa_id, tipo, etiqueta, valor, es_principal, es_whatsapp, activo, orden)
SELECT id, 'telefono', 'Teléfono', '+595 991214432', TRUE, FALSE, TRUE, 1
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- WhatsApp (mismo número)
INSERT INTO contacto_empresa (empresa_id, tipo, etiqueta, valor, es_principal, es_whatsapp, activo, orden)
SELECT id, 'whatsapp', 'WhatsApp', '595991214432', FALSE, TRUE, TRUE, 2
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- Email
INSERT INTO contacto_empresa (empresa_id, tipo, etiqueta, valor, es_principal, es_whatsapp, activo, orden)
SELECT id, 'email', 'Correo', 'consultas@san-antonio.com.py', FALSE, FALSE, TRUE, 3
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- ── HORARIOS ──────────────────────────────────────────────
-- Lun–Sáb  (dia_semana=9 = rango Lun-Sab)
INSERT INTO horario_atencion (empresa_id, dia_semana, etiqueta, apertura, cierre, cerrado, activo, orden)
SELECT id, 9, 'Lun – Sáb', '07:00', '19:00', FALSE, TRUE, 1
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;
-- Domingo no tiene horario cargado en config.json (campos vacíos) → se inserta como cerrado
INSERT INTO horario_atencion (empresa_id, dia_semana, etiqueta, apertura, cierre, cerrado, activo, orden)
SELECT id, 6, 'Dom', NULL, NULL, TRUE, FALSE, 2
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- ── REDES SOCIALES ────────────────────────────────────────
-- Todas marcadas como inactivas porque sus URLs en config.json son "#"
INSERT INTO red_social (empresa_id, plataforma, url, activo, orden)
SELECT id, 'Facebook',  '#', FALSE, 1 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;
INSERT INTO red_social (empresa_id, plataforma, url, activo, orden)
SELECT id, 'Instagram', '#', FALSE, 2 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;
INSERT INTO red_social (empresa_id, plataforma, url, activo, orden)
SELECT id, 'TikTok',    '#', FALSE, 3 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;

-- ── PORTADA / HERO ────────────────────────────────────────
INSERT INTO portada (empresa_id, badge, titulo, descripcion, imagen_url, activo)
SELECT id,
  'Desde 1998 en tu comunidad',
  'Tu tienda de <span>librería</span> y ferretería de confianza',
  'Cuadernos, libros, lápices, útiles escolares y herramientas de ferretería — todo lo que necesitas bajo un mismo techo.',
  'https://images.unsplash.com/photo-1507842217343-583bb7270b66?auto=format&fit=crop&w=1600&q=80',
  TRUE
FROM empresa WHERE nombre = 'San Antonio'
ON CONFLICT DO NOTHING;

-- ── ESTADÍSTICAS ──────────────────────────────────────────
-- Los valores "–" indican que no hay cifras confirmadas; se mantienen
-- exactamente como estaban en config.json para que el admin las complete.
INSERT INTO estadistica (empresa_id, numero, label, activo, orden)
SELECT id, '–', 'Años de experiencia', TRUE, 1 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;
INSERT INTO estadistica (empresa_id, numero, label, activo, orden)
SELECT id, '–', 'Amplio stock',         TRUE, 2 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;
INSERT INTO estadistica (empresa_id, numero, label, activo, orden)
SELECT id, '–', 'Clientes satisfechos', TRUE, 3 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;
INSERT INTO estadistica (empresa_id, numero, label, activo, orden)
SELECT id, '–', 'Servicios disponibles',TRUE, 4 FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;

-- ── TESTIMONIOS ───────────────────────────────────────────
-- NOTA: estos testimonios provienen de los datos de demostración del config.json.
-- El responsable del comercio debe confirmar si son reales antes de activarlos
-- en la web. Se insertan como INACTIVOS por precaución.
INSERT INTO testimonio (empresa_id, nombre, rol, iniciales, estrellas, texto, activo, orden)
SELECT id, 'María Rodríguez', 'Madre de familia', 'MR', 5,
  'Llevo años comprando todos los útiles de mis hijos aquí. Siempre tienen todo lo que necesito y a buen precio.',
  FALSE, 1
FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;

INSERT INTO testimonio (empresa_id, nombre, rol, iniciales, estrellas, texto, activo, orden)
SELECT id, 'José Leiva', 'Técnico independiente', 'JL', 5,
  'Hago mis recargas y giros aquí desde hace dos años. Super rápido y sin problemas.',
  FALSE, 2
FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;

INSERT INTO testimonio (empresa_id, nombre, rol, iniciales, estrellas, texto, activo, orden)
SELECT id, 'Ana Córdova', 'Estudiante de diseño', 'AC', 4.5,
  'El surtido de lápices y materiales de arte es increíble. Muy recomendado para artistas.',
  FALSE, 3
FROM empresa WHERE nombre = 'San Antonio' ON CONFLICT DO NOTHING;

-- ── SECCIONES DEL SITIO ───────────────────────────────────
INSERT INTO seccion_sitio (codigo, nombre, activo, orden) VALUES
  ('hero',        'Portada / Hero',          TRUE,  1),
  ('estadisticas','Estadísticas',            FALSE, 2),
  ('servicios',   'Servicios financieros',   TRUE,  3),
  ('nosotros',    'Por qué elegirnos',       TRUE,  4),
  ('testimonios', 'Testimonios',             FALSE, 5),
  ('contacto',    'Contacto',                TRUE,  6)
ON CONFLICT (codigo) DO NOTHING;

-- =============================================================
-- RUBROS — migrados desde las categorías del config.json
-- Las 7 categorías existentes se agrupan en 2 rubros:
--   - libreria  (cuadernos, lapices, libros, utiles, papeleria, arte)
--   - ferreteria
-- =============================================================
INSERT INTO rubro (nombre, slug, descripcion, icono, color, bg, activo, orden) VALUES
  ('Librería y Papelería', 'libreria',   'Cuadernos, útiles, libros y materiales de arte', 'bi-book-half',  '#1a3a5c', '#e8edf4', TRUE,  1),
  ('Ferretería',           'ferreteria', 'Herramientas y materiales para el hogar y la construcción', 'bi-tools', '#1a3a5c', '#e8edf4', TRUE,  2)
ON CONFLICT (slug) DO NOTHING;

-- =============================================================
-- CATEGORÍAS — migradas desde config.json
-- Cada categoría se asigna a su rubro correspondiente.
-- =============================================================
-- Rubro librería
INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'cuadernos', 'Cuadernos y Libretas', 'bi-journal-text', '#e8a020', '#fef3e2', TRUE, 1
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'lapices', 'Lápices y Bolígrafos', 'bi-pencil-fill', '#1a6fa0', '#e8f4fd', TRUE, 2
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'libros', 'Libros y Textos', 'bi-book-fill', '#c0392b', '#fce8e8', TRUE, 3
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'utiles', 'Útiles Escolares', 'bi-scissors', '#2e7d32', '#e8f8e8', TRUE, 4
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'papeleria', 'Papelería y Oficina', 'bi-file-earmark-text', '#7b2d8b', '#f3e8fd', TRUE, 5
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'arte', 'Arte y Manualidades', 'bi-palette-fill', '#d4a017', '#fff3cd', TRUE, 6
FROM rubro r WHERE r.slug = 'libreria' ON CONFLICT (slug) DO NOTHING;

-- Rubro ferretería
INSERT INTO categoria (rubro_id, slug, nombre, icono, color, bg, activo, orden)
SELECT r.id, 'ferreteria', 'Ferretería', 'bi-tools', '#1a3a5c', '#e8edf4', TRUE, 1
FROM rubro r WHERE r.slug = 'ferreteria' ON CONFLICT (slug) DO NOTHING;

-- =============================================================
-- PRODUCTOS — migrados desde config.json
-- precio NULL → mostrar_precio=FALSE
-- precio numérico → mostrar_precio=TRUE
-- =============================================================
INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Cuaderno universitario 100 hojas', 'Univ. Alamo Silver 48H',
  9500, 'PYG', TRUE,
  'https://images.unsplash.com/photo-1456735190827-d1262f71b8a3?auto=format&fit=crop&w=400&q=80',
  TRUE, TRUE, 1, 'p001'
FROM categoria c WHERE c.slug = 'cuadernos' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Faber-Castell Lápiz de Color 12 Colores Bicolor', 'Set de 12 lápices de colores brillantes para arte y escuela.',
  24800, 'PYG', TRUE,
  'https://images.unsplash.com/photo-1587464225324-5ef72e3b4b1c?auto=format&fit=crop&w=400&q=80',
  TRUE, TRUE, 1, 'p002'
FROM categoria c WHERE c.slug = 'lapices' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Libro de texto Matemáticas 5°', 'Libro de texto oficial de matemáticas para quinto grado.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1513475382585-d06e58bcb0e0?auto=format&fit=crop&w=400&q=80',
  TRUE, TRUE, 1, 'p003'
FROM categoria c WHERE c.slug = 'libros' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Kit útiles escolares básico', 'Regla, compás, escuadra, transportador y borrador.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1503676260728-1c00da094a0b?auto=format&fit=crop&w=400&q=80',
  TRUE, TRUE, 1, 'p004'
FROM categoria c WHERE c.slug = 'utiles' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Resma papel bond carta', 'Resma de 500 hojas papel bond 75g tamaño carta.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1568667256549-094345857637?auto=format&fit=crop&w=400&q=80',
  FALSE, TRUE, 1, 'p005'
FROM categoria c WHERE c.slug = 'papeleria' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Set acuarelas 24 colores', 'Acuarelas profesionales en pastilla, 24 colores vivos.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1513364776144-60967b0f800f?auto=format&fit=crop&w=400&q=80',
  FALSE, TRUE, 1, 'p006'
FROM categoria c WHERE c.slug = 'arte' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Bolígrafo azul BIC x10', 'Pack de 10 bolígrafos BIC azules punta media.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1455390582262-044cdead277a?auto=format&fit=crop&w=400&q=80',
  FALSE, TRUE, 2, 'p007'
FROM categoria c WHERE c.slug = 'lapices' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Mochila escolar mediana', 'Mochila resistente con múltiples compartimentos.',
  NULL, 'PYG', FALSE,
  'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?auto=format&fit=crop&w=400&q=80',
  FALSE, TRUE, 2, 'p008'
FROM categoria c WHERE c.slug = 'utiles' ON CONFLICT DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, imagen_url, destacado, activo, orden, slug_legacy)
SELECT c.id,
  'MAZO CON MANGO TRAMONTINA 40508-1500 1,5KGS – CÓD: 632',
  'Romper una pared puede ser mucho más difícil sin las mazas de Tramontina. Resistentes y seguras son las herramientas perfectas para usted, que trabaja en la construcción civil o con pequeñas reparaciones.',
  54000, 'PYG', TRUE,
  'https://fmcomercial.com.py/wp-content/uploads/2024/05/MAZO-CON-MANGO-TRAMONTINA-40508-1500-15KGS.jpg',
  TRUE, TRUE, 1, 'p1795459571074'
FROM categoria c WHERE c.slug = 'ferreteria' ON CONFLICT DO NOTHING;
