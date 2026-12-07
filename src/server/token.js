/**
 * Gestor del token OAuth de Marketing Cloud (client_credentials).
 *
 * - Pide el token con `client_id` y `client_secret` (solo existen en el servidor, leídos del `.env`).
 * - Lo guarda en memoria hasta `expires_in − 60 s`: renovación PROACTIVA, antes de que venza.
 * - Si varias peticiones lo necesitan a la vez, se hace UNA sola renovación y todas la esperan.
 * - `invalidar(token)`: renovación REACTIVA. Quien recibe un `401` (p. ej. «Token expired») lo descarta,
 *   y la siguiente llamada pide uno nuevo. Solo se descarta si sigue siendo el token actual, para que
 *   un 401 tardío no tire un token recién renovado.
 * - Nunca escribe el token ni las credenciales en los logs.
 */
import { postJson } from './http.js';

/** Segundos de margen: el token se renueva un minuto antes de vencer. */
export const MARGEN_RENOVACION_S = 60;

export class ErrorToken extends Error {
  /**
   * @param {string} motivo CREDENCIALES | TIMEOUT | RED | HTTP_<código> | RESPUESTA_INVALIDA
   */
  constructor(motivo) {
    super(`No se pudo obtener el token de Marketing Cloud (${motivo})`);
    this.name = 'ErrorToken';
    this.motivo = motivo;
    /** Las credenciales rechazadas no se arreglan reintentando; lo demás puede ser pasajero. */
    this.transitorio = motivo !== 'CREDENCIALES';
  }
}

/**
 * @param {object} opciones
 * @param {string} opciones.urlBase URL base de Marketing Cloud (MC_BASE_URL)
 * @param {string} opciones.clientId
 * @param {string} opciones.clientSecret
 * @param {number} opciones.timeoutMs
 * @param {import('pino').Logger} opciones.logger
 * @param {() => number} [opciones.reloj] milisegundos actuales (se reemplaza en pruebas)
 * @param {typeof postJson} [opciones.post]
 */
export function crearGestorToken({ urlBase, clientId, clientSecret, timeoutMs, logger, reloj = Date.now, post = postJson }) {
  /** @type {{ token: string, venceEn: number } | null} */
  let actual = null;
  /** @type {Promise<string> | null} */
  let renovacionEnCurso = null;

  async function renovar() {
    const r = await post(
      `${urlBase}/v2/token`,
      { grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret },
      { timeoutMs },
    );
    const token = r.json?.access_token;
    if (r.estado !== 200 || typeof token !== 'string' || token === '') {
      let motivo = r.motivo ?? `HTTP_${r.estado}`;
      if (r.estado === 401) motivo = 'CREDENCIALES';
      else if (r.estado === 200) motivo = 'RESPUESTA_INVALIDA';
      logger.error(
        { evento: 'token.error', estado: r.estado, motivo, duracionMs: r.duracionMs },
        'No se pudo obtener el token de Marketing Cloud',
      );
      throw new ErrorToken(motivo);
    }
    const segundos = Number.isFinite(r.json.expires_in) && r.json.expires_in > 0 ? r.json.expires_in : 0;
    const vigenciaS = Math.max(0, segundos - MARGEN_RENOVACION_S);
    actual = { token, venceEn: reloj() + vigenciaS * 1000 };
    logger.info(
      { evento: 'token.renovado', vigenciaS, duracionMs: r.duracionMs },
      `Token de Marketing Cloud obtenido; se reutiliza ${vigenciaS} s`,
    );
    return token;
  }

  return Object.freeze({
    /** Devuelve un token vigente (del caché o recién pedido). @throws {ErrorToken} */
    async obtener() {
      if (actual && reloj() < actual.venceEn) return actual.token;
      renovacionEnCurso ??= renovar().finally(() => {
        renovacionEnCurso = null;
      });
      return renovacionEnCurso;
    },

    /** Descarta el token si sigue siendo el actual (lo llama quien recibió un 401). */
    invalidar(token) {
      if (actual && actual.token === token) {
        actual = null;
        logger.info({ evento: 'token.invalidado' }, 'Marketing Cloud rechazó el token; se pedirá uno nuevo');
      }
    },
  });
}
