/**
 * Cliente de la pasarela de pago (simulada en Mockoon).
 *
 *   POST {PAY_BASE_URL}/payment-links        Authorization: Bearer <token>
 *   cuerpo: { amount: 19900, currency: 'COP', reference: <IdCotizacion> }
 *
 * La pasarela del paquete no trae credenciales propias: usa el mismo token de Marketing Cloud (supuesto
 * preguntado a la empresa). Si llegan credenciales propias, solo cambia el gestor que se pasa en `tokens`.
 *
 * Qué se hace con cada respuesta:
 *   200 con `payment_url` del MISMO origen que PAY_BASE_URL → ENLACE_GENERADO. Si el enlace apunta a otro
 *       sitio (o es de otra cotización), ERROR_PASARELA: nunca se manda a la persona a un sitio que no es la pasarela.
 *   422 → RECHAZADO: la pasarela rechazó la transacción; la persona decide si reintenta.
 *   401 → se renueva el token y se reintenta UNA vez (igual que con la Data Extension).
 *   tiempo agotado, red caída, 429 o 5xx → UN reintento con la MISMA `reference`; si vuelve a fallar,
 *       ERROR_PASARELA. Reintentar es seguro: la `reference` identifica la misma cotización y crear un
 *       enlace no cobra nada (el cobro solo ocurre cuando la persona paga en el checkout).
 *   400 u otro 4xx → ERROR_PASARELA sin reintentar: es un error de nuestra solicitud (alerta en el log).
 *
 * El tiempo máximo de cada llamada es PAY_TIMEOUT_MS (15 s por defecto): la pasarela simulada tarda 8 s a
 * propósito en algunas llamadas, así que un tiempo corto la daría por caída sin estarlo.
 *
 * Nunca lanza. Nunca escribe en el log el token, el cuerpo de la respuesta ni el enlace de pago (es la
 * «llave» para pagar esa cotización): solo idCotizacion, intento, código, motivo y duración.
 */
import { ESTADOS_PAGO } from '../shared/data-extension.js';
import { dormir, postJson } from './http.js';
import { ErrorToken } from './token.js';

/** Espera antes del único reintento por fallo pasajero. */
export const ESPERA_REINTENTO_PAGO_MS = 500;

/** Un enlace de pago razonable no pasa de esto; uno más largo se trata como respuesta inválida. */
const LARGO_MAXIMO_URL = 2048;

/**
 * @typedef {{ estado: 'ENLACE_GENERADO', urlPago: string }
 *   | { estado: 'RECHAZADO' | 'ERROR_PASARELA', motivo: string }} ResultadoPago
 */

/**
 * Devuelve la URL normalizada si es segura para redirigir a la persona; si no, null.
 * Segura = mismo origen (esquema + host + puerto) que la pasarela configurada y sin usuario ni contraseña.
 * Comparar el origen completo, y no solo el nombre del host, evita también que se cambie https por http
 * o que se use otro puerto del mismo equipo.
 * @param {unknown} valor `payment_url` recibido
 * @param {string} urlBase PAY_BASE_URL
 * @returns {string | null}
 */
export function urlPagoPermitida(valor, urlBase) {
  if (typeof valor !== 'string' || valor === '' || valor.length > LARGO_MAXIMO_URL) return null;
  let url;
  try {
    url = new URL(valor);
  } catch {
    return null;
  }
  if (url.origin !== new URL(urlBase).origin) return null; // javascript:, data:… tienen origen "null"
  if (url.username || url.password) return null;
  return url.href;
}

/**
 * @param {object} opciones
 * @param {string} opciones.urlBase PAY_BASE_URL
 * @param {number} opciones.timeoutMs PAY_TIMEOUT_MS
 * @param {number} opciones.monto PAYMENT_AMOUNT (pesos, entero)
 * @param {string} opciones.moneda PAYMENT_CURRENCY
 * @param {{ obtener(): Promise<string>, invalidar(token: string): void }} opciones.tokens
 * @param {import('pino').Logger} opciones.logger
 * @param {number} [opciones.espera] espera antes del reintento (en pruebas, 0)
 * @param {(ms: number) => Promise<void>} [opciones.esperar]
 * @param {typeof postJson} [opciones.post]
 */
export function crearClientePago({
  urlBase,
  timeoutMs,
  monto,
  moneda,
  tokens,
  logger,
  espera = ESPERA_REINTENTO_PAGO_MS,
  esperar = dormir,
  post = postJson,
}) {
  const url = `${urlBase}/payment-links`;

  /**
   * Pide el enlace de pago de una cotización. Nunca lanza.
   * @param {{ idCotizacion: string, origen?: 'peticion' | 'reintento' }} solicitud origen: solo para los logs
   * @returns {Promise<ResultadoPago>}
   */
  async function crearEnlace({ idCotizacion, origen = 'peticion' }) {
    const cuerpo = { amount: monto, currency: moneda, reference: idCotizacion };
    let reintentoUsado = false;
    let tokenRenovado = false;

    /** ¿Queda el reintento por fallo pasajero? Si queda, espera y devuelve true. */
    async function reintentarTrasEspera(motivo, intento) {
      if (reintentoUsado) return false;
      reintentoUsado = true;
      logger.warn(
        { evento: 'pago.reintento', idCotizacion, origen, intento, motivo, esperaMs: espera },
        `La pasarela no respondió bien (${motivo}); se reintenta una vez con la misma reference`,
      );
      await esperar(espera);
      return true;
    }

    function fallo(estado, motivo, intentos, alerta = false) {
      const evento = estado === ESTADOS_PAGO.RECHAZADO ? 'pago.rechazado' : 'pago.error_pasarela';
      const texto =
        estado === ESTADOS_PAGO.RECHAZADO
          ? 'La pasarela rechazó la transacción'
          : `${alerta ? 'ALERTA: ' : ''}La pasarela no generó el enlace de pago`;
      logger[alerta ? 'error' : 'warn']({ evento, ...(alerta ? { alerta } : {}), idCotizacion, origen, intentos, motivo }, texto);
      return { estado, motivo };
    }

    for (let intento = 1; ; intento++) {
      let token;
      try {
        token = await tokens.obtener();
      } catch (error) {
        const motivo = error instanceof ErrorToken ? `TOKEN_${error.motivo}` : 'TOKEN';
        if (error instanceof ErrorToken && error.transitorio && (await reintentarTrasEspera(motivo, intento))) continue;
        return fallo(ESTADOS_PAGO.ERROR_PASARELA, motivo, intento);
      }

      const r = await post(url, cuerpo, { timeoutMs, cabeceras: { Authorization: `Bearer ${token}` } });
      const motivo = r.motivo ?? `HTTP_${r.estado}`;
      const registro = { evento: 'pago.intento', idCotizacion, origen, intento, estado: r.estado, duracionMs: r.duracionMs };

      if (r.estado >= 200 && r.estado < 300) {
        logger.info(registro, 'La pasarela respondió');
        return revisarEnlace(r.json, idCotizacion, origen, intento);
      }
      logger.warn({ ...registro, motivo }, 'La pasarela no generó el enlace en este intento');

      if (r.estado === 401 && !tokenRenovado) {
        tokens.invalidar(token);
        tokenRenovado = true;
        continue;
      }
      if (r.estado === 422) return fallo(ESTADOS_PAGO.RECHAZADO, motivo, intento);

      const pasajero = r.estado === 0 || r.estado === 429 || r.estado >= 500;
      if (pasajero && (await reintentarTrasEspera(motivo, intento))) continue;
      return fallo(ESTADOS_PAGO.ERROR_PASARELA, motivo, intento, !pasajero);
    }
  }

  /** Respuesta 2xx: solo se acepta un enlace de la pasarela y de esta misma cotización. */
  function revisarEnlace(json, idCotizacion, origen, intento) {
    const valor = json?.payment_url;
    const urlPago = urlPagoPermitida(valor, urlBase);
    let motivo = null;
    if (typeof valor !== 'string' || valor === '') motivo = 'RESPUESTA_INVALIDA';
    else if (!urlPago) motivo = 'URL_NO_PERMITIDA';
    else if (json.reference !== undefined && json.reference !== idCotizacion) motivo = 'REFERENCIA_DISTINTA';

    if (motivo) {
      // El host recibido ayuda a investigar y no es un dato personal; el enlace completo no se registra.
      let hostRecibido;
      try {
        hostRecibido = new URL(valor).host.slice(0, 200) || undefined;
      } catch {
        hostRecibido = undefined;
      }
      logger.error(
        { evento: 'pago.respuesta_invalida', alerta: true, idCotizacion, origen, intentos: intento, motivo, ...(hostRecibido ? { hostRecibido } : {}) },
        'ALERTA: la pasarela devolvió un enlace que no se puede usar; no se redirige a la persona',
      );
      return { estado: ESTADOS_PAGO.ERROR_PASARELA, motivo };
    }
    logger.info({ evento: 'pago.enlace_generado', idCotizacion, origen, intentos: intento }, 'Enlace de pago generado');
    return { estado: ESTADOS_PAGO.ENLACE_GENERADO, urlPago };
  }

  return Object.freeze({ crearEnlace });
}
