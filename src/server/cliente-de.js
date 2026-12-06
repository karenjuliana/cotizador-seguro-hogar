/**
 * Cliente de la Data Extension `LEADS_HOGAR` de Marketing Cloud.
 *
 * Envía UNA fila completa (armada con `construirFila` de src/shared/data-extension.js) a la ruta
 *   POST {MC_BASE_URL}/hub/v1/dataevents/key:{MC_DE_KEY}/rowset      cuerpo: [{ keys, values }]
 * que hace *upsert* por la llave primaria (TipoDocumento + NumeroDocumento + Marca). Por eso reenviar la
 * misma fila NUNCA duplica el lead: reintentar es seguro.
 *
 * Qué se hace con cada respuesta:
 *   2xx                      → GUARDADO.
 *   401 (p. ej. Token expired) → se descarta el token, se pide otro y se reintenta UNA vez.
 *   503, otro 5xx, 429, tiempo agotado o red caída → reintentos con espera creciente (0,5 s, 1 s, 2 s).
 *   400                      → RECHAZADO, sin reintentar: el dato no se arreglará solo (revisión manual).
 *   lo demás (o se agotaron los reintentos) → NO_DISPONIBLE: el lead queda en la cola de pendientes.
 *
 * Ojo con el mock: cuenta TODAS las llamadas a la ruta, también las fallidas; un reintento consume el número
 * siguiente (la 5.ª da 401 y su reintento, la 6.ª, da 200; la 7.ª da 503 y la 8.ª da 200).
 */
import { dormir, postJson } from './http.js';
import { ErrorToken } from './token.js';

export const RESULTADOS_DE = Object.freeze({
  GUARDADO: 'GUARDADO',
  RECHAZADO: 'RECHAZADO',
  NO_DISPONIBLE: 'NO_DISPONIBLE',
});

/** Esperas antes de cada reintento por fallo pasajero: 3 reintentos después del primer intento. */
export const ESPERAS_REINTENTO_MS = Object.freeze([500, 1000, 2000]);

/**
 * @typedef {{ resultado: 'GUARDADO' } | { resultado: 'RECHAZADO' | 'NO_DISPONIBLE', motivo: string }} ResultadoDE
 */

/**
 * @param {object} opciones
 * @param {string} opciones.urlBase
 * @param {string} opciones.claveDE External Key (MC_DE_KEY)
 * @param {number} opciones.timeoutMs tiempo máximo de cada llamada
 * @param {{ obtener(): Promise<string>, invalidar(token: string): void }} opciones.tokens
 * @param {import('pino').Logger} opciones.logger
 * @param {readonly number[]} [opciones.esperas]
 * @param {(ms: number) => Promise<void>} [opciones.esperar]
 * @param {typeof postJson} [opciones.post]
 */
export function crearClienteDE({
  urlBase,
  claveDE,
  timeoutMs,
  tokens,
  logger,
  esperas = ESPERAS_REINTENTO_MS,
  esperar = dormir,
  post = postJson,
}) {
  const url = `${urlBase}/hub/v1/dataevents/key:${encodeURIComponent(claveDE)}/rowset`;

  /**
   * Guarda (upsert) una fila. Nunca lanza.
   * @param {import('../shared/data-extension.js').FilaDE} fila
   * @param {{ idCotizacion: string, origen?: 'peticion' | 'cola' | 'pago' }} contexto solo para los logs
   * @returns {Promise<ResultadoDE>}
   */
  async function guardar(fila, { idCotizacion, origen = 'peticion' }) {
    let reintentos = 0;
    let tokenRenovado = false;

    /** ¿Queda un reintento por fallo pasajero? Si queda, espera y devuelve true. */
    async function reintentarTrasEspera(motivo, intento) {
      if (reintentos >= esperas.length) return false;
      const espera = esperas[reintentos++];
      logger.warn(
        { evento: 'de.reintento', idCotizacion, origen, intento, motivo, esperaMs: espera },
        `Marketing Cloud no respondió bien (${motivo}); se reintenta en ${espera} ms`,
      );
      await esperar(espera);
      return true;
    }

    for (let intento = 1; ; intento++) {
      let token;
      try {
        token = await tokens.obtener();
      } catch (error) {
        const motivo = error instanceof ErrorToken ? `TOKEN_${error.motivo}` : 'TOKEN';
        if (error instanceof ErrorToken && error.transitorio && (await reintentarTrasEspera(motivo, intento))) continue;
        return noDisponible(motivo, intento);
      }

      const r = await post(url, [fila], { timeoutMs, cabeceras: { Authorization: `Bearer ${token}` } });
      const motivo = r.motivo ?? `HTTP_${r.estado}`;
      const registro = { evento: 'de.intento', idCotizacion, origen, intento, estado: r.estado, duracionMs: r.duracionMs };

      if (r.estado >= 200 && r.estado < 300) {
        logger.info(registro, 'Fila guardada en la Data Extension (upsert)');
        return { resultado: RESULTADOS_DE.GUARDADO };
      }
      logger.warn({ ...registro, motivo }, 'La Data Extension no guardó la fila en este intento');

      if (r.estado === 401 && !tokenRenovado) {
        // Token vencido o revocado: se pide otro y se reintenta una sola vez (sin espera).
        tokens.invalidar(token);
        tokenRenovado = true;
        continue;
      }
      if (r.estado === 400) {
        // Dato rechazado: reintentar no lo arregla. El código de error de SFMC es un número, no un dato personal.
        const codigoSFMC = Number.isInteger(r.json?.errorcode) ? r.json.errorcode : undefined;
        logger.error(
          { evento: 'de.rechazado', idCotizacion, origen, intento, motivo, codigoSFMC },
          'La Data Extension rechazó la fila: no se reintenta',
        );
        return { resultado: RESULTADOS_DE.RECHAZADO, motivo };
      }
      const pasajero = r.estado === 0 || r.estado === 429 || r.estado >= 500;
      if (pasajero && (await reintentarTrasEspera(motivo, intento))) continue;
      return noDisponible(motivo, intento);
    }

    function noDisponible(motivo, intentos) {
      logger.warn(
        { evento: 'de.no_disponible', idCotizacion, origen, intentos, motivo },
        'Marketing Cloud no está disponible: se agotaron los reintentos',
      );
      return { resultado: RESULTADOS_DE.NO_DISPONIBLE, motivo };
    }
  }

  return Object.freeze({ guardar });
}
