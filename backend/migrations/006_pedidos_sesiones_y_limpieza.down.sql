-- Revierte solo los objetos de la migración 006.
-- No borra pedidos, clientes, productos ni carritos.

BEGIN;

DROP TABLE IF EXISTS admin_sesion;

DROP INDEX IF EXISTS idx_carrito_anon_expira;

ALTER TABLE pedido DROP CONSTRAINT IF EXISTS pedido_carrito_id_uniq;
ALTER TABLE pedido DROP CONSTRAINT IF EXISTS pedido_carrito_id_fkey;
ALTER TABLE pedido DROP COLUMN IF EXISTS carrito_id;

ALTER TABLE carrito ALTER COLUMN token_sesion DROP NOT NULL;

COMMIT;
