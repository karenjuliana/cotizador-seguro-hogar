/**
 * Llamadas HTTP del servidor hacia las APIs externas (Marketing Cloud y, en la Fase 4, la pasarela).
 *
 * `postJson` nunca lanza: siempre devuelve un resultado que el llamador puede clasificar
 * (éxito, error del proveedor, tiempo agotado o red caída) para decidir si reintentar.
 */

/**
 * @typedef {object} ResultadoHttp
 * @property {number} estado código HTTP; 0 si no hubo respuesta
 * @property {any} json cuerpo de la respuesta como JSON (null si no era JSON)
 * @property {'TIMEOUT' | 'RED' | null} motivo por qué no hubo respuesta
 * @property {number} duracionMs
 */

/**
 * POST con cuerpo JSON y tiempo máximo.
 * - No sigue redirecciones (`redirect: 'error'`): el token nunca viaja a otro destino.
 * - El tiempo máximo cubre también la lectura de la respuesta.
 * @param {string} url
 * @param {unknown} cuerpo
 * @param {{ timeoutMs: number, cabeceras?: Record<string, string> }} opciones
 * @returns {Promise<ResultadoHttp>}
 */
export async function postJson(url, cuerpo, { timeoutMs, cabeceras = {} }) {
  const inicio = performance.now();
  const duracion = () => Math.round(performance.now() - inicio);
  try {
    const respuesta = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...cabeceras },
      body: JSON.stringify(cuerpo),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const texto = await respuesta.text();
    let json = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }
    return { estado: respuesta.status, json, motivo: null, duracionMs: duracion() };
  } catch (error) {
    const motivo = error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TIMEOUT' : 'RED';
    return { estado: 0, json: null, motivo, duracionMs: duracion() };
  }
}

/** Espera `ms` milisegundos (se reemplaza en las pruebas para no esperar de verdad). */
export function dormir(ms) {
  return new Promise((resolver) => setTimeout(resolver, ms));
}
