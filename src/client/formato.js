/**
 * Formato de los campos mientras la persona escribe:
 *
 * - «Valor aproximado del inmueble»: en pantalla se ve «250.000.000» (el símbolo $ va por fuera del campo); al
 *   servidor viaja el entero 250000000: lo normaliza `validarCotizacion` de src/shared/validation.js.
 * - «Número de documento»: solo deja escribir lo que admite el tipo de documento (dígitos o, con pasaporte,
 *   letras y números en mayúsculas). Es una ayuda: la regla que decide es la de validation.js.
 */

const PESOS = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });

/** Máximo de dígitos que se dejan escribir: 3.000.000.000 tiene 10. */
const MAX_DIGITOS = 10;

/** @param {number} valor @returns {string} p. ej. 50000000 → "$50.000.000" */
export function formatearPesos(valor) {
  return `$${PESOS.format(valor)}`;
}

/**
 * Reescribe el campo con puntos de miles mientras la persona escribe, sin mover el cursor de lugar:
 * cuenta cuántos dígitos había antes del cursor y lo deja después de ese mismo dígito.
 * @param {HTMLInputElement} campo
 */
export function formatearCampoPesos(campo) {
  const antes = campo.value;
  const cursor = campo.selectionStart ?? antes.length;
  const digitosAntesDelCursor = antes.slice(0, cursor).replace(/\D/g, '').length;
  const digitos = antes.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, MAX_DIGITOS);
  const nuevo = digitos ? PESOS.format(Number(digitos)) : '';
  if (nuevo === antes) return;
  campo.value = nuevo;

  let posicion = 0;
  for (let vistos = 0; posicion < nuevo.length && vistos < digitosAntesDelCursor; posicion += 1) {
    if (/\d/.test(nuevo[posicion])) vistos += 1;
  }
  if (campo.ownerDocument?.activeElement === campo || campo.getRootNode().activeElement === campo) {
    campo.setSelectionRange(posicion, posicion);
  }
}

/** Máximo de caracteres del número de documento (la longitud de `NumeroDocumento` en la Data Extension). */
const MAX_DOCUMENTO = 12;

/**
 * Deja en el texto solo los caracteres que admite el tipo de documento y lo corta en 12:
 * - sin letras (cédula, cédula de extranjería): «1.010.101.010» → «1010101010»;
 * - con letras (pasaporte): «ab-123 456» → «AB123456» (A–Z sin tildes ni ñ, y dígitos).
 * @param {string} texto
 * @param {boolean} admiteLetras resultado de `documentoAdmiteLetras(tipoDocumento)`
 * @returns {string}
 */
export function filtrarDocumento(texto, admiteLetras) {
  const permitido = admiteLetras ? /[A-Za-z0-9]/ : /[0-9]/;
  const limpio = [...String(texto)].filter((c) => permitido.test(c)).join('');
  return (admiteLetras ? limpio.toUpperCase() : limpio).slice(0, MAX_DOCUMENTO);
}

/**
 * Aplica `filtrarDocumento` al campo mientras la persona escribe o pega, sin mover el cursor de lugar.
 * @param {HTMLInputElement} campo
 * @param {boolean} admiteLetras
 */
export function filtrarCampoDocumento(campo, admiteLetras) {
  const antes = campo.value;
  const nuevo = filtrarDocumento(antes, admiteLetras);
  if (nuevo === antes) return;
  const cursor = campo.selectionStart ?? antes.length;
  const posicion = Math.min(filtrarDocumento(antes.slice(0, cursor), admiteLetras).length, nuevo.length);
  campo.value = nuevo;
  if (campo.ownerDocument?.activeElement === campo || campo.getRootNode().activeElement === campo) {
    campo.setSelectionRange(posicion, posicion);
  }
}
