/**
 * Carrito anónimo y creación de pedidos.
 *
 * La cookie `session` del servidor solo autentica el panel y vive en memoria.
 * No identifica a un comprador, así que el carrito usa `token_sesion`:
 * 32 bytes aleatorios en hexadecimal, generados aquí y guardados en PostgreSQL.
 *
 * Los precios salen de `producto` y solo si mostrar_precio está activo.
 * El navegador no puede fijar importes. En esta etapa solo se admite PYG.
 * No hay zonas ni tarifas de entrega: la modalidad entrega se rechaza.
 * El retiro en el local no tiene costo de envío.
 */
'use strict';

const crypto = require('crypto');
const { pool } = require('./db');

const DIAS_VIGENCIA = 7;
const CANTIDAD_MAX = 999;
const COSTO_RETIRO = '0.00';

class ErrorApi extends Error {
  constructor(status, codigo, mensaje, extra) {
    super(mensaje);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra || null;
  }

  toJSON() {
    return Object.assign({ error: this.message, codigo: this.codigo }, this.extra || {});
  }
}

function tokenNuevo() {
  return crypto.randomBytes(32).toString('hex');
}

function tokenValido(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

function generarNumeroPedido(fecha) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, '0');
  const d = String(fecha.getDate()).padStart(2, '0');
  const sufijo = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SA-${y}${m}${d}-${sufijo}`;
}

function dinero(valor) {
  if (valor == null || valor === '') return null;
  const texto = String(valor).trim();
  if (!/^\d+(\.\d+)?$/.test(texto)) return null;
  const partes = texto.split('.');
  const decimales = (partes[1] || '').slice(0, 2).padEnd(2, '0');
  if ((partes[1] || '').length > 2) return null;
  return `${partes[0]}.${decimales}`;
}

function aCentavos(importe) {
  const normal = dinero(importe);
  if (!normal) return null;
  const partes = normal.split('.');
  return BigInt(partes[0]) * 100n + BigInt(partes[1]);
}

function desdeCentavos(centavos) {
  const entero = centavos / 100n;
  const decimal = (centavos % 100n).toString().padStart(2, '0');
  return `${entero.toString()}.${decimal}`;
}

function exigirToken(token) {
  if (!tokenValido(token)) {
    throw new ErrorApi(400, 'token_invalido', 'El identificador del carrito no es válido.');
  }
}

function cantidadEntera(valor) {
  if (typeof valor === 'boolean' || valor == null) return null;
  if (typeof valor === 'number') {
    if (!Number.isInteger(valor) || valor <= 0 || valor > CANTIDAD_MAX) return null;
    return valor;
  }
  if (typeof valor === 'string' && /^[1-9]\d{0,2}$/.test(valor)) {
    const n = parseInt(valor, 10);
    return n > 0 && n <= CANTIDAD_MAX ? n : null;
  }
  return null;
}

function textoPlano(valor, maximo) {
  if (valor == null) return '';
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim();
  if (limpio.length > maximo || /[\u0000-\u001F]/.test(limpio)) return null;
  return limpio;
}

function correoValido(valor) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor) && valor.length <= 200;
}

function telefonoValido(valor) {
  const digitos = valor.replace(/\D/g, '');
  return /^[0-9+\-().\s]{6,40}$/.test(valor) && digitos.length >= 6 && digitos.length <= 20;
}

function validarDatosPedido(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ErrorApi(400, 'datos_invalidos', 'Los datos del pedido deben enviarse en un objeto JSON.');
  }

  const nombre = textoPlano(body.nombre, 150);
  const telefono = textoPlano(body.telefono, 40);
  const correo = textoPlano(body.correo, 200);
  const observacion = textoPlano(body.observacion, 1000);
  if (nombre == null || telefono == null || correo == null || observacion == null) {
    throw new ErrorApi(400, 'datos_cliente', 'Revisa el nombre, el teléfono, el correo y la observación.');
  }
  if (!nombre || !telefono) {
    throw new ErrorApi(400, 'datos_cliente', 'El nombre y el teléfono son obligatorios.');
  }
  if (!telefonoValido(telefono)) {
    throw new ErrorApi(400, 'datos_cliente', 'El teléfono no tiene un formato válido.');
  }
  if (correo && !correoValido(correo)) {
    throw new ErrorApi(400, 'datos_cliente', 'El correo no tiene un formato válido.');
  }

  const modalidad = body.modalidad;
  if (modalidad === 'entrega') {
    throw new ErrorApi(400, 'entrega_no_habilitada', 'La entrega a domicilio todavía no está habilitada. El pedido puede retirarse en el local.');
  }
  if (modalidad !== 'retiro_local') {
    throw new ErrorApi(400, 'datos_invalidos', 'La modalidad debe ser retiro_local.');
  }

  const metodo = body.metodo_pago;
  if (metodo !== 'pago_al_retirar' && metodo !== 'transferencia') {
    throw new ErrorApi(400, 'datos_invalidos', 'El método de pago debe ser pago_al_retirar o transferencia.');
  }

  return {
    nombre,
    telefono,
    correo: correo || null,
    observacion: observacion || null,
    modalidad,
    metodo,
    direccion: null,
    referencia: null,
    ciudad: null,
    barrio: null,
  };
}

function indexarPreciosConfirmados(lista, idsCarrito) {
  if (!Array.isArray(lista)) {
    throw new ErrorApi(400, 'datos_invalidos', 'precios_confirmados debe ser una lista.');
  }
  const mapa = new Map();
  for (const item of lista) {
    if (!item || typeof item !== 'object') {
      throw new ErrorApi(400, 'datos_invalidos', 'Cada precio confirmado debe indicar el producto y el importe.');
    }
    const id = typeof item.producto_id === 'number' && Number.isInteger(item.producto_id)
      ? item.producto_id
      : (typeof item.producto_id === 'string' && /^[1-9]\d*$/.test(item.producto_id) ? parseInt(item.producto_id, 10) : null);
    const precio = dinero(item.precio_unitario);
    if (!id || !precio) {
      throw new ErrorApi(400, 'datos_invalidos', 'Hay un precio confirmado con producto o importe inválido.');
    }
    if (mapa.has(id)) {
      throw new ErrorApi(400, 'datos_invalidos', 'Hay un producto repetido en la confirmación de precios.');
    }
    mapa.set(id, precio);
  }
  for (const id of mapa.keys()) {
    if (!idsCarrito.has(id)) {
      throw new ErrorApi(400, 'datos_invalidos', 'La confirmación incluye un producto que no está en el carrito.');
    }
  }
  return mapa;
}

const SQL_LINEAS = `
  SELECT ci.producto_id,
         ci.cantidad,
         p.nombre,
         p.imagen_url,
         p.precio::text AS precio,
         p.mostrar_precio,
         btrim(p.moneda) AS moneda,
         CASE WHEN p.precio IS NULL THEN NULL ELSE (p.precio * ci.cantidad)::text END AS subtotal,
         (p.activo AND c.activo AND r.activo AND p.precio IS NOT NULL AND p.mostrar_precio) AS disponible
  FROM carrito_item ci
  JOIN producto p ON p.id = ci.producto_id
  JOIN categoria c ON c.id = p.categoria_id
  JOIN rubro r ON r.id = c.rubro_id
  WHERE ci.carrito_id = $1
  ORDER BY ci.id
`;

function mapearLinea(row) {
  const visible = row.mostrar_precio === true && row.precio != null && dinero(row.precio) != null;
  return {
    producto_id: row.producto_id,
    nombre: row.nombre,
    imagen_url: row.imagen_url || null,
    precio_unitario: visible ? dinero(row.precio) : null,
    cantidad: row.cantidad,
    subtotal: visible ? dinero(row.subtotal) : null,
    moneda: row.moneda || 'PYG',
    disponible: row.disponible === true && visible && (row.moneda || 'PYG') === 'PYG',
  };
}

function armarResumen(carrito, lineas) {
  let centavos = 0n;
  let unidades = 0;
  const monedas = new Set();
  for (const linea of lineas) {
    unidades += linea.cantidad;
    if (linea.subtotal) centavos += aCentavos(linea.subtotal);
    if (linea.moneda) monedas.add(linea.moneda);
  }
  return {
    token: carrito.token_sesion,
    estado: carrito.estado,
    expira_at: carrito.expira_at ? new Date(carrito.expira_at).toISOString() : null,
    moneda: monedas.size === 1 ? [...monedas][0] : 'PYG',
    items: lineas.map((linea) => ({
      producto_id: linea.producto_id,
      nombre: linea.nombre,
      imagen_url: linea.imagen_url,
      precio_unitario: linea.precio_unitario,
      cantidad: linea.cantidad,
      subtotal: linea.subtotal,
      moneda: linea.moneda,
      disponible: linea.disponible,
    })),
    cantidad_items: unidades,
    subtotal: desdeCentavos(centavos),
  };
}

async function leerLineas(client, carritoId) {
  const { rows } = await client.query(SQL_LINEAS, [carritoId]);
  return rows.map(mapearLinea);
}

async function resumenDe(client, carrito) {
  return armarResumen(carrito, await leerLineas(client, carrito.id));
}

async function conTransaccion(trabajo) {
  const client = await pool.connect();
  let cerrada = false;
  const cerrar = async (modo) => {
    if (cerrada) return;
    await client.query(modo === 'commit' ? 'COMMIT' : 'ROLLBACK');
    cerrada = true;
  };
  try {
    await client.query('BEGIN');
    const resultado = await trabajo(client, cerrar);
    if (!cerrada) await client.query('COMMIT');
    return resultado;
  } catch (error) {
    if (!cerrada) {
      try { await client.query('ROLLBACK'); } catch (_) { /* la transacción ya no está abierta */ }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function bloquearCarrito(client, token, exigirAbierto, cerrar) {
  exigirToken(token);
  const encontrado = await client.query(
    'SELECT id, cliente_id, token_sesion, estado, expira_at FROM carrito WHERE token_sesion = $1 FOR UPDATE',
    [token]
  );
  const carrito = encontrado.rows[0];
  if (!carrito) {
    throw new ErrorApi(404, 'carrito_inexistente', 'No encontramos ese carrito.');
  }

  const vencido = carrito.estado === 'abierto'
    && carrito.expira_at
    && new Date(carrito.expira_at).getTime() <= Date.now();
  if (vencido) {
    await client.query(
      "UPDATE carrito SET estado = 'expirado' WHERE id = $1 AND estado = 'abierto'",
      [carrito.id]
    );
    carrito.estado = 'expirado';
    if (exigirAbierto) {
      await cerrar('commit');
      throw new ErrorApi(409, 'carrito_expirado', 'Este carrito expiró y no se puede modificar.');
    }
  }

  if (exigirAbierto && carrito.estado !== 'abierto') {
    if (carrito.estado === 'convertido') {
      throw new ErrorApi(409, 'carrito_convertido', 'Este carrito ya se convirtió en un pedido y no se puede modificar.');
    }
    if (carrito.estado === 'expirado') {
      throw new ErrorApi(409, 'carrito_expirado', 'Este carrito expiró y no se puede modificar.');
    }
    throw new ErrorApi(409, 'carrito_no_disponible', 'Este carrito no admite cambios.');
  }
  return carrito;
}

async function productoVendible(client, productoId) {
  const { rows } = await client.query(`
    SELECT p.id, p.nombre, p.precio::text AS precio, p.mostrar_precio,
           btrim(p.moneda) AS moneda,
           p.activo AS producto_activo, c.activo AS categoria_activa, r.activo AS rubro_activo
    FROM producto p
    JOIN categoria c ON c.id = p.categoria_id
    JOIN rubro r ON r.id = c.rubro_id
    WHERE p.id = $1
  `, [productoId]);
  const producto = rows[0];
  if (!producto) {
    throw new ErrorApi(404, 'producto_inexistente', 'No encontramos ese producto.');
  }
  if (!producto.producto_activo || !producto.categoria_activa || !producto.rubro_activo) {
    throw new ErrorApi(400, 'producto_no_disponible', 'Ese producto no está disponible.');
  }
  if (!producto.mostrar_precio) {
    throw new ErrorApi(400, 'precio_oculto', 'Ese producto no tiene el precio habilitado para la venta.');
  }
  if (producto.precio == null || dinero(producto.precio) == null) {
    throw new ErrorApi(400, 'producto_sin_precio', 'Ese producto no tiene un precio publicado.');
  }
  if (producto.moneda !== 'PYG') {
    throw new ErrorApi(400, 'moneda_no_admitida', 'Por ahora solo se aceptan productos en guaraníes (PYG).');
  }
  return producto;
}

async function crear() {
  const token = tokenNuevo();
  try {
    const fila = await pool.query(`
      INSERT INTO carrito (token_sesion, estado, expira_at)
      VALUES ($1, 'abierto', NOW() + (($2::text || ' days')::interval))
      RETURNING id, token_sesion, estado, expira_at
    `, [token, String(DIAS_VIGENCIA)]);
    const carrito = fila.rows[0];
    return armarResumen(carrito, []);
  } catch (error) {
    if (error.codigo) throw error;
    console.error('[carrito]', error.message);
    throw new ErrorApi(500, 'error_interno', 'No se pudo crear el carrito.');
  }
}

async function obtener(token) {
  return conTransaccion(async (client, cerrar) => {
    const carrito = await bloquearCarrito(client, token, false, cerrar);
    return resumenDe(client, carrito);
  }).catch(envolver('No se pudo consultar el carrito.'));
}

async function agregar(token, body) {
  if (!body || typeof body !== 'object') {
    throw new ErrorApi(400, 'datos_invalidos', 'Indica el producto y la cantidad.');
  }
  const productoId = cantidadId(body.producto_id);
  const cantidad = cantidadEntera(body.cantidad);
  if (!productoId) {
    throw new ErrorApi(400, 'datos_invalidos', 'El producto indicado no es válido.');
  }
  if (!cantidad) {
    throw new ErrorApi(400, 'cantidad_invalida', 'La cantidad debe ser un entero mayor que cero.');
  }

  return conTransaccion(async (client, cerrar) => {
    const carrito = await bloquearCarrito(client, token, true, cerrar);
    const producto = await productoVendible(client, productoId);
    const actual = await client.query(
      'SELECT cantidad FROM carrito_item WHERE carrito_id = $1 AND producto_id = $2',
      [carrito.id, productoId]
    );
    const acumulada = (actual.rows[0] ? actual.rows[0].cantidad : 0) + cantidad;
    if (acumulada > CANTIDAD_MAX) {
      throw new ErrorApi(400, 'cantidad_invalida', `La cantidad de un producto no puede superar ${CANTIDAD_MAX}.`);
    }
    await mismaMoneda(client, carrito.id, producto.moneda);
    await client.query(`
      INSERT INTO carrito_item (carrito_id, producto_id, cantidad)
      VALUES ($1, $2, $3)
      ON CONFLICT (carrito_id, producto_id)
      DO UPDATE SET cantidad = carrito_item.cantidad + EXCLUDED.cantidad
    `, [carrito.id, productoId, cantidad]);
    return resumenDe(client, carrito);
  }).catch(envolver('No se pudo agregar el producto.'));
}

async function cambiarCantidad(token, productoIdRaw, body) {
  const productoId = cantidadId(productoIdRaw);
  const cantidad = body ? cantidadEntera(body.cantidad) : null;
  if (!productoId) throw new ErrorApi(400, 'datos_invalidos', 'El producto indicado no es válido.');
  if (!cantidad) throw new ErrorApi(400, 'cantidad_invalida', 'La cantidad debe ser un entero mayor que cero.');

  return conTransaccion(async (client, cerrar) => {
    const carrito = await bloquearCarrito(client, token, true, cerrar);
    await productoVendible(client, productoId);
    const actualizado = await client.query(
      'UPDATE carrito_item SET cantidad = $3 WHERE carrito_id = $1 AND producto_id = $2 RETURNING id',
      [carrito.id, productoId, cantidad]
    );
    if (!actualizado.rows.length) {
      throw new ErrorApi(404, 'producto_no_esta_en_carrito', 'Ese producto no está en el carrito.');
    }
    return resumenDe(client, carrito);
  }).catch(envolver('No se pudo actualizar la cantidad.'));
}

async function quitar(token, productoIdRaw) {
  const productoId = cantidadId(productoIdRaw);
  if (!productoId) throw new ErrorApi(400, 'datos_invalidos', 'El producto indicado no es válido.');

  return conTransaccion(async (client, cerrar) => {
    const carrito = await bloquearCarrito(client, token, true, cerrar);
    const borrado = await client.query(
      'DELETE FROM carrito_item WHERE carrito_id = $1 AND producto_id = $2 RETURNING id',
      [carrito.id, productoId]
    );
    if (!borrado.rows.length) {
      throw new ErrorApi(404, 'producto_no_esta_en_carrito', 'Ese producto no está en el carrito.');
    }
    return resumenDe(client, carrito);
  }).catch(envolver('No se pudo quitar el producto.'));
}

async function vaciar(token) {
  return conTransaccion(async (client, cerrar) => {
    const carrito = await bloquearCarrito(client, token, true, cerrar);
    await client.query('DELETE FROM carrito_item WHERE carrito_id = $1', [carrito.id]);
    return resumenDe(client, carrito);
  }).catch(envolver('No se pudo vaciar el carrito.'));
}

async function mismaMoneda(client, carritoId, monedaNueva) {
  const { rows } = await client.query(`
    SELECT DISTINCT btrim(p.moneda) AS moneda
    FROM carrito_item ci
    JOIN producto p ON p.id = ci.producto_id
    WHERE ci.carrito_id = $1
  `, [carritoId]);
  const distinta = rows.some((row) => row.moneda && row.moneda !== monedaNueva);
  if (distinta) {
    throw new ErrorApi(400, 'moneda_incompatible', 'No se puede mezclar productos de monedas distintas en el mismo carrito.');
  }
}

function cantidadId(valor) {
  if (typeof valor === 'number' && Number.isInteger(valor) && valor > 0) return valor;
  if (typeof valor === 'string' && /^[1-9]\d*$/.test(valor)) return parseInt(valor, 10);
  return null;
}

function envolver(mensaje) {
  return (error) => {
    if (error && error.codigo) throw error;
    console.error('[carrito]', error && error.message);
    throw new ErrorApi(500, 'error_interno', mensaje);
  };
}

async function asegurarCliente(client, datos) {
  const existente = await client.query(`
    SELECT id
    FROM cliente
    WHERE telefono = $1 AND lower(btrim(nombre)) = lower($2)
    ORDER BY id DESC
    LIMIT 1
    FOR UPDATE
  `, [datos.telefono, datos.nombre]);
  if (existente.rows[0]) {
    const id = existente.rows[0].id;
    if (datos.correo) {
      await client.query('UPDATE cliente SET correo = $2 WHERE id = $1', [id, datos.correo]);
    }
    return id;
  }
  const creado = await client.query(
    'INSERT INTO cliente (nombre, telefono, correo) VALUES ($1, $2, $3) RETURNING id',
    [datos.nombre, datos.telefono, datos.correo]
  );
  return creado.rows[0].id;
}

async function leerPedidoPorCarrito(client, carritoId) {
  const cabecera = await client.query(
    'SELECT id FROM pedido WHERE carrito_id = $1',
    [carritoId]
  );
  if (!cabecera.rows[0]) return null;
  return armarRespuestaPedido(client, cabecera.rows[0].id);
}

async function armarRespuestaPedido(client, pedidoId) {
  const guardado = await client.query(`
    SELECT numero_pedido, estado, btrim(moneda) AS moneda,
           subtotal::text AS subtotal, costo_entrega::text AS costo_entrega,
           total::text AS total, observacion
    FROM pedido WHERE id = $1
  `, [pedidoId]);
  const detalles = await client.query(`
    SELECT producto_id, nombre_producto, precio_unitario::text AS precio_unitario,
           cantidad, subtotal_linea::text AS subtotal
    FROM pedido_detalle
    WHERE pedido_id = $1
    ORDER BY id
  `, [pedidoId]);
  const entrega = await client.query(
    'SELECT modalidad, costo::text AS costo FROM pedido_entrega WHERE pedido_id = $1',
    [pedidoId]
  );
  const pago = await client.query(
    'SELECT metodo, estado, importe::text AS importe FROM pago WHERE pedido_id = $1 ORDER BY id',
    [pedidoId]
  );
  const fila = guardado.rows[0];
  return {
    numero_pedido: fila.numero_pedido,
    estado: fila.estado,
    moneda: fila.moneda,
    subtotal: dinero(fila.subtotal),
    costo_entrega: dinero(fila.costo_entrega),
    total: dinero(fila.total),
    modalidad: entrega.rows[0] ? entrega.rows[0].modalidad : null,
    metodo_pago: pago.rows[0] ? pago.rows[0].metodo : null,
    estado_pago: pago.rows[0] ? pago.rows[0].estado : null,
    importe_pago: pago.rows[0] ? dinero(pago.rows[0].importe) : null,
    observacion: fila.observacion,
    items: detalles.rows.map((linea) => ({
      producto_id: linea.producto_id,
      nombre: linea.nombre_producto,
      precio_unitario: dinero(linea.precio_unitario),
      cantidad: linea.cantidad,
      subtotal: dinero(linea.subtotal),
    })),
  };
}

async function limpiarExpirados(ejecutor) {
  const resultado = await ejecutor.query(`
    DELETE FROM carrito k
    WHERE k.cliente_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM pedido p WHERE p.carrito_id = k.id)
      AND (
        k.estado = 'expirado'
        OR (k.estado = 'abierto' AND k.expira_at IS NOT NULL AND k.expira_at < NOW())
      )
  `);
  return resultado.rowCount;
}

async function crearPedido(token, body) {
  try {
    return await conTransaccion(async (client, cerrar) => {
      const carrito = await bloquearCarrito(client, token, false, cerrar);
      if (carrito.estado === 'convertido') {
        const existente = await leerPedidoPorCarrito(client, carrito.id);
        if (!existente) {
          throw new ErrorApi(409, 'pedido_no_asociado', 'Este carrito ya fue convertido, pero no tiene un pedido asociado. No se creó otro pedido.');
        }
        return existente;
      }
      if (carrito.estado === 'expirado') {
        await cerrar('commit');
        throw new ErrorApi(409, 'carrito_expirado', 'Este carrito expiró y no se puede modificar.');
      }
      if (carrito.estado !== 'abierto') {
        throw new ErrorApi(409, 'carrito_no_disponible', 'Este carrito no admite cambios.');
      }

      const datos = validarDatosPedido(body);
      const { rows } = await client.query(`
        SELECT ci.producto_id, ci.cantidad, p.nombre, p.imagen_url,
               p.precio::text AS precio, p.mostrar_precio, btrim(p.moneda) AS moneda,
               (p.precio * ci.cantidad)::text AS subtotal,
               (p.activo AND c.activo AND r.activo AND p.precio IS NOT NULL AND p.mostrar_precio) AS disponible
        FROM carrito_item ci
        JOIN producto p ON p.id = ci.producto_id
        JOIN categoria c ON c.id = p.categoria_id
        JOIN rubro r ON r.id = c.rubro_id
        WHERE ci.carrito_id = $1
        ORDER BY p.id
        FOR UPDATE OF p
      `, [carrito.id]);
      const lineas = rows.map(mapearLinea);
      if (!lineas.length) {
        throw new ErrorApi(400, 'carrito_vacio', 'El carrito no tiene productos.');
      }

      const agotados = lineas.filter((linea) => !linea.disponible);
      if (agotados.length) {
        throw new ErrorApi(409, 'producto_no_disponible', 'Hay productos inactivos, sin precio o con el precio oculto.', {
          productos: agotados.map((linea) => ({ producto_id: linea.producto_id, nombre: linea.nombre })),
        });
      }

      const monedas = new Set(lineas.map((linea) => linea.moneda));
      if (monedas.size !== 1 || ![...monedas][0] || [...monedas][0] !== 'PYG') {
        throw new ErrorApi(400, 'moneda_no_admitida', 'Por ahora solo se aceptan pedidos en guaraníes (PYG).');
      }
      const resumen = armarResumen(carrito, lineas);
      resumen.costo_entrega = COSTO_RETIRO;
      resumen.total = desdeCentavos(aCentavos(resumen.subtotal) + aCentavos(COSTO_RETIRO));

      if (!Object.prototype.hasOwnProperty.call(body, 'precios_confirmados')) {
        throw new ErrorApi(409, 'confirmacion_precios_requerida', 'Confirma los precios vigentes antes de crear el pedido.', {
          resumen,
        });
      }
      const confirmados = indexarPreciosConfirmados(
        body.precios_confirmados,
        new Set(lineas.map((linea) => linea.producto_id))
      );
      const afectados = lineas.filter((linea) => confirmados.get(linea.producto_id) !== linea.precio_unitario)
        .map((linea) => ({
          producto_id: linea.producto_id,
          nombre: linea.nombre,
          precio_confirmado: confirmados.has(linea.producto_id) ? confirmados.get(linea.producto_id) : null,
          precio_vigente: linea.precio_unitario,
          cantidad: linea.cantidad,
          subtotal: linea.subtotal,
        }));
      if (afectados.length) {
        throw new ErrorApi(409, 'precio_cambiado', 'Algunos precios cambiaron. Confirma el pedido con los importes actualizados.', {
          productos_afectados: afectados,
          resumen,
        });
      }

      const clienteId = await asegurarCliente(client, datos);
      const moneda = [...monedas][0];
      let pedidoId = null;
      let numero = null;
      for (let intento = 0; intento < 5; intento += 1) {
        numero = generarNumeroPedido(new Date());
        try {
          await client.query('SAVEPOINT numero_pedido');
          const insertado = await client.query(`
            INSERT INTO pedido
              (numero_pedido, cliente_id, estado, moneda, subtotal, costo_entrega, total, observacion, carrito_id)
            VALUES (
              $1, $2, 'pendiente_confirmacion', $3,
              $4::numeric, $5::numeric, $4::numeric + $5::numeric, $6, $7
            )
            RETURNING id, total::text AS total
          `, [numero, clienteId, moneda, resumen.subtotal, resumen.costo_entrega, datos.observacion, carrito.id]);
          pedidoId = insertado.rows[0].id;
          resumen.total = dinero(insertado.rows[0].total);
          await client.query('RELEASE SAVEPOINT numero_pedido');
          break;
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT numero_pedido');
          if (error.code === '23505' && error.constraint === 'pedido_carrito_id_uniq') {
            const existente = await leerPedidoPorCarrito(client, carrito.id);
            if (existente) return existente;
          }
          if (error.code !== '23505' || error.constraint !== 'pedido_numero_uniq') throw error;
        }
      }
      if (!pedidoId) {
        throw new ErrorApi(500, 'pedido_no_guardado', 'No se pudo asignar un número de pedido. Intenta de nuevo.');
      }

      await client.query(`
        INSERT INTO pedido_detalle
          (pedido_id, producto_id, nombre_producto, precio_unitario, cantidad, subtotal_linea)
        SELECT $1, p.id, p.nombre, p.precio, ci.cantidad, p.precio * ci.cantidad
        FROM carrito_item ci
        JOIN producto p ON p.id = ci.producto_id
        WHERE ci.carrito_id = $2
      `, [pedidoId, carrito.id]);

      await client.query(`
        INSERT INTO pedido_entrega
          (pedido_id, modalidad, direccion, referencia, ciudad, barrio, costo, estado)
        VALUES ($1, $2, $3, $4, $5, $6, $7::numeric, 'pendiente')
      `, [pedidoId, datos.modalidad, datos.direccion, datos.referencia, datos.ciudad, datos.barrio, resumen.costo_entrega]);

      const estadoPago = datos.metodo === 'transferencia' ? 'pendiente_verificacion' : 'pendiente';
      await client.query(`
        INSERT INTO pago (pedido_id, metodo, estado, importe)
        SELECT $1, $2, $3, total FROM pedido WHERE id = $1
      `, [pedidoId, datos.metodo, estadoPago]);

      await client.query(
        "UPDATE carrito SET estado = 'convertido', cliente_id = $2 WHERE id = $1",
        [carrito.id, clienteId]
      );

      return armarRespuestaPedido(client, pedidoId);
    });
  } catch (error) {
    if (error && error.codigo) throw error;
    console.error('[pedido]', error && error.message);
    throw new ErrorApi(500, 'pedido_no_guardado', 'No se pudo guardar el pedido. Intenta de nuevo.');
  }
}

module.exports = {
  ErrorApi,
  crear,
  obtener,
  agregar,
  cambiarCantidad,
  quitar,
  vaciar,
  crearPedido,
  limpiarExpirados,
};
