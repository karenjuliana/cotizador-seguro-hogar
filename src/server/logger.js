/**
 * Registro (logs) del servidor con pino, en JSON (una línea por evento).
 *
 * Regla: los logs NUNCA llevan datos personales (nombres, documento, correo, celular), tokens, credenciales
 * ni el cuerpo de las peticiones o respuestas, ni siquiera enmascarados. Cada evento se identifica por
 * `idCotizacion` y lleva solo: evento, ruta, código de respuesta, intento, motivo y duración.
 *
 * Dos capas:
 *  1. El código solo pasa al logger campos de esa lista corta.
 *  2. Red de seguridad: si por error se pasa un campo con un nombre sensible (en el primer o segundo nivel
 *     del objeto), pino lo ELIMINA de la línea antes de escribirla (`redact` con `remove: true`).
 */
import pino from 'pino';

/** Nombres de campo que nunca pueden llegar a un log. */
export const CAMPOS_PROHIBIDOS = Object.freeze([
  // Cuerpos completos y objetos que los contienen
  'body',
  'cuerpo',
  'datos',
  'fila',
  'filas',
  'keys',
  'values',
  'headers',
  'cabeceras',
  // Credenciales y tokens
  'authorization',
  'Authorization',
  'token',
  'access_token',
  'client_id',
  'client_secret',
  'clientId',
  'clientSecret',
  'llaveCifrado',
  // Datos personales (nombres del contrato y de la Data Extension)
  'nombres',
  'Nombres',
  'apellidos',
  'Apellidos',
  'numeroDocumento',
  'NumeroDocumento',
  'correo',
  'Correo',
  'celular',
  'Celular',
  'SubscriberKey',
]);

const RUTAS_PROHIBIDAS = CAMPOS_PROHIBIDOS.flatMap((campo) => [campo, `*.${campo}`]);

/**
 * @param {object} [opciones]
 * @param {string} [opciones.nivel] 'debug' | 'info' | 'warn' | 'error' (por defecto 'info')
 * @param {{ write(linea: string): void }} [opciones.destino] por defecto la salida estándar (para pruebas: un arreglo)
 * @returns {import('pino').Logger}
 */
export function crearLogger({ nivel = 'info', destino } = {}) {
  /** @type {import('pino').LoggerOptions} */
  const opciones = {
    level: nivel,
    base: { servicio: 'cotizador-hogar' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (etiqueta) => ({ level: etiqueta }) },
    redact: { paths: RUTAS_PROHIBIDAS, remove: true },
  };
  return destino ? pino(opciones, destino) : pino(opciones);
}

/**
 * Descripción segura de un error inesperado para el log: tipo y las primeras líneas de la pila, SIN el
 * mensaje (algunos mensajes citan el dato que falló, p. ej. el error de JSON inválido cita el cuerpo).
 * @param {unknown} error
 */
export function describirError(error) {
  if (!(error instanceof Error)) return { tipo: typeof error };
  const pila = typeof error.stack === 'string' ? error.stack.split('\n').slice(1, 6).map((l) => l.trim()) : [];
  return { tipo: error.name, ...(error.code ? { codigoError: String(error.code) } : {}), pila };
}
