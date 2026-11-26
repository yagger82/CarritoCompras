/**
 * Opciones del Pool de PostgreSQL.
 * DATABASE_URL tiene prioridad (Railway y otros proveedores).
 * En local se usan PGHOST, PGPORT, PGDATABASE, PGUSER y PGPASSWORD.
 *
 * Si la URL pide TLS, el certificado se verifica. No se aceptan
 * certificados inválidos de forma general.
 */
'use strict';

function opcionesPool() {
  const base = { max: 10, idleTimeoutMillis: 30000 };
  const url = process.env.DATABASE_URL;
  if (url) {
    const opciones = Object.assign({}, base, { connectionString: url });
    let sslmode = '';
    try {
      sslmode = (new URL(url).searchParams.get('sslmode') || '').toLowerCase();
    } catch (_) {
      sslmode = '';
    }
    if (sslmode === 'require' || sslmode === 'verify-ca' || sslmode === 'verify-full') {
      opciones.ssl = { rejectUnauthorized: true };
    }
    return opciones;
  }
  return Object.assign({}, base, {
    host: process.env.PGHOST || '127.0.0.1',
    port: parseInt(process.env.PGPORT || '5432', 10),
    database: process.env.PGDATABASE || 'san_antonio',
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
  });
}

module.exports = { opcionesPool };
