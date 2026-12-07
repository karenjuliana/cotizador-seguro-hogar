/**
 * Contrato con la Data Extension `LEADS_HOGAR` de Salesforce Marketing Cloud.
 *
 * Define los campos (los mismos de `docs/data-extension.md`) y arma la fila `{ keys, values }` que
 * espera la ruta REST `POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset`, que hace *upsert*: si ya existe
 * una fila con la misma llave primaria la actualiza; si no, la inserta. Por eso reenviar la misma fila
 * (reintentos, doble clic) nunca duplica el lead.
 *
 * Reglas que vienen de la API simulada de la prueba:
 * - `keys` no puede ir vacío y `values` debe traer siempre `Correo` y `AutorizacionDatos`.
 * - Por eso cada upsert envía la fila completa, también cuando solo cambia `EstadoPago`.
 *
 * Sin dependencias de Node: funciona igual en el navegador y en el servidor.
 */

import { obtenerMarca } from './marcas.js';
import { validarCotizacion } from './validation.js';

export const DATA_EXTENSION = Object.freeze({
  nombre: 'LEADS_HOGAR',
  externalKey: 'LEADS_HOGAR',
});

/** Campos que forman la llave primaria: una fila por persona (tipo + número de documento) y marca. */
export const LLAVE_PRIMARIA = Object.freeze(['TipoDocumento', 'NumeroDocumento', 'Marca']);

/** Estados del pago guardados en `EstadoPago`. */
export const ESTADOS_PAGO = Object.freeze({
  /** Lead guardado; aún no hay enlace de pago. */
  PENDIENTE: 'PENDIENTE',
  /** La pasarela devolvió el enlace y se redirigió a la persona. */
  ENLACE_GENERADO: 'ENLACE_GENERADO',
  /** La pasarela rechazó la transacción (422). */
  RECHAZADO: 'RECHAZADO',
  /** La pasarela no respondió (timeout, error de red o 5xx) tras reintentar. */
  ERROR_PASARELA: 'ERROR_PASARELA',
});

/** Canal por el que se capturó la autorización de datos (valor por defecto del campo). */
export const CANAL_AUTORIZACION = 'web-cotizador-hogar';

/**
 * Definición de cada campo de la Data Extension (fuente de verdad de la tabla del documento).
 * `tipo` usa los nombres de SFMC. `longitud` aplica a Text; `precision`/`escala` a Decimal.
 * `enviado: false` = el servidor no lo envía; lo llena SFMC con su valor por defecto al insertar.
 */
export const CAMPOS_DE = Object.freeze(
  [
    { nombre: 'TipoDocumento', tipo: 'Text', longitud: 2, obligatorio: true, llavePrimaria: true },
    { nombre: 'NumeroDocumento', tipo: 'Text', longitud: 12, obligatorio: true, llavePrimaria: true },
    { nombre: 'Marca', tipo: 'Text', longitud: 30, obligatorio: true, llavePrimaria: true },
    { nombre: 'SubscriberKey', tipo: 'Text', longitud: 50, obligatorio: true },
    { nombre: 'IdCotizacion', tipo: 'Text', longitud: 36, obligatorio: true },
    { nombre: 'Nombres', tipo: 'Text', longitud: 100, obligatorio: true },
    { nombre: 'Apellidos', tipo: 'Text', longitud: 100, obligatorio: true },
    { nombre: 'Correo', tipo: 'EmailAddress', longitud: 254, obligatorio: true },
    { nombre: 'Celular', tipo: 'Phone', longitud: 10, obligatorio: true },
    { nombre: 'Ciudad', tipo: 'Text', longitud: 60, obligatorio: true },
    { nombre: 'ValorInmueble', tipo: 'Decimal', precision: 18, escala: 0, obligatorio: true },
    { nombre: 'AutorizacionDatos', tipo: 'Boolean', obligatorio: true, porDefecto: false },
    { nombre: 'FechaAutorizacion', tipo: 'Date', obligatorio: true },
    { nombre: 'VersionPoliticaDatos', tipo: 'Text', longitud: 20, obligatorio: true },
    { nombre: 'CanalAutorizacion', tipo: 'Text', longitud: 50, obligatorio: true, porDefecto: CANAL_AUTORIZACION },
    { nombre: 'EstadoPago', tipo: 'Text', longitud: 20, obligatorio: false, porDefecto: ESTADOS_PAGO.PENDIENTE },
    { nombre: 'UtmSource', tipo: 'Text', longitud: 100, obligatorio: false },
    { nombre: 'UtmMedium', tipo: 'Text', longitud: 100, obligatorio: false },
    { nombre: 'UtmCampaign', tipo: 'Text', longitud: 100, obligatorio: false },
    { nombre: 'FechaCreacion', tipo: 'Date', obligatorio: true, porDefecto: 'fecha actual', enviado: false },
    { nombre: 'FechaActualizacion', tipo: 'Date', obligatorio: true },
  ].map((campo) => Object.freeze({ llavePrimaria: false, porDefecto: null, enviado: true, ...campo })),
);

const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const VALORES_ESTADO_PAGO = Object.values(ESTADOS_PAGO);

/**
 * Subscriber Key de la persona: tipo + número de documento (p. ej. `CC1010101010`).
 * Es estable (el correo cambia; el documento no) y no depende de la marca.
 * @param {string} tipoDocumento
 * @param {string} numeroDocumento
 */
export function construirSubscriberKey(tipoDocumento, numeroDocumento) {
  return `${tipoDocumento}${numeroDocumento}`;
}

/**
 * SFMC guarda los campos Date sin zona horaria y genera sus fechas (p. ej. el valor por defecto de
 * `FechaCreacion`) en hora central de EE. UU. sin horario de verano: UTC−6 todo el año.
 * Se envían todas las fechas en esa misma hora para que los campos Date de la fila sean comparables.
 */
export const ZONA_HORARIA_SFMC = 'UTC-06:00';
const DESFASE_SFMC_MS = -6 * 60 * 60 * 1000;

/**
 * Fecha para la Data Extension, en hora de SFMC (UTC−6) y sin zona: `AAAA-MM-DDTHH:mm:ss`.
 * Ejemplo: 2026-12-06T15:00:00Z (10:00 en Colombia) → `2026-12-06T09:00:00`.
 * @param {Date | string | number} fecha
 * @returns {string}
 */
export function formatearFecha(fecha) {
  const valor = fecha instanceof Date ? fecha : new Date(fecha);
  if (Number.isNaN(valor.getTime())) throw new TypeError('formatearFecha: fecha inválida');
  return new Date(valor.getTime() + DESFASE_SFMC_MS).toISOString().slice(0, 19);
}

/**
 * @typedef {{ keys: Record<string, string>, values: Record<string, string | number | boolean> }} FilaDE
 */

/**
 * Arma la fila completa para el upsert en `LEADS_HOGAR`.
 *
 * Vuelve a validar `datos` (defensa en profundidad): nunca se arma una fila con datos inválidos.
 * Los errores mencionan el nombre del campo, nunca su valor (pueden terminar en un log).
 *
 * @param {object} entrada
 * @param {import('./validation.js').DatosCotizacion} entrada.datos datos normalizados de `validarCotizacion`
 * @param {string} entrada.idCotizacion UUID generado por el servidor; también es la `reference` del pago
 * @param {Date | string} entrada.fechaAutorizacion momento en que el servidor recibió la autorización
 * @param {Date | string} [entrada.fechaActualizacion] por defecto, la misma `fechaAutorizacion`
 * @param {string} [entrada.estadoPago] uno de `ESTADOS_PAGO`; por defecto `PENDIENTE`
 * @returns {FilaDE}
 */
export function construirFila({ datos, idCotizacion, fechaAutorizacion, fechaActualizacion, estadoPago }) {
  const validacion = validarCotizacion(datos);
  if (!validacion.valido) {
    throw new TypeError(`construirFila: datos inválidos (${Object.keys(validacion.errores).join(', ')})`);
  }
  const d = /** @type {import('./validation.js').DatosCotizacion} */ (validacion.datos);

  if (typeof idCotizacion !== 'string' || !PATRON_UUID.test(idCotizacion.toLowerCase())) {
    throw new TypeError('construirFila: idCotizacion debe ser un UUID');
  }
  const estado = estadoPago ?? ESTADOS_PAGO.PENDIENTE;
  if (!VALORES_ESTADO_PAGO.includes(estado)) throw new TypeError('construirFila: estadoPago desconocido');

  const marca = /** @type {NonNullable<ReturnType<typeof obtenerMarca>>} */ (obtenerMarca(d.marca));
  const fechaAut = formatearFecha(fechaAutorizacion);

  return {
    keys: {
      TipoDocumento: d.tipoDocumento,
      NumeroDocumento: d.numeroDocumento,
      Marca: d.marca,
    },
    values: {
      SubscriberKey: construirSubscriberKey(d.tipoDocumento, d.numeroDocumento),
      IdCotizacion: idCotizacion.toLowerCase(),
      Nombres: d.nombres,
      Apellidos: d.apellidos,
      Correo: d.correo,
      Celular: d.celular,
      Ciudad: d.ciudad,
      ValorInmueble: d.valorInmueble,
      AutorizacionDatos: d.autorizacionDatos,
      FechaAutorizacion: fechaAut,
      VersionPoliticaDatos: marca.politicaDatos.version,
      CanalAutorizacion: CANAL_AUTORIZACION,
      EstadoPago: estado,
      UtmSource: d.utmSource,
      UtmMedium: d.utmMedium,
      UtmCampaign: d.utmCampaign,
      // FechaCreacion no se envía: SFMC la llena al insertar y el upsert no la toca al actualizar.
      FechaActualizacion: fechaActualizacion === undefined ? fechaAut : formatearFecha(fechaActualizacion),
    },
  };
}

/**
 * Devuelve una copia de la fila con otro `EstadoPago` y la fecha de actualización nueva.
 * Conserva la fila completa (el mock rechaza upserts sin `Correo` o `AutorizacionDatos`).
 * @param {FilaDE} fila fila armada con `construirFila`
 * @param {string} estadoPago uno de `ESTADOS_PAGO`
 * @param {Date | string} fechaActualizacion
 * @returns {FilaDE}
 */
export function conEstadoPago(fila, estadoPago, fechaActualizacion) {
  if (!VALORES_ESTADO_PAGO.includes(estadoPago)) throw new TypeError('conEstadoPago: estadoPago desconocido');
  if (!fila?.keys || !fila?.values || !('Correo' in fila.values) || !('AutorizacionDatos' in fila.values)) {
    throw new TypeError('conEstadoPago: la fila debe estar completa');
  }
  return {
    keys: { ...fila.keys },
    values: { ...fila.values, EstadoPago: estadoPago, FechaActualizacion: formatearFecha(fechaActualizacion) },
  };
}
