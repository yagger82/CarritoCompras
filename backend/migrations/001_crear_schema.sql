-- =============================================================
-- Migración 001 — Esquema inicial San Antonio
-- =============================================================

-- ── Extensión para timestamps automáticos ──────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Función auxiliar updated_at ───────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- =============================================================
-- EMPRESA
-- =============================================================
CREATE TABLE IF NOT EXISTS empresa (
  id              SERIAL PRIMARY KEY,
  nombre          VARCHAR(100)  NOT NULL,
  razon_social    VARCHAR(150),
  ruc             VARCHAR(30),
  slogan          VARCHAR(200),
  descripcion     TEXT,
  logo_icon       VARCHAR(80)   DEFAULT 'bi-book-half',
  fundacion       SMALLINT      CHECK (fundacion >= 1800 AND fundacion <= 2100),
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_empresa_updated BEFORE UPDATE ON empresa
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- DIRECCIÓN
-- =============================================================
CREATE TABLE IF NOT EXISTS direccion_empresa (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  direccion       VARCHAR(200),
  ciudad          VARCHAR(100),
  barrio          VARCHAR(100),
  referencia      VARCHAR(300),
  latitud         NUMERIC(10,7),
  longitud        NUMERIC(10,7),
  enlace_mapa     TEXT,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_dir_updated BEFORE UPDATE ON direccion_empresa
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- CONTACTO
-- =============================================================
CREATE TABLE IF NOT EXISTS contacto_empresa (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  tipo            VARCHAR(30)   NOT NULL CHECK (tipo IN ('telefono','whatsapp','email','otro')),
  etiqueta        VARCHAR(60),
  valor           VARCHAR(200)  NOT NULL,
  es_principal    BOOLEAN       NOT NULL DEFAULT FALSE,
  es_whatsapp     BOOLEAN       NOT NULL DEFAULT FALSE,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_contacto_updated BEFORE UPDATE ON contacto_empresa
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- HORARIOS
-- =============================================================
CREATE TABLE IF NOT EXISTS horario_atencion (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  -- 0=Lun…6=Dom, 7=Feriado, 8=Lun-Vie, 9=Lun-Sab (rangos de conveniencia)
  dia_semana      SMALLINT      NOT NULL CHECK (dia_semana BETWEEN 0 AND 9),
  etiqueta        VARCHAR(30),   -- texto libre: "Lun – Sáb", "Dom", etc.
  apertura        TIME,
  cierre          TIME,
  cerrado         BOOLEAN       NOT NULL DEFAULT FALSE,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_horario_updated BEFORE UPDATE ON horario_atencion
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- REDES SOCIALES
-- =============================================================
CREATE TABLE IF NOT EXISTS red_social (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  plataforma      VARCHAR(40)   NOT NULL,
  url             TEXT,
  activo          BOOLEAN       NOT NULL DEFAULT FALSE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_red_updated BEFORE UPDATE ON red_social
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- PORTADA / HERO
-- =============================================================
CREATE TABLE IF NOT EXISTS portada (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  badge           VARCHAR(120),
  titulo          VARCHAR(300),
  subtitulo       TEXT,
  descripcion     TEXT,
  imagen_url      TEXT,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_portada_updated BEFORE UPDATE ON portada
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- ESTADÍSTICAS
-- =============================================================
CREATE TABLE IF NOT EXISTS estadistica (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  numero          VARCHAR(20),
  label           VARCHAR(80)   NOT NULL,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_estad_updated BEFORE UPDATE ON estadistica
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- TESTIMONIOS
-- =============================================================
CREATE TABLE IF NOT EXISTS testimonio (
  id              SERIAL PRIMARY KEY,
  empresa_id      INTEGER       NOT NULL REFERENCES empresa(id) ON DELETE RESTRICT,
  nombre          VARCHAR(100),
  rol             VARCHAR(80),
  iniciales       VARCHAR(4),
  estrellas       NUMERIC(2,1)  CHECK (estrellas >= 0 AND estrellas <= 5),
  texto           TEXT,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_testi_updated BEFORE UPDATE ON testimonio
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- SECCIÓN DEL SITIO (bloques generales: servicios, nosotros, etc.)
-- =============================================================
CREATE TABLE IF NOT EXISTS seccion_sitio (
  id              SERIAL PRIMARY KEY,
  codigo          VARCHAR(60)   NOT NULL UNIQUE,
  nombre          VARCHAR(100)  NOT NULL,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_seccion_updated BEFORE UPDATE ON seccion_sitio
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- RUBRO (nivel 1 de catálogo)
-- =============================================================
CREATE TABLE IF NOT EXISTS rubro (
  id              SERIAL PRIMARY KEY,
  nombre          VARCHAR(100)  NOT NULL,
  slug            VARCHAR(80)   NOT NULL UNIQUE,
  descripcion     TEXT,
  icono           VARCHAR(80),
  color           VARCHAR(10),
  bg              VARCHAR(10),
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_rubro_updated BEFORE UPDATE ON rubro
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- CATEGORÍA (nivel 2)
-- =============================================================
CREATE TABLE IF NOT EXISTS categoria (
  id              SERIAL PRIMARY KEY,
  rubro_id        INTEGER       NOT NULL REFERENCES rubro(id) ON DELETE RESTRICT,
  slug            VARCHAR(80)   NOT NULL UNIQUE,
  nombre          VARCHAR(100)  NOT NULL,
  descripcion     TEXT,
  icono           VARCHAR(80),
  color           VARCHAR(10),
  bg              VARCHAR(10),
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_categoria_updated BEFORE UPDATE ON categoria
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- =============================================================
-- PRODUCTO (nivel 3)
-- =============================================================
CREATE TABLE IF NOT EXISTS producto (
  id              SERIAL PRIMARY KEY,
  categoria_id    INTEGER       NOT NULL REFERENCES categoria(id) ON DELETE RESTRICT,
  nombre          VARCHAR(150)  NOT NULL,
  descripcion     TEXT,
  precio          NUMERIC(14,0),                 -- guaraníes, sin decimales
  moneda          CHAR(3)       NOT NULL DEFAULT 'PYG',
  mostrar_precio  BOOLEAN       NOT NULL DEFAULT FALSE,
  imagen_url      TEXT,
  destacado       BOOLEAN       NOT NULL DEFAULT FALSE,
  activo          BOOLEAN       NOT NULL DEFAULT TRUE,
  orden           SMALLINT      NOT NULL DEFAULT 0,
  slug_legacy     VARCHAR(60),                   -- id original del config.json (p001, etc.)
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE TRIGGER trg_producto_updated BEFORE UPDATE ON producto
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Índices útiles
CREATE INDEX IF NOT EXISTS idx_categoria_rubro  ON categoria(rubro_id);
CREATE INDEX IF NOT EXISTS idx_producto_cat     ON producto(categoria_id);
CREATE INDEX IF NOT EXISTS idx_rubro_activo     ON rubro(activo, orden);
CREATE INDEX IF NOT EXISTS idx_categoria_activo ON categoria(activo, orden);
CREATE INDEX IF NOT EXISTS idx_producto_activo  ON producto(activo, orden);
