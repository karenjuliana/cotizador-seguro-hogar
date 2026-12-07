/**
 * Servicio de cotizaciones: lo que pasa cuando llega `POST /api/cotizaciones` (y su reintento de pago).
 *
 *   1. Idempotency-Key obligatoria (la genera el componente, una por envío).
 *   2. Validación con el MISMO src/shared/validation.js del navegador (esquema estricto).
 *   3. ¿Clave ya vista? → misma respuesta, sin volver a llamar a Marketing Cloud (doble clic, reintento).
 *      Si la clave llega con otros datos → 409 (no se reutiliza una clave para otra cotización).
 *   4. Lead nuevo: el servidor crea `IdCotizacion` (UUID) y `FechaAutorizacion` (su propia hora, no la del
 *      navegador), arma la fila completa y la guarda CIFRADA en el almacén ANTES de llamar a la DE.
 *   5. Entrega a la Data Extension (upsert, con renovación de token y reintentos):
 *        GUARDADO      → 6.
 *        RECHAZADO     → 202 LEAD_EN_REVISION (alerta en el log; datos cifrados para revisión manual)
 *        NO_DISPONIBLE → 202 LEAD_EN_COLA (la cola lo reenviará; la persona no tiene que volver a llenar nada)
 *   6. SOLO si el lead quedó guardado: se pide el enlace de pago (reference = IdCotizacion), se actualiza
 *      `EstadoPago` en la Data Extension reenviando la fila completa, y se responde 201 LEAD_GUARDADO con
 *      `pago: { estado: ENLACE_GENERADO, urlPago } | { estado: RECHAZADO } | { estado: ERROR_PASARELA }`.
 *      Si la actualización de `EstadoPago` no se puede enviar, la persona igual recibe su resultado y la
 *      cola la reenvía después.
 *
 * `POST /api/cotizaciones/:idCotizacion/pago` (pagar): reintenta SOLO el pago de un lead ya guardado, con
 * la misma reference; no vuelve a crear el lead. Si el enlace ya se había generado, lo devuelve sin
 * llamar otra vez a la pasarela. Por cotización hay un solo trabajo de pago a la vez: si llegan dos
 * reintentos juntos (doble clic), el segundo recibe el resultado del primero.
 *
 * Al navegador solo van códigos propios, el idCotizacion y el enlace de pago ya verificado: nunca el error
 * crudo del proveedor. Las respuestas son las del contrato descrito en src/client/servidor.js.
 */
import { randomUUID } from 'node:crypto';

import { conEstadoPago, construirFila, ESTADOS_PAGO } from '../shared/data-extension.js';
import { validarCotizacion } from '../shared/validation.js';
import { ESTADOS_LEAD, TAREAS_COLA } from './almacen.js';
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
  /** El cuerpo no llegó como `Content-Type: application/json` (415). */
  TIPO_NO_SOPORTADO: 'TIPO_NO_SOPORTADO',
  /** Se superó el límite de peticiones por IP (429). */
  DEMASIADAS_SOLICITUDES: 'DEMASIADAS_SOLICITUDES',
  ORIGEN_NO_PERMITIDO: 'ORIGEN_NO_PERMITIDO',
  NO_ENCONTRADO: 'NO_ENCONTRADO',
  /** Reintento de pago de una cotización cuyos datos ya se borraron (más de 24 h): hay que cotizar de nuevo. */
  COTIZACION_VENCIDA: 'COTIZACION_VENCIDA',
  ERROR_INTERNO: 'ERROR_INTERNO',
});

/** La clave la genera el navegador (UUID); se acepta cualquier texto seguro de 16 a 128 caracteres. */
const PATRON_CLAVE_IDEMPOTENCIA = /^[A-Za-z0-9_-]{16,128}$/u;
/** El idCotizacion lo crea el servidor (UUID v4): cualquier otra cosa en la URL ni se busca. */
const PATRON_ID_COTIZACION = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
/** Tipos de trabajo por cotización (ver `trabajos`). */
const TRABAJO_PAGO = 'pago';
const TRABAJO_SINCRONIZACION = 'sincronizacion';

/** Mientras la petición entrega el lead, la cola no lo toca (si el proceso se cae, lo retoma después). */
export const RESERVA_EN_PROCESO_MS = 2 * 60_000;
/** Espera de la cola antes de reenviar un pendiente: 10 s, 20 s, 40 s… hasta 5 min entre rondas. */
export const COLA_ESPERA_INICIAL_MS = 10_000;
export const COLA_ESPERA_MAXIMA_MS = 5 * 60_000;
/** Desde esta ronda de entrega, cada fallo de un pendiente se registra como alerta. */
export const COLA_RONDAS_ALERTA = 10;

/**
 * @typedef {{ http: number, cuerpo: Record<string, unknown>, idCotizacion?: string, repetida?: boolean }} Respuesta
 * @typedef {{ estado: 'ENLACE_GENERADO', urlPago: string } | { estado: 'RECHAZADO' | 'ERROR_PASARELA' }} PagoAlNavegador
 */

/**
 * @param {object} opciones
 * @param {ReturnType<typeof import('./almacen.js').abrirAlmacen>} opciones.almacen
 * @param {ReturnType<typeof import('./cifrado.js').crearCifrador>} opciones.cifrador
 * @param {ReturnType<typeof import('./cliente-de.js').crearClienteDE>} opciones.de
 * @param {ReturnType<typeof import('./cliente-pago.js').crearClientePago>} opciones.pago
 * @param {import('pino').Logger} opciones.logger
 * @param {() => number} [opciones.reloj]
 * @param {() => string} [opciones.nuevoId]
 */
export function crearServicioCotizaciones({ almacen, cifrador, de, pago, logger, reloj = Date.now, nuevoId = randomUUID }) {
  /** Entregas en curso por clave: si la misma clave llega dos veces a la vez, la segunda espera a la primera. */
  /** @type {Map<string, Promise<Respuesta>>} */
  const enCurso = new Map();

  /**
   * Trabajo en curso por cotización: un pago (petición o reintento) o una actualización de `EstadoPago`
   * desde la cola. Uno a la vez por cotización, para que dos actualizaciones de la misma fila no lleguen
   * a la Data Extension en desorden.
   * @type {Map<string, { tipo: string, promesa: Promise<any> }>}
   */
  const trabajos = new Map();

  /** Ejecuta `tarea` como el trabajo en curso de la cotización (la tarea arranca en este mismo instante). */
  async function enExclusiva(idCotizacion, tipo, tarea) {
    const promesa = tarea();
    trabajos.set(idCotizacion, { tipo, promesa });
    try {
      return await promesa;
    } finally {
      if (trabajos.get(idCotizacion)?.promesa === promesa) trabajos.delete(idCotizacion);
    }
  }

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
      // Los datos (cifrados) se conservan hasta terminar el pago: hacen falta para actualizar `EstadoPago`
      // (el upsert exige la fila completa) y para reintentar el pago sin volver a llenar el formulario.
      almacen.marcarGuardado(idCotizacion, { borrarDatos: false });
      logger.info({ evento: 'lead.guardado', idCotizacion }, 'Lead guardado en LEADS_HOGAR');

      // Solo ahora, con el lead a salvo, se pide el enlace de pago.
      const resultadoPago = await enExclusiva(idCotizacion, TRABAJO_PAGO, () => gestionarPago(idCotizacion, fila, 'peticion'));
      const respuesta = { http: 201, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion, pago: resultadoPago } };
      almacen.guardarRespuesta(idCotizacion, respuesta);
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
   * Reintento de SOLO el pago: `POST /api/cotizaciones/:idCotizacion/pago` con cuerpo `{}`.
   * @param {{ idCotizacion: string, cuerpo: unknown }} solicitud
   * @returns {Promise<Respuesta>}
   */
  async function pagar({ idCotizacion, cuerpo }) {
    if (typeof idCotizacion !== 'string' || !PATRON_ID_COTIZACION.test(idCotizacion)) {
      return { http: 404, cuerpo: { codigo: CODIGOS.NO_ENCONTRADO } };
    }
    const cuerpoVacio = cuerpo === undefined || (cuerpo !== null && typeof cuerpo === 'object' && !Array.isArray(cuerpo) && Object.keys(cuerpo).length === 0);
    if (!cuerpoVacio) {
      // Esquema estricto: el pago siempre usa los datos ya guardados; el navegador no puede cambiar nada aquí.
      return {
        http: 400,
        cuerpo: { codigo: CODIGOS.SOLICITUD_INVALIDA, mensaje: 'El reintento de pago no lleva datos: envía un cuerpo vacío {}.' },
      };
    }

    // Si ya hay un trabajo con esta cotización: un pago en curso → se comparte su resultado (doble clic);
    // la cola actualizando EstadoPago → se espera a que termine.
    for (let trabajo = trabajos.get(idCotizacion); trabajo; trabajo = trabajos.get(idCotizacion)) {
      if (trabajo.tipo === TRABAJO_PAGO) {
        logger.info({ evento: 'pago.repetido', idCotizacion }, 'Ya hay un pago en curso: se comparte su resultado');
        return respuestaPago(idCotizacion, await trabajo.promesa);
      }
      await trabajo.promesa.catch(() => {});
    }

    const lead = almacen.buscarPorId(idCotizacion);
    if (!lead) return { http: 404, cuerpo: { codigo: CODIGOS.NO_ENCONTRADO } };
    if (lead.estado === ESTADOS_LEAD.PENDIENTE) {
      return { http: 409, cuerpo: { codigo: CODIGOS.LEAD_EN_COLA, idCotizacion }, idCotizacion };
    }
    if (lead.estado === ESTADOS_LEAD.EN_REVISION) {
      return { http: 409, cuerpo: { codigo: CODIGOS.LEAD_EN_REVISION, idCotizacion }, idCotizacion };
    }
    if (lead.estadoPago === ESTADOS_PAGO.ENLACE_GENERADO && lead.urlPago) {
      logger.info({ evento: 'pago.repetido', idCotizacion }, 'El enlace ya existía: se devuelve sin llamar a la pasarela');
      return respuestaPago(idCotizacion, { estado: ESTADOS_PAGO.ENLACE_GENERADO, urlPago: lead.urlPago });
    }

    let fila;
    try {
      fila = almacen.leerFila(idCotizacion);
    } catch (error) {
      fila = null;
      logger.error({ evento: 'pago.datos_ilegibles', alerta: true, idCotizacion, ...describirError(error) }, 'ALERTA: no se pudieron descifrar los datos del lead');
    }
    if (!fila) {
      logger.info({ evento: 'pago.cotizacion_vencida', idCotizacion }, 'Reintento de pago sin datos guardados: hay que cotizar de nuevo');
      return { http: 410, cuerpo: { codigo: CODIGOS.COTIZACION_VENCIDA, idCotizacion }, idCotizacion };
    }

    const resultado = await enExclusiva(idCotizacion, TRABAJO_PAGO, () => gestionarPago(idCotizacion, fila, 'reintento'));
    return respuestaPago(idCotizacion, resultado);
  }

  /**
   * Pide el enlace a la pasarela y actualiza `EstadoPago` en la Data Extension. Lo que va al navegador
   * no incluye el motivo técnico del fallo.
   * @returns {Promise<PagoAlNavegador>}
   */
  async function gestionarPago(idCotizacion, fila, origen) {
    const r = await pago.crearEnlace({ idCotizacion, origen });
    const filaNueva = conEstadoPago(fila, r.estado, new Date(reloj()));
    const urlPago = r.estado === ESTADOS_PAGO.ENLACE_GENERADO ? r.urlPago : null;
    // Primero se anota (cifrado) y después se envía: si el proceso se cae, la cola enviará el EstadoPago.
    almacen.registrarPago(idCotizacion, { estadoPago: r.estado, urlPago, fila: filaNueva, reservadoHasta: reloj() + RESERVA_EN_PROCESO_MS });
    await sincronizarPago(idCotizacion, filaNueva, { origen: 'pago', ronda: 1 });
    return urlPago ? { estado: r.estado, urlPago } : { estado: r.estado };
  }

  /**
   * Envía a la Data Extension la fila con el nuevo `EstadoPago` (upsert, fila completa).
   * @returns {Promise<string>} resultado de la Data Extension
   */
  async function sincronizarPago(idCotizacion, fila, { origen, ronda }) {
    const estadoPago = fila.values.EstadoPago;
    // Con el enlace generado el pago terminó: los datos personales ya no hacen falta aquí.
    const borrarDatos = estadoPago === ESTADOS_PAGO.ENLACE_GENERADO;
    const r = await de.guardar(fila, { idCotizacion, origen });

    if (r.resultado === RESULTADOS_DE.GUARDADO) {
      almacen.marcarPagoSincronizado(idCotizacion, { borrarDatos });
      logger.info({ evento: 'pago.estado_actualizado', idCotizacion, estadoPago, ronda }, 'EstadoPago actualizado en LEADS_HOGAR');
    } else if (r.resultado === RESULTADOS_DE.RECHAZADO) {
      almacen.marcarPagoSincronizado(idCotizacion, { borrarDatos, motivo: r.motivo });
      logger.error(
        { evento: 'pago.estado_rechazado', alerta: true, idCotizacion, estadoPago, motivo: r.motivo },
        'ALERTA: la Data Extension rechazó la actualización de EstadoPago; requiere revisión manual',
      );
    } else {
      const proximoIntento = reloj() + esperaCola(ronda);
      almacen.marcarPagoPendiente(idCotizacion, { motivo: r.motivo, proximoIntento });
      const alerta = ronda >= COLA_RONDAS_ALERTA;
      logger[alerta ? 'error' : 'warn'](
        { evento: 'pago.estado_en_cola', ...(alerta ? { alerta } : {}), idCotizacion, estadoPago, ronda, motivo: r.motivo, reintentoEnS: Math.round((proximoIntento - reloj()) / 1000) },
        'No se pudo actualizar EstadoPago: la cola lo reenviará',
      );
    }
    return r.resultado;
  }

  /**
   * Reenvía los pendientes cuyo turno llegó (lo llama la cola cada cierto tiempo).
   * Son de dos tipos: leads que aún no están en la Data Extension y actualizaciones de `EstadoPago` que
   * no se pudieron enviar. Si Marketing Cloud sigue sin responder, no insiste con el resto del lote.
   * @param {{ limite?: number }} [opciones]
   * @returns {Promise<{ entregados: number, pagosActualizados: number, enRevision: number, pendientes: number }>}
   */
  async function procesarPendientes({ limite = 20 } = {}) {
    const resumen = { entregados: 0, pagosActualizados: 0, enRevision: 0, pendientes: 0 };
    const lote = almacen.reservarPendientes({ limite, reservaMs: RESERVA_EN_PROCESO_MS });

    for (let i = 0; i < lote.length; i++) {
      const { idCotizacion, intentos, tarea } = lote[i];
      // Ronda de entrega = vez que se intenta entregar este lead (la 1.ª fue la de la petición).
      const ronda = intentos + 1;

      if (tarea === TAREAS_COLA.ACTUALIZAR_PAGO) {
        // Si una petición está pagando esta cotización, ella misma enviará el EstadoPago nuevo.
        if (trabajos.has(idCotizacion)) continue;
        const resultado = await reenviarPago(idCotizacion, ronda);
        if (resultado === RESULTADOS_DE.GUARDADO) resumen.pagosActualizados++;
        else if (resultado === RESULTADOS_DE.RECHAZADO || resultado === null) resumen.enRevision++;
        else {
          const resto = lote.slice(i + 1).map((p) => p.idCotizacion);
          almacen.reprogramar(resto, reloj() + esperaCola(ronda));
          resumen.pendientes += 1 + resto.length;
          break;
        }
        continue;
      }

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

  /**
   * La cola reenvía la fila con el EstadoPago que no se pudo enviar.
   * @returns {Promise<string | null>} resultado de la Data Extension, o null si no hay datos que enviar
   */
  async function reenviarPago(idCotizacion, ronda) {
    let fila;
    try {
      fila = almacen.leerFila(idCotizacion);
    } catch (error) {
      fila = undefined;
      logger.error({ evento: 'cola.datos_ilegibles', alerta: true, idCotizacion, ...describirError(error) }, 'ALERTA: no se pudieron descifrar los datos del lead');
    }
    if (!fila) {
      almacen.marcarPagoSincronizado(idCotizacion, { borrarDatos: false, motivo: fila === null ? 'SIN_DATOS' : 'DATOS_ILEGIBLES' });
      logger.error({ evento: 'pago.estado_rechazado', alerta: true, idCotizacion }, 'ALERTA: no hay datos para actualizar EstadoPago; requiere revisión manual');
      return null;
    }
    return enExclusiva(idCotizacion, TRABAJO_SINCRONIZACION, () => sincronizarPago(idCotizacion, fila, { origen: 'cola', ronda }));
  }

  /** Respuesta del reintento de pago (mismo contrato que la creación). */
  function respuestaPago(idCotizacion, resultadoPago) {
    return { http: 200, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion, pago: resultadoPago }, idCotizacion };
  }

  return Object.freeze({ crear, pagar, procesarPendientes });
}

/** Respuesta para una clave conocida cuya respuesta no alcanzó a guardarse (p. ej. el proceso se cayó). */
function respuestaSegunEstado({ estado, idCotizacion, estadoPago, urlPago }) {
  if (estado === ESTADOS_LEAD.GUARDADO) {
    // Sin resultado de pago conocido se ofrece reintentarlo (ERROR_PASARELA → botón «Reintentar pago»).
    let pago = { estado: ESTADOS_PAGO.ERROR_PASARELA };
    if (estadoPago === ESTADOS_PAGO.ENLACE_GENERADO && urlPago) pago = { estado: estadoPago, urlPago };
    else if (estadoPago === ESTADOS_PAGO.RECHAZADO) pago = { estado: estadoPago };
    return { http: 201, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion, pago } };
  }
  if (estado === ESTADOS_LEAD.EN_REVISION) return { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_REVISION, idCotizacion } };
  return { http: 202, cuerpo: { codigo: CODIGOS.LEAD_EN_COLA, idCotizacion } };
}

/** Espera tras la ronda de entrega número `ronda` fallida: 10 s, 20 s, 40 s… con tope de 5 min. */
export function esperaCola(ronda) {
  return Math.min(COLA_ESPERA_INICIAL_MS * 2 ** Math.max(0, ronda - 1), COLA_ESPERA_MAXIMA_MS);
}
