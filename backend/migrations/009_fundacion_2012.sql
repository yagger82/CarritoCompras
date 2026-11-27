-- =============================================================
-- Migración 009 — Fundación confirmada (2012)
--
-- 002 sembró 1998 como dato histórico. El dato comercial confirmado es
-- 2012, que ya estaba corregido en la base activa y en config.json.
-- Esta migración alinea también las instalaciones nuevas, el texto de
-- portada y retira la afirmación de «25 años», que no corresponde a 2012.
-- No toca contacto ni catálogo.
-- =============================================================

BEGIN;

UPDATE empresa
   SET fundacion = 2012
 WHERE fundacion = 1998;

UPDATE empresa
   SET descripcion = replace(
         descripcion,
         'Más de 25 años sirviendo',
         'Sirviendo'
       )
 WHERE descripcion LIKE '%Más de 25 años sirviendo%';

UPDATE portada
   SET badge = replace(badge, '1998', '2012')
 WHERE badge LIKE '%1998%';

COMMIT;
