/**
 * Utilidades compartidas de contacto y WhatsApp.
 *
 * Se cargan antes que la configuración del sitio para que la landing, el
 * carrito y el panel usen exactamente la misma normalización. No dependen
 * del DOM ni de CONFIG: reciben el valor y devuelven un resultado.
 *
 * Reglas:
 *  - Un número vacío, con letras (595XXXXXXXXX) o con los marcadores de
 *    ejemplo de versiones anteriores se considera NO configurado.
 *  - Los teléfonos paraguayos se normalizan a 595 + 9 dígitos. Se aceptan
 *    "+595 991 214 432", "595991214432", "0991214432" y "991214432".
 *  - Los números de otros países deben venir en formato internacional
 *    explícito (+... o 00...), con 8 a 15 dígitos.
 *  - wa.me siempre recibe solo dígitos, nunca "+" ni separadores.
 */
(function (global) {
  'use strict';

  /** Devuelve el dato limpio o '' si es vacío o un marcador de ejemplo. */
  function limpiarDato(valor) {
    if (valor == null) return '';
    var s = String(valor).trim();
    if (!s) return '';
    // Placeholders de versiones anteriores (+595 XXX XXX XXX, 595XXXXXXXXX).
    if (/x{3,}/i.test(s)) return '';
    if (/completar/i.test(s)) return '';
    // Correo de ejemplo del seed histórico. No se publica.
    if (/^consultas@san-antonio\.com\.py$/i.test(s)) return '';
    // Números de ejemplo (+500 0000-0000 / 50000000000).
    var soloDigitos = s.replace(/\D/g, '');
    if (soloDigitos === '50000000000' || (soloDigitos && /^0+$/.test(soloDigitos))) return '';
    return s;
  }

  /** Normaliza a formato internacional sin "+" (el que espera wa.me). */
  function normalizar(valor) {
    var s = limpiarDato(valor);
    if (!s) return null;

    // Solo dígitos y los separadores telefónicos habituales.
    if (/[^\d+().\s-]/.test(s)) return null;

    var compacto = s.replace(/[\s().-]/g, '');
    if (!/^\+?\d+$/.test(compacto)) return null;

    // 1) Prefijo internacional explícito: el código de país se conserva.
    //    Se procesa antes de cualquier conversión local a 595.
    if (compacto.charAt(0) === '+') {
      var conMas = compacto.slice(1);
      if (!/^\d{8,15}$/.test(conMas) || conMas.charAt(0) === '0') return null;
      return conMas;
    }
    if (/^00/.test(compacto)) {
      var conCeroCero = compacto.slice(2);
      if (!/^\d{8,15}$/.test(conCeroCero) || conCeroCero.charAt(0) === '0') return null;
      return conCeroCero;
    }

    // 2) Sin prefijo internacional: solo se admite el formato paraguayo
    //    local (0XXXXXXXXX) o el 595XXXXXXXXX ya escrito.
    var digitos = compacto;
    if (!/^\d{6,15}$/.test(digitos)) return null;

    if (digitos.charAt(0) === '0') {
      if (digitos.length === 9 || digitos.length === 10) digitos = '595' + digitos.slice(1);
      else return null;
    } else if (digitos.length === 9) {
      digitos = '595' + digitos;
    }

    if (/^595[29]\d{7,8}$/.test(digitos)) {
      // 595 + 8/9 dígitos: celular (empieza en 9) o fijo (empieza en 2).
      return digitos;
    }

    return null;
  }

  /** Número listo para mostrar, o '' si no es válido. */
  function visible(valor) {
    var n = normalizar(valor);
    if (!n) return '';
    if (/^595[29]\d{7,8}$/.test(n)) {
      if (n.length === 12) return '+595 ' + n.slice(3, 6) + ' ' + n.slice(6, 9) + ' ' + n.slice(9);
      return '+595 ' + n.slice(3, 5) + ' ' + n.slice(5, 8) + ' ' + n.slice(8);
    }
    return '+' + n;
  }

  /** Construye el enlace wa.me. Devuelve null si el número no es válido. */
  function enlace(valor, mensaje) {
    var n = normalizar(valor);
    if (!n) return null;
    var url = 'https://wa.me/' + n;
    if (mensaje != null && String(mensaje).trim() !== '') {
      url += '?text=' + encodeURIComponent(String(mensaje));
    }
    return url;
  }

  /** Correo publicable: limpio y con formato mínimo válido. */
  function email(valor) {
    var s = limpiarDato(valor);
    if (!s || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return '';
    return s;
  }

  global.TelefonoWA = {
    limpiarDato: limpiarDato,
    normalizar: normalizar,
    visible: visible,
    enlace: enlace,
    email: email
  };
})(window);
