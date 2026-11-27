'use strict';
/* Carga .env tolerando "KEY = valor" con espacios y comillas. */
const fs = require('fs');
const path = require('path');

function cargarEnv() {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) return false;
  fs.readFileSync(f, 'utf8').split(/\r?\n/).forEach((l) => {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) return;
    if (process.env[m[1]] !== undefined) return;
    process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  });
  return true;
}

module.exports = { cargarEnv };
