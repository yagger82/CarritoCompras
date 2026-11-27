-- =============================================================
-- Reversión de 008 — Pedidos: índices de la bandeja administrativa
-- Solo elimina los índices. No toca filas de pedido.
-- =============================================================

BEGIN;

DROP INDEX IF EXISTS idx_pedido_numero_trgm;
DROP INDEX IF EXISTS idx_pedido_created_at;

COMMIT;
