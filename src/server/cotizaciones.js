/**
 * Servicio de cotizaciones: lo que pasa cuando llega `POST /api/cotizaciones`.
 *
 *   1. Idempotency-Key obligatoria (la genera el componente, una por envío).
 *   2. Validación con el MISMO src/shared/validation.js del navegador (esquema estricto).
 *   3. ¿Clave ya vista? → misma respuesta, sin volver a llamar a Marketing Cloud (doble clic, reintento).
 *      Si la clave llega con otros datos → 409 (no se reutiliza una clave para otra cotización).
 *   4. Lead nuevo: el servidor crea `IdCotizacion` (UUID) y `FechaAutorizacion` (su propia hora, no la del
 *      navegador), arma la fila completa y la guarda CIFRADA en el almacén ANTES de llamar a la DE.
 *   5. Entrega a la Data Extension (upsert, con renovación de token y reintentos):
 *        GUARDADO      → 201 LEAD_GUARDADO
 *        RECHAZADO     → 202 LEAD_EN_REVISION (alerta en el log; datos cifrados para revisión manual)
 *        NO_DISPONIBLE → 202 LEAD_EN_COLA (la cola lo reenviará; la persona no tiene que volver a llenar nada)
 *
 * Al navegador solo van códigos propios y el idCotizacion: nunca el error crudo del proveedor.
 * Las respuestas son las del contrato descrito en src/client/servidor.js.
 */
import { randomUUID } from 'node:crypto';

import { construirFila } from '../shared/data-extension.js';
import { validarCotizacion } from '../shared/validation.js';
import { ESTADOS_LEAD } from './almacen.js';
import { RESULTADOS_DE } from './cliente-de.js';
import { describirError } from './logger.js';

/** Códigos de respuesta propios del servidor (el componente decide por ellos, no por el código HTTP). */
export const CODIGOS = Object.freeze({
  LEAD_GUARDADO: 'LEAD_GUARDADO',
  LEAD_EN_COLA: 'LEAD_EN_COLA',
  LEAD_EN_REVISION: 'LEAD_EN_REVISION',
  ERROR_VALIDACION: 'ERROR_VALIDACION',
  SOLICITUD_INVALIDA: 'SOLICITUD_INVALIDA',
  CONFLICTO_IDEMPOTENCIA: 'CONFLICTO_IDEMPOTENCIA',
  SOLICITUD_MUY_GRANDE: 'SOLICITUD_MUY_GRANDE',
  ORIGEN_NO_PERMITIDO: 'ORIGEN_NO_PERMITIDO',
  NO_ENCONTRADO: 'NO_ENCONTRADO',
  ERROR_INTERNO: 'ERROR_INTERNO',
});

/** La clave la genera el navegador (UUID); se acepta cualquier texto seguro de 16 a 128 caracteres. */
const PATRON_CLAVE_IDEMPOTENCIA = /^[A-Za-z0-9_-]{16,128}$/u;

/** Mientras la petición entrega el lead, la cola no lo toca (si el proceso se cae, lo retoma después). */
export const RESERVA_EN_PROCESO_MS = 2 * 60_000;
/** Espera de la cola antes de reenviar un pendiente: 10 s, 20 s, 40 s… hasta 5 min entre rondas. */
export const COLA_ESPERA_INICIAL_MS = 10_000;
export const COLA_ESPERA_MAXIMA_MS = 5 * 60_000;
/** Desde esta ronda de entrega, cada fallo de un pendiente se registra como alerta. */
export const COLA_RONDAS_ALERTA = 10;

/**
 * @typedef {{ http: number, cuerpo: Record<string, unknown>, idCotizacion?: string, repetida?: boolean }} Respuesta
 */

/**
 * @param {object} opciones
 * @param {ReturnType<typeof import('./almacen.js').abrirAlmacen>} opciones.almacen
 * @param {ReturnType<typeof import('./cifrado.js').crearCifrador>} opciones.cifrador
 * @param {ReturnType<typeof import('./cliente-de.js').crearClienteDE>} opciones.de
 * @param {import('pino').Logger} opciones.logger
 * @param {() => number} [opciones.reloj]
 * @param {() => string} [opciones.nuevoId]
 */
export function crearServicioCotizaciones({ almacen, cifrador, de, logger, reloj = Date.now, nuevoId = randomUUID }) {
  /** Entregas en curso por clave: si la misma clave llega dos veces a la vez, la segunda espera a la primera. */
  /** @type {Map<string, Promise<Respuesta>>} */
  const enCurso = new Map();

  /**
   * @param {{ cuerpo: unknown, claveIdempotencia: string | undefined }} solicitud
   * @returns {Promise<Respuesta>}
   */
  async function crear({ cuerpo, claveIdempotencia }) {
    if (typeof claveIdempotencia !== 'string' || !PATRON_CLAVE_IDEMPOTENCIA.test(claveIdempotencia)) {
      logger.info({ evento: 'cotizacion.sin_clave' }, 'Solicitud sin Idempotency-Key válida');
      return {
        http: 400,
        cuerpo: { codigo: CODIGOS.SOLICITUD_INVALIDA, mensaje: 'Falta la cabecera Idempotency-Key o no es válida.' },
      };
    }

    const { valido, errores, datos, descartados } = validarCotizacion(cuerpo);
    if (!valido) {
      // Solo los NOMBRES de los campos con error; nunca sus valores.
      logger.info({ evento: 'cotizacion.invalida', campos: Object.keys(errores) }, 'Solicitud rechazada por validación');
      return { http: 400, cuerpo: { codigo: CODIGOS.ERROR_VALIDACION, errores } };
    }

    const huella = cifrador.huella(datos);
    const previo = almacen.buscarPorClave(claveIdempotencia);
    if (previo) return repetida(previo, huella, claveIdempotencia);

    const idCotizacion = nuevoId();
    const recibida = reloj();
    const fila = construirFila({ datos, idCotizacion, fechaAutorizacion: new Date(recibida) });
    // Primero se guarda (cifrado) y después se envía: si algo se cae a mitad de camino, el lead no se pierde.
    almacen.registrar({ idCotizacion, clave: claveIdempotencia, huella, fila, reservadoHasta: recibida + RESERVA_EN_PROCESO_MS });
    logger.info(
      { evento: 'cotizacion.recibida', idCotizacion, marca: datos.marca, ...(descartados.length ? { utmDescartados: descartados } : {}) },
      'Cotización recibida y guardada localmente (cifrada)',
    );

    const entrega = entregar(idCotizacion, fila);
    enCurso.set(claveIdempotencia, entrega);
    try {
      return await entrega;
    } finally {
      enCurso.delete(claveIdempotencia);
    }
  }

  /** La clave ya se había usado: misma respuesta, sin volver a llamar a la API. */
  async function repetida(previo, huella, clave) {
    const { idCotizacion } = previo;
    if (previo.huella !== huella) {
      logger.warn({ evento: 'cotizacion.conflicto_clave', idCotizacion }, 'Idempotency-Key reutilizada con otros datos');
      return {
        http: 409,
        cuerpo: {
          codigo: CODIGOS.CONFLICTO_IDEMPOTENCIA,
          mensaje: 'Esta Idempotency-Key ya se usó con otros datos. Genera una nueva para otra cotización.',
        },
      };
    }
    logger.info({ evento: 'cotizacion.repetida', idCotizacion }, 'Envío repetido: se devuelve la misma respuesta');
    const enProceso = enCurso.get(clave);
    const respuesta = enProceso ? await enProceso : (previo.respuesta ?? respuestaSegunEstado(previo));
    return { ...respuesta, idCotizacion, repetida: true };
  }

  /** @returns {Promise<Respuesta>} */
  async function entregar(idCotizacion, fila) {
    const r = await de.guardar(fila, { idCotizacion, origen: 'peticion' });

    if (r.resultado === RESULTADOS_DE.GUARDADO) {
      const respuesta = { http: 201, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion } };
      // Fase 4: aquí se pedirá el enlace de pago (solo si el lead quedó guardado).
      almacen.marcarGuardado(idCotizacion, { respuesta });
      logger.info({ evento: 'lead.guardado', idCotizacion }, 'Lead guardado en LEADS_HOGAR');
      return { ...respuesta, idCotizacion };
    }

    if (r.resultado === RESULTADOS_DE.RECHAZADO) {
      const respuesta = { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_REVISION, idCotizacion } };
      almacen.marcarEnRevision(idCotizacion, { respuesta, motivo: r.motivo });
      logger.error(
        { evento: 'lead.en_revision', alerta: true, idCotizacion, motivo: r.motivo },
        'ALERTA: la Data Extension rechazó el lead; queda en revisión manual',
      );
      return { ...respuesta, idCotizacion };
    }

    const respuesta = { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_COLA, idCotizacion } };
    const proximoIntento = reloj() + esperaCola(1);
    almacen.marcarPendiente(idCotizacion, { respuesta, motivo: r.motivo, proximoIntento });
    logger.warn(
      { evento: 'lead.en_cola', idCotizacion, motivo: r.motivo, reintentoEnS: Math.round((proximoIntento - reloj()) / 1000) },
      'Lead en la cola de pendientes: se reenviará automáticamente',
    );
    return { ...respuesta, idCotizacion };
  }

  /**
   * Reenvía los pendientes cuyo turno llegó (lo llama la cola cada cierto tiempo).
   * Si Marketing Cloud sigue sin responder, no insiste con el resto del lote en esta vuelta.
   * @param {{ limite?: number }} [opciones]
   * @returns {Promise<{ entregados: number, enRevision: number, pendientes: number }>}
   */
  async function procesarPendientes({ limite = 20 } = {}) {
    const resumen = { entregados: 0, enRevision: 0, pendientes: 0 };
    const lote = almacen.reservarPendientes({ limite, reservaMs: RESERVA_EN_PROCESO_MS });

    for (let i = 0; i < lote.length; i++) {
      const { idCotizacion, intentos } = lote[i];
      // Ronda de entrega = vez que se intenta entregar este lead (la 1.ª fue la de la petición).
      const ronda = intentos + 1;

      let fila;
      try {
        fila = almacen.leerFila(idCotizacion);
      } catch (error) {
        fila = undefined;
        logger.error({ evento: 'cola.datos_ilegibles', alerta: true, idCotizacion, ...describirError(error) }, 'ALERTA: no se pudieron descifrar los datos del lead');
      }
      if (!fila) {
        almacen.marcarEnRevision(idCotizacion, { motivo: fila === null ? 'SIN_DATOS' : 'DATOS_ILEGIBLES' });
        resumen.enRevision++;
        continue;
      }

      const r = await de.guardar(fila, { idCotizacion, origen: 'cola' });
      if (r.resultado === RESULTADOS_DE.GUARDADO) {
        almacen.marcarGuardado(idCotizacion);
        logger.info({ evento: 'cola.entregado', idCotizacion, ronda }, 'Lead pendiente entregado a LEADS_HOGAR');
        resumen.entregados++;
      } else if (r.resultado === RESULTADOS_DE.RECHAZADO) {
        almacen.marcarEnRevision(idCotizacion, { motivo: r.motivo });
        logger.error(
          { evento: 'lead.en_revision', alerta: true, idCotizacion, motivo: r.motivo },
          'ALERTA: la Data Extension rechazó el lead; queda en revisión manual',
        );
        resumen.enRevision++;
      } else {
        const proximoIntento = reloj() + esperaCola(ronda);
        almacen.marcarPendiente(idCotizacion, { motivo: r.motivo, proximoIntento });
        const alerta = ronda >= COLA_RONDAS_ALERTA;
        logger[alerta ? 'error' : 'warn'](
          { evento: 'cola.reintento_programado', ...(alerta ? { alerta } : {}), idCotizacion, ronda, motivo: r.motivo, reintentoEnS: Math.round((proximoIntento - reloj()) / 1000) },
          'Marketing Cloud sigue sin responder: el lead sigue en la cola',
        );
        // Si la DE no responde, los demás del lote tampoco entrarían: se devuelven a la cola sin gastar una ronda.
        const resto = lote.slice(i + 1).map((p) => p.idCotizacion);
        almacen.reprogramar(resto, proximoIntento);
        resumen.pendientes += 1 + resto.length;
        break;
      }
    }
    return resumen;
  }

  return Object.freeze({ crear, procesarPendientes });
}

/** Respuesta para una clave conocida cuya respuesta no alcanzó a guardarse (p. ej. el proceso se cayó). */
function respuestaSegunEstado({ estado, idCotizacion }) {
  if (estado === ESTADOS_LEAD.GUARDADO) return { http: 201, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion } };
  if (estado === ESTADOS_LEAD.EN_REVISION) return { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_REVISION, idCotizacion } };
  return { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_COLA, idCotizacion } };
}

/** Espera tras la ronda de entrega número `ronda` fallida: 10 s, 20 s, 40 s… con tope de 5 min. */
export function esperaCola(ronda) {
  return Math.min(COLA_ESPERA_INICIAL_MS * 2 ** Math.max(0, ronda - 1), COLA_ESPERA_MAXIMA_MS);
}
