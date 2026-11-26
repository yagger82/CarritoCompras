-- =============================================================
-- Migración 006 — Pedido ligado al carrito, token obligatorio,
-- sesiones del panel y precisión monetaria.
-- No modifica filas de catálogo ni inventa tokens.
-- =============================================================

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM carrito WHERE token_sesion IS NULL) THEN
    RAISE EXCEPTION
      'Migración 006 detenida: hay carritos con token_sesion nulo. No se generan tokens automáticos. Corrige esas filas y vuelve a ejecutar la migración.';
  END IF;
END $$;

ALTER TABLE carrito
  ALTER COLUMN token_sesion SET NOT NULL;

ALTER TABLE pedido
  ADD COLUMN IF NOT EXISTS carrito_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'pedido_carrito_id_fkey'
  ) THEN
    ALTER TABLE pedido
      ADD CONSTRAINT pedido_carrito_id_fkey
      FOREIGN KEY (carrito_id) REFERENCES carrito(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'pedido_carrito_id_uniq'
  ) THEN
    ALTER TABLE pedido
      ADD CONSTRAINT pedido_carrito_id_uniq UNIQUE (carrito_id);
  END IF;
END $$;

-- Los pedidos anteriores a esta columna quedan con carrito_id nulo.
-- Los pedidos nuevos deben informarlo desde la aplicación.

CREATE INDEX IF NOT EXISTS idx_carrito_anon_expira
  ON carrito (expira_at)
  WHERE cliente_id IS NULL AND estado IN ('abierto', 'expirado');

-- La escala ya es NUMERIC(14,2) desde las migraciones 003 y 005.
-- Se vuelve a declarar para alinear instalaciones viejas sin cambiar
-- importes que ya tienen dos decimales.
ALTER TABLE producto
  ALTER COLUMN precio TYPE NUMERIC(14,2) USING ROUND(precio, 2);
ALTER TABLE pedido
  ALTER COLUMN subtotal TYPE NUMERIC(14,2) USING ROUND(subtotal, 2),
  ALTER COLUMN costo_entrega TYPE NUMERIC(14,2) USING ROUND(costo_entrega, 2),
  ALTER COLUMN total TYPE NUMERIC(14,2) USING ROUND(total, 2);
ALTER TABLE pedido_detalle
  ALTER COLUMN precio_unitario TYPE NUMERIC(14,2) USING ROUND(precio_unitario, 2),
  ALTER COLUMN subtotal_linea TYPE NUMERIC(14,2) USING ROUND(subtotal_linea, 2);
ALTER TABLE pedido_entrega
  ALTER COLUMN costo TYPE NUMERIC(14,2) USING ROUND(costo, 2);
ALTER TABLE pago
  ALTER COLUMN importe TYPE NUMERIC(14,2) USING ROUND(importe, 2);

CREATE TABLE IF NOT EXISTS admin_sesion (
  id          SERIAL PRIMARY KEY,
  token_hash  CHAR(64) NOT NULL,
  expira_at   TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT admin_sesion_token_hash_uniq UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_admin_sesion_expira ON admin_sesion (expira_at);

COMMIT;
