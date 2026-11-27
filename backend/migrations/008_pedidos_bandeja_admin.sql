-- =============================================================
-- Migración 008 — Índices para la bandeja administrativa de pedidos
--
-- La bandeja lista pedidos del más reciente al más antiguo y busca por
-- número de pedido. No cambia tablas ni estados: reutiliza el esquema de
-- 005. Solo agrega índices que hacen esas dos consultas eficientes.
--
-- Compatible con instalaciones existentes: IF NOT EXISTS en todo.
-- =============================================================

BEGIN;

-- Listado "del más reciente al más antiguo".
CREATE INDEX IF NOT EXISTS idx_pedido_created_at
  ON pedido (created_at DESC, id DESC);

-- Búsqueda por número (ILIKE '%texto%'). El patrón de prefijo usa el
-- índice de texto; la búsqueda contiene-cadena se resuelve igual, sin error.
CREATE INDEX IF NOT EXISTS idx_pedido_numero_trgm
  ON pedido (LOWER(numero_pedido) text_pattern_ops);

COMMIT;
