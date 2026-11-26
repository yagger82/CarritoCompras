/**
 * Sesiones del panel de administración en PostgreSQL.
 * La cookie lleva el token aleatorio. En la base solo se guarda su hash SHA-256.
 * La contraseña de administrador no se almacena aquí: sigue en ADMIN_PASSWORD.
 */
'use strict';

const crypto = require('crypto');
const { pool } = require('./db');

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function tablaAusente(error) {
  return error && error.code === '42P01';
}

async function purgarVencidas() {
  await pool.query('DELETE FROM admin_sesion WHERE expira_at <= NOW()');
}

async function crearSesion() {
  const token = crypto.randomBytes(32).toString('hex');
  const expira = new Date(Date.now() + SESSION_TTL_MS);
  try {
    await purgarVencidas();
    await pool.query(
      'INSERT INTO admin_sesion (token_hash, expira_at) VALUES ($1, $2)',
      [hashToken(token), expira]
    );
  } catch (error) {
    if (tablaAusente(error)) {
      const fallo = new Error('Falta aplicar las migraciones del panel.');
      fallo.codigo = 'sesiones_no_disponibles';
      throw fallo;
    }
    throw error;
  }
  return token;
}

async function sesionValida(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  try {
    await purgarVencidas();
    const { rows } = await pool.query(
      'SELECT 1 FROM admin_sesion WHERE token_hash = $1 AND expira_at > NOW()',
      [hashToken(token)]
    );
    return rows.length > 0;
  } catch (error) {
    console.error('[sesión]', error.message);
    return false;
  }
}

async function cerrarSesion(token) {
  if (!token) return;
  try {
    await pool.query('DELETE FROM admin_sesion WHERE token_hash = $1', [hashToken(token)]);
  } catch (error) {
    console.error('[sesión]', error.message);
  }
}

module.exports = { crearSesion, sesionValida, cerrarSesion };
