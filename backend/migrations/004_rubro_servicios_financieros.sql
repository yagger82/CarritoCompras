-- =============================================================
-- Migración 004 — Rubro de intermediación financiera
-- Los servicios que ya muestra index.html pasan a ser productos
-- de una categoría de ese rubro. No se agregan servicios nuevos.
-- =============================================================

ALTER TABLE producto ADD COLUMN IF NOT EXISTS icono VARCHAR(80);

INSERT INTO rubro (nombre, slug, descripcion, icono, color, bg, activo, orden)
VALUES (
  'Intermediación financiera',
  'servicios',
  'Además de librería y ferretería, San Antonio ofrece servicios de intermediación financiera. Consultá directamente en el local para conocer disponibilidad y condiciones actuales.',
  'bi-bank2',
  '#1a3a5c',
  '#e8edf4',
  TRUE,
  3
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO categoria (rubro_id, slug, nombre, descripcion, icono, color, bg, activo, orden)
SELECT r.id, 'servicios-financieros', 'Servicios financieros',
  'Servicios de intermediación financiera disponibles en el local.',
  'bi-cash-coin', '#1a6fa0', '#e8f4fd', TRUE, 1
FROM rubro r WHERE r.slug = 'servicios'
ON CONFLICT (slug) DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Recargas de Saldo',
  'Recarga de saldo telefónico para distintos operadores. Consultá disponibilidad en el local.',
  NULL, 'PYG', FALSE, 'bi-phone-fill', FALSE, TRUE, 1, 's001'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Envío de Giros',
  'Servicio de envío de giros telefónicos. Consultá en el local para conocer los operadores disponibles.',
  NULL, 'PYG', FALSE, 'bi-send-fill', FALSE, TRUE, 2, 's002'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Depósito de Dinero',
  'Realizá depósitos bancarios o de billeteras digitales. Consultá los bancos y plataformas disponibles en el local.',
  NULL, 'PYG', FALSE, 'bi-bank2', FALSE, TRUE, 3, 's003'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Retiro de Dinero',
  'Retiro de efectivo desde cuentas bancarias o billeteras digitales. Consultá disponibilidad en el local.',
  NULL, 'PYG', FALSE, 'bi-cash-coin', FALSE, TRUE, 4, 's004'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Pago de Servicios',
  'Pago de facturas de servicios públicos y privados. Consultá qué servicios están disponibles en el local.',
  NULL, 'PYG', FALSE, 'bi-receipt-cutoff', FALSE, TRUE, 5, 's005'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;

INSERT INTO producto (categoria_id, nombre, descripcion, precio, moneda, mostrar_precio, icono, destacado, activo, orden, slug_legacy)
SELECT c.id, 'Otros servicios financieros',
  'Para conocer todos los servicios disponibles y sus condiciones actuales, consultá directamente en el local.',
  NULL, 'PYG', FALSE, 'bi-shield-check', FALSE, TRUE, 6, 's006'
FROM categoria c WHERE c.slug = 'servicios-financieros'
ON CONFLICT (slug_legacy) WHERE slug_legacy IS NOT NULL DO NOTHING;
