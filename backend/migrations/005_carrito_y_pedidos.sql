-- =============================================================
-- Migración 005 — Esquema para carrito y pedidos
-- No modifica rubro, categoria ni producto.
-- No inserta clientes, carritos ni pedidos de ejemplo.
-- producto.id es INTEGER (SERIAL). Las FK usan ese tipo.
-- =============================================================

BEGIN;

-- ── Cliente de contacto, sin cuenta ni contraseña ─────────
CREATE TABLE IF NOT EXISTS cliente (
  id          SERIAL PRIMARY KEY,
  nombre      VARCHAR(150) NOT NULL,
  telefono    VARCHAR(40)  NOT NULL,
  correo      VARCHAR(200),
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
DROP TRIGGER IF EXISTS trg_cliente_updated ON cliente;
CREATE TRIGGER trg_cliente_updated BEFORE UPDATE ON cliente
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Carrito temporal ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS carrito (
  id            SERIAL PRIMARY KEY,
  cliente_id    INTEGER REFERENCES cliente(id) ON DELETE RESTRICT,
  token_sesion  VARCHAR(80),
  estado        VARCHAR(20) NOT NULL DEFAULT 'abierto',
  expira_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT carrito_estado_chk CHECK (estado IN ('abierto', 'convertido', 'expirado')),
  CONSTRAINT carrito_token_sesion_uniq UNIQUE (token_sesion)
);
DROP TRIGGER IF EXISTS trg_carrito_updated ON carrito;
CREATE TRIGGER trg_carrito_updated BEFORE UPDATE ON carrito
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Ítems del carrito. El precio vigente se consulta en producto al confirmar. ──
CREATE TABLE IF NOT EXISTS carrito_item (
  id          SERIAL PRIMARY KEY,
  carrito_id  INTEGER NOT NULL REFERENCES carrito(id) ON DELETE CASCADE,
  producto_id INTEGER NOT NULL REFERENCES producto(id) ON DELETE RESTRICT,
  cantidad    INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT carrito_item_cantidad_chk CHECK (cantidad > 0),
  CONSTRAINT carrito_item_producto_uniq UNIQUE (carrito_id, producto_id)
);
DROP TRIGGER IF EXISTS trg_carrito_item_updated ON carrito_item;
CREATE TRIGGER trg_carrito_item_updated BEFORE UPDATE ON carrito_item
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Pedido. total = subtotal + costo_entrega. ─────────────
CREATE TABLE IF NOT EXISTS pedido (
  id             SERIAL PRIMARY KEY,
  numero_pedido  VARCHAR(40)  NOT NULL,
  cliente_id     INTEGER      NOT NULL REFERENCES cliente(id) ON DELETE RESTRICT,
  estado         VARCHAR(30)  NOT NULL DEFAULT 'pendiente_confirmacion',
  moneda         CHAR(3)      NOT NULL DEFAULT 'PYG',
  subtotal       NUMERIC(14,2) NOT NULL DEFAULT 0,
  costo_entrega  NUMERIC(14,2) NOT NULL DEFAULT 0,
  total          NUMERIC(14,2) NOT NULL DEFAULT 0,
  observacion    TEXT,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT pedido_numero_uniq UNIQUE (numero_pedido),
  CONSTRAINT pedido_estado_chk CHECK (
    estado IN ('pendiente_confirmacion', 'confirmado', 'preparando', 'listo', 'entregado', 'cancelado')
  ),
  CONSTRAINT pedido_subtotal_chk CHECK (subtotal >= 0),
  CONSTRAINT pedido_costo_entrega_chk CHECK (costo_entrega >= 0),
  CONSTRAINT pedido_total_chk CHECK (total >= 0),
  CONSTRAINT pedido_total_coherente_chk CHECK (total = subtotal + costo_entrega)
);
DROP TRIGGER IF EXISTS trg_pedido_updated ON pedido;
CREATE TRIGGER trg_pedido_updated BEFORE UPDATE ON pedido
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Detalle histórico. Sobrevive aunque cambie o no se pueda borrar el producto. ──
CREATE TABLE IF NOT EXISTS pedido_detalle (
  id               SERIAL PRIMARY KEY,
  pedido_id        INTEGER NOT NULL REFERENCES pedido(id) ON DELETE RESTRICT,
  producto_id      INTEGER REFERENCES producto(id) ON DELETE RESTRICT,
  nombre_producto  VARCHAR(150) NOT NULL,
  precio_unitario  NUMERIC(14,2) NOT NULL,
  cantidad         INTEGER NOT NULL,
  subtotal_linea   NUMERIC(14,2) NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pedido_detalle_cantidad_chk CHECK (cantidad > 0),
  CONSTRAINT pedido_detalle_precio_chk CHECK (precio_unitario >= 0),
  CONSTRAINT pedido_detalle_subtotal_chk CHECK (subtotal_linea >= 0),
  CONSTRAINT pedido_detalle_linea_coherente_chk CHECK (subtotal_linea = precio_unitario * cantidad)
);

-- ── Entrega o retiro. Un pedido tiene como máximo un registro. ──
CREATE TABLE IF NOT EXISTS pedido_entrega (
  id          SERIAL PRIMARY KEY,
  pedido_id   INTEGER NOT NULL REFERENCES pedido(id) ON DELETE RESTRICT,
  modalidad   VARCHAR(20) NOT NULL DEFAULT 'retiro_local',
  direccion   VARCHAR(200),
  referencia  VARCHAR(300),
  ciudad      VARCHAR(100),
  barrio      VARCHAR(100),
  costo       NUMERIC(14,2) NOT NULL DEFAULT 0,
  estado      VARCHAR(30),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pedido_entrega_pedido_uniq UNIQUE (pedido_id),
  CONSTRAINT pedido_entrega_modalidad_chk CHECK (modalidad IN ('retiro_local', 'entrega')),
  CONSTRAINT pedido_entrega_costo_chk CHECK (costo >= 0),
  CONSTRAINT pedido_entrega_estado_chk CHECK (
    estado IS NULL OR estado IN ('pendiente', 'preparando', 'en_camino', 'entregado', 'cancelado')
  )
);
DROP TRIGGER IF EXISTS trg_pedido_entrega_updated ON pedido_entrega;
CREATE TRIGGER trg_pedido_entrega_updated BEFORE UPDATE ON pedido_entrega
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── Pago registrado, sin datos de tarjeta ni credenciales. ──
CREATE TABLE IF NOT EXISTS pago (
  id                  SERIAL PRIMARY KEY,
  pedido_id           INTEGER NOT NULL REFERENCES pedido(id) ON DELETE RESTRICT,
  metodo              VARCHAR(30) NOT NULL,
  estado              VARCHAR(30) NOT NULL DEFAULT 'pendiente',
  importe             NUMERIC(14,2) NOT NULL,
  referencia_externa  VARCHAR(120),
  confirmado_at       TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT pago_metodo_chk CHECK (metodo IN ('pago_al_retirar', 'transferencia')),
  CONSTRAINT pago_estado_chk CHECK (
    estado IN ('pendiente', 'pendiente_verificacion', 'confirmado', 'rechazado', 'reembolsado')
  ),
  CONSTRAINT pago_importe_chk CHECK (importe >= 0)
);
DROP TRIGGER IF EXISTS trg_pago_updated ON pago;
CREATE TRIGGER trg_pago_updated BEFORE UPDATE ON pago
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_cliente_telefono    ON cliente(telefono);
CREATE INDEX IF NOT EXISTS idx_carrito_cliente     ON carrito(cliente_id);
CREATE INDEX IF NOT EXISTS idx_carrito_estado      ON carrito(estado);
CREATE INDEX IF NOT EXISTS idx_carrito_item_prod   ON carrito_item(producto_id);
CREATE INDEX IF NOT EXISTS idx_pedido_cliente      ON pedido(cliente_id);
CREATE INDEX IF NOT EXISTS idx_pedido_estado       ON pedido(estado);
CREATE INDEX IF NOT EXISTS idx_pedido_detalle_ped  ON pedido_detalle(pedido_id);
CREATE INDEX IF NOT EXISTS idx_pedido_detalle_prod ON pedido_detalle(producto_id);
CREATE INDEX IF NOT EXISTS idx_pago_pedido         ON pago(pedido_id);
CREATE INDEX IF NOT EXISTS idx_pago_estado         ON pago(estado);

COMMIT;
