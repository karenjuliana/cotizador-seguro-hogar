import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CAMPOS_DE,
  DATA_EXTENSION,
  ESTADOS_PAGO,
  LLAVE_PRIMARIA,
  conEstadoPago,
  construirFila,
  construirSubscriberKey,
  formatearFecha,
} from '../../src/shared/data-extension.js';
import { MARCAS } from '../../src/shared/marcas.js';
import { validarCotizacion } from '../../src/shared/validation.js';

const DATOS = validarCotizacion({
  nombres: 'Ana María',
  apellidos: 'Pérez Gómez',
  tipoDocumento: 'CC',
  numeroDocumento: '1010101010',
  correo: 'ana@correo.com',
  celular: '3001234567',
  ciudad: 'Medellín',
  valorInmueble: 3_000_000_000,
  autorizacionDatos: true,
  marca: 'seguros-bolivar',
  utmSource: 'facebook',
}).datos;

const ID = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9a0b3c';
const FECHA = new Date('2026-12-06T15:00:00.000Z');

const fila = (cambios = {}) => construirFila({ datos: DATOS, idCotizacion: ID, fechaAutorizacion: FECHA, ...cambios });
const definicion = (nombre) => CAMPOS_DE.find((c) => c.nombre === nombre);

describe('Data Extension LEADS_HOGAR · definición', () => {
  it('nombre y External Key son LEADS_HOGAR', () => {
    assert.equal(DATA_EXTENSION.nombre, 'LEADS_HOGAR');
    assert.equal(DATA_EXTENSION.externalKey, 'LEADS_HOGAR');
  });

  it('la llave primaria es TipoDocumento + NumeroDocumento + Marca, obligatoria y de texto con longitud', () => {
    assert.deepEqual(LLAVE_PRIMARIA, ['TipoDocumento', 'NumeroDocumento', 'Marca']);
    assert.deepEqual(CAMPOS_DE.filter((c) => c.llavePrimaria).map((c) => c.nombre), [...LLAVE_PRIMARIA]);
    for (const nombre of LLAVE_PRIMARIA) {
      assert.equal(definicion(nombre).obligatorio, true);
      assert.equal(definicion(nombre).tipo, 'Text');
      assert.ok(definicion(nombre).longitud > 0);
    }
  });

  it('usa exactamente los nombres que exige la API (Correo y AutorizacionDatos)', () => {
    assert.equal(definicion('Correo').tipo, 'EmailAddress');
    assert.equal(definicion('AutorizacionDatos').tipo, 'Boolean');
    assert.equal(definicion('AutorizacionDatos').porDefecto, false);
  });

  it('ValorInmueble es Decimal: 3.000.000.000 no cabe en Number de SFMC (máx. 2.147.483.647)', () => {
    assert.equal(definicion('ValorInmueble').tipo, 'Decimal');
    assert.ok(3_000_000_000 > 2_147_483_647);
  });

  it('NumeroDocumento es Text (conserva ceros y admite cambios futuros)', () => {
    assert.equal(definicion('NumeroDocumento').tipo, 'Text');
  });

  it('los nombres de campo son únicos', () => {
    assert.equal(new Set(CAMPOS_DE.map((c) => c.nombre)).size, CAMPOS_DE.length);
  });
});

describe('construirFila', () => {
  it('arma keys con la llave primaria y values con el resto de la fila', () => {
    const f = fila();
    assert.deepEqual(f.keys, { TipoDocumento: 'CC', NumeroDocumento: '1010101010', Marca: 'seguros-bolivar' });
    assert.deepEqual(f.values, {
      SubscriberKey: 'CC1010101010',
      IdCotizacion: ID,
      Nombres: 'Ana María',
      Apellidos: 'Pérez Gómez',
      Correo: 'ana@correo.com',
      Celular: '3001234567',
      Ciudad: 'Medellín',
      ValorInmueble: 3_000_000_000,
      AutorizacionDatos: true,
      FechaAutorizacion: '2026-12-06T09:00:00',
      VersionPoliticaDatos: MARCAS['seguros-bolivar'].politicaDatos.version,
      CanalAutorizacion: 'web-cotizador-hogar',
      EstadoPago: 'PENDIENTE',
      UtmSource: 'facebook',
      UtmMedium: '',
      UtmCampaign: '',
      FechaActualizacion: '2026-12-06T09:00:00',
    });
  });

  it('cumple lo que exige la API simulada: keys no vacío, Correo y AutorizacionDatos presentes', () => {
    const f = fila();
    assert.ok(Object.keys(f.keys).length > 0);
    assert.ok(f.values.Correo);
    assert.equal(f.values.AutorizacionDatos, true);
  });

  it('solo usa campos definidos, no envía FechaCreacion y envía todos los demás', () => {
    const f = fila();
    const enviados = [...Object.keys(f.keys), ...Object.keys(f.values)].sort();
    const esperados = CAMPOS_DE.filter((c) => c.enviado).map((c) => c.nombre).sort();
    assert.deepEqual(enviados, esperados);
    assert.ok(!('FechaCreacion' in f.values));
  });

  it('cada valor respeta el tipo y la longitud de su campo', () => {
    const f = fila();
    for (const [nombre, valor] of Object.entries({ ...f.keys, ...f.values })) {
      const def = definicion(nombre);
      assert.notEqual(valor, undefined, nombre);
      assert.notEqual(valor, null, nombre);
      if (def.longitud) assert.ok(String(valor).length <= def.longitud, `${nombre} supera ${def.longitud}`);
      if (def.tipo === 'Boolean') assert.equal(typeof valor, 'boolean', nombre);
      if (def.tipo === 'Decimal') assert.ok(Number.isInteger(valor), nombre);
      if (def.tipo === 'Date') assert.ok(!Number.isNaN(Date.parse(valor)), nombre);
    }
  });

  it('la misma persona en la misma marca → mismas keys (upsert: actualiza, no duplica)', () => {
    const primera = fila();
    const segunda = construirFila({
      datos: { ...DATOS, correo: 'ana.nueva@correo.com', valorInmueble: 400_000_000 },
      idCotizacion: '9a1b2c3d-4e5f-4a6b-9c8d-7e6f5a4b3c2d',
      fechaAutorizacion: new Date('2026-12-07T10:00:00.000Z'),
    });
    assert.deepEqual(segunda.keys, primera.keys);
    assert.notEqual(segunda.values.IdCotizacion, primera.values.IdCotizacion);
    assert.equal(segunda.values.Correo, 'ana.nueva@correo.com');
    assert.equal(segunda.values.SubscriberKey, primera.values.SubscriberKey);
  });

  it('la misma persona en otra marca → otra fila (cada marca conserva su lead y su autorización)', () => {
    const otra = construirFila({ datos: { ...DATOS, marca: 'jelpit' }, idCotizacion: ID, fechaAutorizacion: FECHA });
    assert.notDeepEqual(otra.keys, fila().keys);
    assert.equal(otra.keys.Marca, 'jelpit');
    assert.equal(otra.values.SubscriberKey, 'CC1010101010');
    assert.equal(otra.values.VersionPoliticaDatos, MARCAS.jelpit.politicaDatos.version);
  });

  it('acepta un estado de pago y una fecha de actualización distintos', () => {
    const f = fila({ estadoPago: ESTADOS_PAGO.ENLACE_GENERADO, fechaActualizacion: '2026-12-06T15:00:09Z' });
    assert.equal(f.values.EstadoPago, 'ENLACE_GENERADO');
    assert.equal(f.values.FechaActualizacion, '2026-12-06T09:00:09');
    assert.equal(f.values.FechaAutorizacion, '2026-12-06T09:00:00');
  });

  it('vuelve a validar: datos inválidos lanzan error que nombra el campo pero no el valor', () => {
    const malo = { ...DATOS, numeroDocumento: '12A' };
    assert.throws(
      () => construirFila({ datos: malo, idCotizacion: ID, fechaAutorizacion: FECHA }),
      (e) => e instanceof TypeError && e.message.includes('numeroDocumento') && !e.message.includes('12A'),
    );
    assert.throws(() => construirFila({ datos: { ...DATOS, autorizacionDatos: false }, idCotizacion: ID, fechaAutorizacion: FECHA }), TypeError);
    assert.throws(() => construirFila({ datos: { ...DATOS, extra: 1 }, idCotizacion: ID, fechaAutorizacion: FECHA }), TypeError);
  });

  it('exige un UUID como IdCotizacion, un estado conocido y fechas válidas', () => {
    assert.throws(() => fila({ idCotizacion: 'LEAD-0001' }), TypeError);
    assert.throws(() => fila({ idCotizacion: undefined }), TypeError);
    assert.throws(() => fila({ estadoPago: 'PAGADO' }), TypeError);
    assert.throws(() => fila({ fechaAutorizacion: 'ayer' }), TypeError);
    assert.throws(() => fila({ fechaAutorizacion: undefined }), TypeError);
  });

  it('guarda el UUID en minúsculas', () => {
    assert.equal(fila({ idCotizacion: ID.toUpperCase() }).values.IdCotizacion, ID);
  });
});

describe('conEstadoPago', () => {
  it('cambia EstadoPago y FechaActualizacion y conserva la fila completa', () => {
    const original = fila();
    const nueva = conEstadoPago(original, ESTADOS_PAGO.RECHAZADO, '2026-12-06T15:01:00Z');
    assert.deepEqual(nueva.keys, original.keys);
    assert.equal(nueva.values.EstadoPago, 'RECHAZADO');
    assert.equal(nueva.values.FechaActualizacion, '2026-12-06T09:01:00');
    assert.equal(nueva.values.Correo, original.values.Correo);
    assert.equal(nueva.values.AutorizacionDatos, true);
    assert.equal(nueva.values.FechaAutorizacion, original.values.FechaAutorizacion);
    assert.equal(original.values.EstadoPago, 'PENDIENTE', 'no modifica la fila original');
  });

  it('rechaza estados desconocidos y filas incompletas', () => {
    assert.throws(() => conEstadoPago(fila(), 'PAGADO', FECHA), TypeError);
    assert.throws(() => conEstadoPago({ keys: { TipoDocumento: 'CC' }, values: { EstadoPago: 'PENDIENTE' } }, 'RECHAZADO', FECHA), TypeError);
    assert.throws(() => conEstadoPago(undefined, 'RECHAZADO', FECHA), TypeError);
  });
});

describe('utilidades', () => {
  it('construirSubscriberKey = tipo + número', () => assert.equal(construirSubscriberKey('PA', '123456'), 'PA123456'));
  it('pasaporte con letras: la fila lleva el número en mayúsculas en la llave y en el SubscriberKey', () => {
    const datosPasaporte = validarCotizacion({ ...DATOS, tipoDocumento: 'PA', numeroDocumento: 'ab123456' }).datos;
    const f = construirFila({ datos: datosPasaporte, idCotizacion: ID, fechaAutorizacion: FECHA });
    assert.deepEqual(f.keys, { TipoDocumento: 'PA', NumeroDocumento: 'AB123456', Marca: 'seguros-bolivar' });
    assert.equal(f.values.SubscriberKey, 'PAAB123456');
  });
  it('construirFila rechaza letras en una cédula aunque lleguen por fuera del formulario', () =>
    assert.throws(() => fila({ datos: { ...DATOS, numeroDocumento: 'AB123456' } }), TypeError));
  it('formatearFecha usa la hora de SFMC (UTC−6, sin zona): 15:00 UTC → 09:00', () =>
    assert.equal(formatearFecha(FECHA), '2026-12-06T09:00:00'));
  it('formatearFecha cambia de día cuando corresponde (03:00 UTC → 21:00 del día anterior)', () =>
    assert.equal(formatearFecha('2026-12-07T03:00:00Z'), '2026-12-06T21:00:00'));
  it('formatearFecha rechaza fechas inválidas', () => assert.throws(() => formatearFecha('no es fecha'), TypeError));
});
