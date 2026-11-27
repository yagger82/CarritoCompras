-- =============================================================
-- Reversión de 009 — vuelve al dato histórico del seed (1998)
--
-- Es una reversión explícita para poder deshacer la migración en una
-- instalación de prueba. No debe ejecutarse en producción sin una
-- decisión del comercio.
-- =============================================================

BEGIN;

UPDATE empresa
   SET fundacion = 1998
 WHERE fundacion = 2012;

UPDATE empresa
   SET descripcion = replace(
         descripcion,
         'confianza. Sirviendo a nuestra comunidad',
         'confianza. Más de 25 años sirviendo a nuestra comunidad'
       )
 WHERE descripcion = 'Tu librería, ferretería y punto de servicios financieros de confianza. Sirviendo a nuestra comunidad con calidad y dedicación.';

UPDATE portada
   SET badge = replace(badge, '2012', '1998')
 WHERE badge LIKE '%2012%';

COMMIT;
