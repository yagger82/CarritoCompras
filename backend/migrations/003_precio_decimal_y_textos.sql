-- =============================================================
-- Migración 003 — Precio con decimales y corrección de datos
-- ya migrados desde config.json
-- =============================================================

ALTER TABLE producto
  ALTER COLUMN precio TYPE NUMERIC(14,2);

-- La ciudad "Itauguá" no estaba en la fuente: el texto original es solo
-- "itaugua ybyraty". Se deja la ciudad vacía para no publicar un dato inferido.
UPDATE direccion_empresa
SET ciudad = NULL
WHERE direccion = 'itaugua ybyraty'
  AND ciudad = 'Itauguá';

-- Textos de testimonio: volver al texto exacto de config.json.
UPDATE testimonio
SET texto = 'Llevo años comprando todos los útiles de mis hijos aquí. Siempre tienen todo lo que necesito y a buen precio.'
WHERE nombre = 'María Rodríguez'
  AND texto LIKE 'Llevo años comprando todos los útiles de mis hijos aquí.%';

UPDATE testimonio
SET texto = 'Hago mis recargas y giros aquí desde hace dos años. Super rápido y sin problemas.'
WHERE nombre = 'José Leiva'
  AND texto LIKE 'Hago mis recargas y giros aquí desde hace dos años.%';

UPDATE testimonio
SET texto = 'El surtido de lápices y materiales de arte es increíble. Muy recomendado para artistas.'
WHERE nombre = 'Ana Córdova'
  AND texto LIKE 'El surtido de lápices y materiales de arte es increíble.%';

CREATE UNIQUE INDEX IF NOT EXISTS uq_producto_slug_legacy
  ON producto (slug_legacy)
  WHERE slug_legacy IS NOT NULL;
