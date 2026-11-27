-- =============================================================
-- Migración 007 — Contacto comercial real y sin `valor` vacío
--
-- Objetivos:
--  1. contacto_empresa.valor NOT NULL impide guardar un contacto vacío.
--     Para "vaciar" un contacto desde el panel se usa activo = FALSE.
--     Esta migración relaja NOT NULL para que la columna refleje lo que el
--     panel puede hacer, sin borrar filas ni sobrescribir valores reales.
--  2. Los datos de ejemplo del seed (correo consultas@san-antonio.com.py)
--     quedan inactivos si nadie los cambió. Si una instalación ya tiene un
--     correo real configurado, esta migración NO lo toca.
--  3. Las redes sociales con url '#' o nula quedan inactivas (contrato:
--     un enlace vacío o '#' está desactivado).
--
-- No inventa direcciones, horarios ni contactos. No toca catálogo.
-- =============================================================

BEGIN;

-- 1) Un contacto vacío se expresa con activo = FALSE, no con valor nulo.
ALTER TABLE contacto_empresa
  ALTER COLUMN valor DROP NOT NULL;

-- 2) El correo de ejemplo del seed deja de publicarse si sigue tal cual.
UPDATE contacto_empresa
   SET activo = FALSE
 WHERE tipo = 'email'
   AND valor = 'consultas@san-antonio.com.py';

-- 3) Redes sociales desactivadas con enlace vacío o '#'.
UPDATE red_social
   SET activo = FALSE
 WHERE url IS NULL OR btrim(url) = '' OR btrim(url) = '#';

COMMIT;
