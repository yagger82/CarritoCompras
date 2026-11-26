-- Revierte solo las tablas de la migración 005.
-- No toca rubro, categoria, producto ni el resto del catálogo.

BEGIN;

DROP TABLE IF EXISTS pago;
DROP TABLE IF EXISTS pedido_entrega;
DROP TABLE IF EXISTS pedido_detalle;
DROP TABLE IF EXISTS pedido;
DROP TABLE IF EXISTS carrito_item;
DROP TABLE IF EXISTS carrito;
DROP TABLE IF EXISTS cliente;

COMMIT;
