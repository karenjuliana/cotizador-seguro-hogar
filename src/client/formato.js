/**
 * Formato de pesos colombianos para el campo «Valor aproximado del inmueble».
 *
 * En pantalla se ve «250.000.000» (el símbolo $ va por fuera del campo); al servidor viaja el entero
 * 250000000: lo normaliza `validarCotizacion` de src/shared/validation.js.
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
