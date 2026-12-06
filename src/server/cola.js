/**
 * Proceso de la cola de pendientes: cada `intervaloMs` reenvía a Marketing Cloud los leads que no se
 * pudieron entregar y las actualizaciones de `EstadoPago` que no se pudieron enviar (503 persistente, red
 * caída, tiempo agotado), y hace limpieza del almacén.
 *
 * - Arranca con una vuelta inmediata: si el servidor se reinició con pendientes, los retoma.
 * - Nunca hay dos vueltas a la vez.
 * - El temporizador no impide que el proceso termine (`unref`).
 */
import { describirError } from './logger.js';

/** Cada cuánto se revisa la cola. */
export const INTERVALO_COLA_MS = 10_000;
/** Red de seguridad: datos personales de leads ya entregados que, por algún motivo, sigan guardados. */
export const RETENCION_DATOS_ENTREGADOS_MS = 24 * 60 * 60_000;
/** Registros de idempotencia (sin datos personales) de leads entregados. */
export const RETENCION_REGISTROS_MS = 30 * 24 * 60 * 60_000;

/**
 * @param {object} opciones
 * @param {{ procesarPendientes(): Promise<{ entregados: number, pagosActualizados: number, enRevision: number, pendientes: number }> }} opciones.servicio
 * @param {ReturnType<typeof import('./almacen.js').abrirAlmacen>} opciones.almacen
 * @param {import('pino').Logger} opciones.logger
 * @param {number} [opciones.intervaloMs]
 * @param {() => number} [opciones.reloj]
 */
export function iniciarCola({ servicio, almacen, logger, intervaloMs = INTERVALO_COLA_MS, reloj = Date.now }) {
  let enMarcha = false;

  async function vuelta() {
    if (enMarcha) return;
    enMarcha = true;
    try {
      const resultado = await servicio.procesarPendientes();
      if (resultado.entregados || resultado.pagosActualizados || resultado.enRevision || resultado.pendientes) {
        logger.info({ evento: 'cola.vuelta', ...resultado, ...almacen.resumen() }, 'Vuelta de la cola de pendientes');
      }
      const ahora = reloj();
      const purgados = almacen.purgar({
        datosAntesDe: ahora - RETENCION_DATOS_ENTREGADOS_MS,
        registrosAntesDe: ahora - RETENCION_REGISTROS_MS,
      });
      if (purgados.datos || purgados.registros) logger.info({ evento: 'almacen.purga', ...purgados }, 'Limpieza del almacén local');
    } catch (error) {
      logger.error({ evento: 'cola.error', ...describirError(error) }, 'Falló una vuelta de la cola; se reintenta en la siguiente');
    } finally {
      enMarcha = false;
    }
  }

  const temporizador = setInterval(vuelta, intervaloMs);
  temporizador.unref();
  setImmediate(vuelta);

  return Object.freeze({
    vuelta,
    detener() {
      clearInterval(temporizador);
    },
  });
}
