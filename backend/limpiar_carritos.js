/**
 * Borra carritos anónimos vencidos y, por ON DELETE CASCADE, sus ítems.
 *
 * No borra pedidos, detalles, pagos, clientes ni carritos referenciados
 * por pedido.carrito_id.
 *
 * No hay un programador de tareas en el proyecto. Ejecutar a mano:
 *   npm run carritos:limpiar
 *
 * Usa DATABASE_URL o, si no existe, PGHOST, PGPORT, PGDATABASE, PGUSER
 * y PGPASSWORD. No imprime la cadena de conexión.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split('\n').forEach((line) => {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  });
}

const { Pool } = require('pg');
const { opcionesPool } = require('./pg_config');
const { limpiarExpirados } = require('./carrito');

async function main() {
  const pool = new Pool(opcionesPool());
  try {
    const borrados = await limpiarExpirados(pool);
    console.log(`Carritos anónimos vencidos eliminados: ${borrados}`);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('[limpieza]', error.message);
    process.exit(1);
  });
}
