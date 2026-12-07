/**
 * Pruebas de punta a punta de POST /api/cotizaciones y POST /api/cotizaciones/:id/pago (app Express +
 * servicio + almacén SQLite en memoria + Marketing Cloud y pasarela simulados). Cubren: lead guardado,
 * validación en el servidor, idempotencia (doble envío, envíos simultáneos, clave reutilizada con otros
 * datos), cola de pendientes, revisión manual, enlace de pago (éxito, 422, caída, tiempo agotado, enlace
 * ajeno), reintento de solo el pago, actualización de EstadoPago, CORS, límites del cuerpo, archivos que
 * se sirven y logs sin datos personales.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { crearApp } from '../../src/server/app.js';
import { abrirAlmacen } from '../../src/server/almacen.js';
import { crearCifrador } from '../../src/server/cifrado.js';
import { crearClienteDE } from '../../src/server/cliente-de.js';
import { crearClientePago } from '../../src/server/cliente-pago.js';
import { CODIGOS, crearServicioCotizaciones } from '../../src/server/cotizaciones.js';
import { crearLogger } from '../../src/server/logger.js';
import { crearGestorToken } from '../../src/server/token.js';
import { CREDENCIALES_PRUEBA, capturaDeLogs, iniciarMCSimulado, reglasDelMock, reglasPagoDelMock } from './apoyo/mc-simulado.js';

const ORIGEN_WORDPRESS = 'http://127.0.0.1:9400';
const PATRON_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Datos de prueba: los mismos que se buscan después en los logs. */
const FORMULARIO = Object.freeze({
  nombres: 'Ana María',
  apellidos: 'Pérez Gómez',
  tipoDocumento: 'CC',
  numeroDocumento: '1010101010',
  correo: 'ana.perez@correo.com',
  celular: '3001234567',
  ciudad: 'Medellín',
  valorInmueble: 3_000_000_000,
  autorizacionDatos: true,
  marca: 'jelpit',
  utmSource: 'facebook',
  utmMedium: 'cpc',
  utmCampaign: 'hogar-diciembre',
});
const DATOS_PERSONALES = ['1010101010', 'ana.perez@correo.com', '3001234567', 'Ana María', 'Pérez Gómez', 'CC1010101010'];
/** Tiempo máximo de la pasarela en estas pruebas (en producción, PAY_TIMEOUT_MS = 15 s). */
const PAGO_TIMEOUT_MS = 500;

/** La pasarela responde 200 con un enlace en su propio servidor y la reference recibida (como el mock). */
const PAGO_OK = (n, { cuerpo, base }) => ({
  estado: 200,
  cuerpo: { status: 'CREATED', payment_url: `${base}/checkout/chk${n}`, reference: cuerpo.reference, expires_in: 900 },
});
const PAGO_RECHAZADO = { estado: 422, cuerpo: { status: 'REJECTED', message: 'La pasarela rechazó la solicitud de pago.' } };
const PAGO_CAIDO = { estado: 503, cuerpo: { message: 'Service Unavailable' } };

describe('POST /api/cotizaciones (servidor propio)', () => {
  let mc;
  let servidor;
  let url;
  let logs;
  let almacen;
  let servicio;
  /** Enlaces de pago que recibió el navegador (para comprobar que no quedan en los logs). */
  const enlacesRecibidos = [];
  /** Milisegundos que se «adelanta» el reloj del servidor (para simular que pasó el tiempo). */
  let adelanto = 0;
  const reloj = () => Date.now() + adelanto;

  before(async () => {
    mc = await iniciarMCSimulado();
    logs = capturaDeLogs();
    const logger = crearLogger({ destino: logs.destino, nivel: 'debug' });
    const cifrador = crearCifrador(Buffer.alloc(32, 9));
    almacen = abrirAlmacen({ ruta: ':memory:', cifrador, reloj });
    const tokens = crearGestorToken({ urlBase: mc.url, clientId: CREDENCIALES_PRUEBA.id, clientSecret: CREDENCIALES_PRUEBA.secreto, timeoutMs: 2000, logger });
    const de = crearClienteDE({ urlBase: mc.url, claveDE: 'LEADS_HOGAR', timeoutMs: 2000, tokens, logger, esperas: [1, 1, 1] });
    const pago = crearClientePago({ urlBase: mc.url, timeoutMs: PAGO_TIMEOUT_MS, monto: 19_900, moneda: 'COP', tokens, logger, espera: 1 });
    servicio = crearServicioCotizaciones({ almacen, cifrador, de, pago, logger, reloj });
    // Estas pruebas hacen cientos de peticiones desde la misma IP: el límite por IP se prueba aparte (seguridad.test.js).
    const app = crearApp({ servicio, logger, origenesPermitidos: new Set([ORIGEN_WORDPRESS]), limitePorIp: { ventanaMs: 60_000, maximo: 100_000 } });
    await new Promise((resolver) => {
      servidor = app.listen(0, '127.0.0.1', resolver);
    });
    url = `http://127.0.0.1:${servidor.address().port}`;
  });

  after(async () => {
    servidor.closeAllConnections();
    await new Promise((resolver) => servidor.close(resolver));
    almacen.cerrar();
    await mc.cerrar();
  });

  beforeEach(() => {
    mc.estado.rowset = () => ({ estado: 200, cuerpo: { rowsAffected: 1 } });
    mc.estado.pago = PAGO_OK;
  });

  /** Envía el formulario como lo hace el componente. */
  async function enviar(cuerpo = FORMULARIO, { clave = randomUUID(), cabeceras = {}, crudo } = {}) {
    const respuesta = await fetch(`${url}/api/cotizaciones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(clave ? { 'Idempotency-Key': clave } : {}), ...cabeceras },
      body: crudo ?? JSON.stringify(cuerpo),
    });
    const json = await respuesta.json().catch(() => null);
    if (json?.pago?.urlPago) enlacesRecibidos.push(json.pago.urlPago);
    return { http: respuesta.status, json, cabeceras: respuesta.headers, clave };
  }

  /** Reintenta solo el pago, como el botón «Reintentar pago» del componente. */
  async function reintentarPago(idCotizacion, { cuerpo = {}, cabeceras = {} } = {}) {
    const respuesta = await fetch(`${url}/api/cotizaciones/${idCotizacion}/pago`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': randomUUID(), ...cabeceras },
      body: JSON.stringify(cuerpo),
    });
    const json = await respuesta.json().catch(() => null);
    if (json?.pago?.urlPago) enlacesRecibidos.push(json.pago.urlPago);
    return { http: respuesta.status, json, cabeceras: respuesta.headers };
  }

  const llamadasDE = () => mc.estado.llamadasRowset;
  const llamadasPago = () => mc.estado.llamadasPago;
  /** Filas enviadas a la DE para una cotización, en orden (la 1.ª crea el lead; las demás, EstadoPago). */
  const filasDe = (idCotizacion) => mc.estado.filas.map((f) => f.cuerpo?.[0]).filter((f) => f?.values?.IdCotizacion === idCotizacion);
  /** Llamadas a la pasarela para una cotización. */
  const pagosDe = (idCotizacion) => mc.estado.pagos.filter((p) => p.cuerpo?.reference === idCotizacion);

  describe('flujo normal', () => {
    it('guarda el lead en LEADS_HOGAR → 201 LEAD_GUARDADO con un idCotizacion nuevo', async () => {
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.match(json.idCotizacion, PATRON_UUID);
      assert.deepEqual(Object.keys(json).sort(), ['codigo', 'idCotizacion', 'pago'], 'al navegador solo van el código, el id y el pago');

      const [{ keys, values }] = filasDe(json.idCotizacion);
      assert.deepEqual(keys, { TipoDocumento: 'CC', NumeroDocumento: '1010101010', Marca: 'jelpit' });
      assert.equal(values.IdCotizacion, json.idCotizacion);
      assert.equal(values.Correo, 'ana.perez@correo.com');
      assert.equal(values.AutorizacionDatos, true);
      assert.equal(values.ValorInmueble, 3_000_000_000);
      assert.equal(values.SubscriberKey, 'CC1010101010');
      assert.equal(values.EstadoPago, 'PENDIENTE');
      assert.match(values.FechaAutorizacion, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    });

    it('con el enlace de pago generado, el servidor ya no conserva los datos personales', async () => {
      const { json } = await enviar();
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.equal(almacen.leerFila(json.idCotizacion), null);
    });

    it('normaliza como el navegador: valor con formato de pesos, correo en mayúsculas, documento con puntos', async () => {
      const { http } = await enviar({ ...FORMULARIO, valorInmueble: '$ 250.000.000', correo: 'ANA.PEREZ@CORREO.COM', numeroDocumento: '1.010.101.010' });
      assert.equal(http, 201);
      const [{ keys, values }] = mc.estado.filas.at(-1).cuerpo;
      assert.equal(values.ValorInmueble, 250_000_000);
      assert.equal(values.Correo, 'ana.perez@correo.com');
      assert.equal(keys.NumeroDocumento, '1010101010');
    });

    it('pasaporte con letras: el servidor lo acepta y lo guarda en mayúsculas; con cédula, las letras se rechazan', async () => {
      const pasaporte = await enviar({ ...FORMULARIO, tipoDocumento: 'PA', numeroDocumento: 'ab123456' });
      assert.equal(pasaporte.http, 201);
      const [{ keys, values }] = filasDe(pasaporte.json.idCotizacion);
      assert.deepEqual(keys, { TipoDocumento: 'PA', NumeroDocumento: 'AB123456', Marca: 'jelpit' });
      assert.equal(values.SubscriberKey, 'PAAB123456');

      const filasAntes = mc.estado.filas.length;
      const cedula = await enviar({ ...FORMULARIO, tipoDocumento: 'CC', numeroDocumento: 'AB123456' });
      assert.equal(cedula.http, 400);
      assert.equal(cedula.json.codigo, 'ERROR_VALIDACION');
      assert.deepEqual(Object.keys(cedula.json.errores), ['numeroDocumento']);
      assert.equal(mc.estado.filas.length, filasAntes, 'un dato inválido no llega a Marketing Cloud');
    });

    it('token vencido (401) en medio del envío: se renueva y el usuario ni lo nota', async () => {
      const vence = llamadasDE() + 1; // la próxima llamada a la DE responde «Token expired»
      mc.estado.rowset = (n) => (n === vence ? { estado: 401, cuerpo: { message: 'Token expired' } } : { estado: 200 });
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.ok(logs.eventos().some((e) => e.evento === 'token.invalidado'));
    });
  });

  describe('validación en el servidor (mismas reglas que el navegador)', () => {
    it('datos inválidos → 400 ERROR_VALIDACION con un error por campo, sin llamar a Marketing Cloud', async () => {
      const antes = llamadasDE();
      const { http, json } = await enviar({ ...FORMULARIO, correo: 'no-es-correo', celular: '123', autorizacionDatos: false });
      assert.equal(http, 400);
      assert.equal(json.codigo, CODIGOS.ERROR_VALIDACION);
      assert.deepEqual(Object.keys(json.errores).sort(), ['autorizacionDatos', 'celular', 'correo']);
      assert.equal(json.errores.correo.codigo, 'FORMATO');
      assert.ok(!JSON.stringify(json).includes('no-es-correo'), 'la respuesta no repite el valor recibido');
      assert.equal(llamadasDE(), antes);
    });

    it('esquema estricto: un campo desconocido invalida la solicitud', async () => {
      const { http, json } = await enviar({ ...FORMULARIO, EstadoPago: 'ENLACE_GENERADO' });
      assert.equal(http, 400);
      assert.equal(json.errores._solicitud.codigo, 'CAMPOS_DESCONOCIDOS');
    });

    for (const [nombre, cambio] of [
      ['<script> en el nombre', { nombres: '<script>alert(1)</script>' }],
      ['inyección SQL en el documento', { numeroDocumento: "' OR 1=1 --" }],
      ['AMPscript en el correo', { correo: '%%=v(@x)=%%@correo.com' }],
      ['autorización como texto', { autorizacionDatos: 'true' }],
      ['marca inexistente', { marca: 'otra-marca' }],
    ]) {
      it(`rechaza ${nombre}`, async () => {
        const { http, json } = await enviar({ ...FORMULARIO, ...cambio });
        assert.equal(http, 400);
        assert.equal(json.codigo, CODIGOS.ERROR_VALIDACION);
      });
    }

    it('cuerpo que no es JSON válido → 400, sin repetir el cuerpo en la respuesta ni en los logs', async () => {
      const { http, json } = await enviar(undefined, { crudo: '{"correo":"filtrado@correo.com",' });
      assert.equal(http, 400);
      assert.equal(json.codigo, CODIGOS.ERROR_VALIDACION);
      assert.ok(!logs.texto().includes('filtrado@correo.com'));
    });

    it('cuerpo de más de 10 KB → 413 SOLICITUD_MUY_GRANDE', async () => {
      const { http, json } = await enviar({ ...FORMULARIO, nombres: 'a'.repeat(20_000) });
      assert.equal(http, 413);
      assert.equal(json.codigo, CODIGOS.SOLICITUD_MUY_GRANDE);
    });

    it('sin Idempotency-Key → 400 SOLICITUD_INVALIDA', async () => {
      const { http, json } = await enviar(FORMULARIO, { clave: null });
      assert.equal(http, 400);
      assert.equal(json.codigo, CODIGOS.SOLICITUD_INVALIDA);
    });
  });

  describe('idempotencia: ningún lead se duplica', () => {
    it('el mismo envío dos veces (doble clic) → misma respuesta (con el pago), UN lead y UN enlace de pago', async () => {
      const antes = llamadasDE();
      const antesPago = llamadasPago();
      const primero = await enviar();
      const segundo = await enviar(FORMULARIO, { clave: primero.clave });
      assert.deepEqual(segundo.json, primero.json);
      assert.equal(segundo.json.pago.estado, 'ENLACE_GENERADO');
      assert.equal(segundo.http, primero.http);
      assert.equal(segundo.cabeceras.get('idempotent-replayed'), 'true');
      assert.equal(llamadasDE(), antes + 2, 'crear el lead + actualizar EstadoPago, una sola vez');
      assert.equal(llamadasPago(), antesPago + 1);
    });

    it('cinco envíos simultáneos con la misma clave → un solo lead, un solo enlace y la misma respuesta para todos', async () => {
      mc.estado.rowset = () => ({ estado: 200, demoraMs: 100 });
      const antes = llamadasDE();
      const antesPago = llamadasPago();
      const clave = randomUUID();
      const respuestas = await Promise.all(Array.from({ length: 5 }, () => enviar(FORMULARIO, { clave })));
      assert.equal(llamadasDE(), antes + 2);
      assert.equal(llamadasPago(), antesPago + 1);
      assert.equal(new Set(respuestas.map((r) => r.json.idCotizacion)).size, 1);
      assert.equal(new Set(respuestas.map((r) => r.json.pago.urlPago)).size, 1);
      assert.ok(respuestas.every((r) => r.http === 201));
    });

    it('la misma clave con OTROS datos → 409 CONFLICTO_IDEMPOTENCIA (no pisa la cotización anterior)', async () => {
      const primero = await enviar();
      const { http, json } = await enviar({ ...FORMULARIO, ciudad: 'Cali' }, { clave: primero.clave });
      assert.equal(http, 409);
      assert.equal(json.codigo, CODIGOS.CONFLICTO_IDEMPOTENCIA);
    });

    it('la misma persona cotiza dos veces (dos claves) → dos cotizaciones, la MISMA llave primaria (upsert)', async () => {
      const a = await enviar();
      const b = await enviar();
      assert.notEqual(a.json.idCotizacion, b.json.idCotizacion);
      assert.deepEqual(filasDe(a.json.idCotizacion)[0].keys, filasDe(b.json.idCotizacion)[0].keys);
    });
  });

  describe('fallos de Marketing Cloud: ningún lead se pierde', () => {
    it('503 persistente → 202 LEAD_EN_COLA; cuando la DE vuelve, la cola lo entrega y borra sus datos', async () => {
      mc.estado.rowset = () => ({ estado: 503 });
      const antes = llamadasDE();
      const { http, json } = await enviar();
      assert.equal(http, 202);
      assert.equal(json.codigo, CODIGOS.LEAD_EN_COLA);
      assert.equal(llamadasDE(), antes + 4, '1 intento + 3 reintentos');
      assert.ok(almacen.leerFila(json.idCotizacion), 'el lead queda guardado (cifrado) en la cola');

      // Aún no es su turno: la cola no lo toca.
      assert.deepEqual(await servicio.procesarPendientes(), { entregados: 0, pagosActualizados: 0, enRevision: 0, pendientes: 0 });

      // Llega su turno y Marketing Cloud volvió.
      mc.estado.rowset = () => ({ estado: 200 });
      adelanto = 60_000;
      try {
        assert.deepEqual(await servicio.procesarPendientes(), { entregados: 1, pagosActualizados: 0, enRevision: 0, pendientes: 0 });
      } finally {
        adelanto = 0;
      }
      assert.equal(mc.estado.filas.at(-1).cuerpo[0].values.IdCotizacion, json.idCotizacion);
      assert.equal(almacen.leerFila(json.idCotizacion), null, 'entregado: sus datos personales se borran');
      assert.equal(pagosDe(json.idCotizacion).length, 0, 'sin nadie esperando en la pantalla, la cola no pide enlace de pago');
    });

    it('si el mismo envío se repite mientras está en cola, responde LEAD_EN_COLA sin llamar otra vez', async () => {
      mc.estado.rowset = () => ({ estado: 503 });
      const primero = await enviar();
      const antes = llamadasDE();
      const segundo = await enviar(FORMULARIO, { clave: primero.clave });
      assert.equal(segundo.json.codigo, CODIGOS.LEAD_EN_COLA);
      assert.equal(segundo.json.idCotizacion, primero.json.idCotizacion);
      assert.equal(llamadasDE(), antes);
    });

    it('400 (la DE rechaza la fila) → 202 LEAD_EN_REVISION sin reintentar, con alerta en el log', async () => {
      mc.estado.rowset = () => ({ estado: 400, cuerpo: { errorcode: 10006 } });
      const antes = llamadasDE();
      const { http, json } = await enviar();
      assert.equal(http, 202);
      assert.equal(json.codigo, CODIGOS.LEAD_EN_REVISION);
      assert.equal(llamadasDE(), antes + 1);
      const alerta = logs.eventos().find((e) => e.evento === 'lead.en_revision' && e.idCotizacion === json.idCotizacion);
      assert.equal(alerta.alerta, true);
      assert.ok(almacen.leerFila(json.idCotizacion), 'se conserva (cifrado) para la revisión manual');
    });

    it('nunca devuelve al navegador el error crudo del proveedor', async () => {
      mc.estado.rowset = () => ({ estado: 400, cuerpo: { message: 'Detalle interno de SFMC', errorcode: 10006 } });
      const { json } = await enviar();
      assert.ok(!JSON.stringify(json).includes('SFMC'));
      assert.ok(!JSON.stringify(json).includes('10006'));
    });

    it('con las reglas reales del mock, una racha de envíos termina siempre en LEAD_GUARDADO', async () => {
      const desfase = llamadasDE();
      mc.estado.rowset = (n, peticion) => reglasDelMock(n - desfase, peticion);
      for (let i = 0; i < 10; i++) {
        const { json } = await enviar();
        assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO, `envío ${i + 1}`);
      }
    });
  });

  describe('enlace de pago (solo si el lead quedó guardado)', () => {
    it('pide el enlace con amount 19900, COP, reference = IdCotizacion y el Bearer, y responde el enlace verificado', async () => {
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.ok(json.pago.urlPago.startsWith(`${mc.url}/checkout/`), 'el enlace es de la pasarela configurada');
      assert.deepEqual(Object.keys(json.pago).sort(), ['estado', 'urlPago'], 'nada más del proveedor llega al navegador');

      const [llamada] = pagosDe(json.idCotizacion);
      assert.deepEqual(llamada.cuerpo, { amount: 19_900, currency: 'COP', reference: json.idCotizacion });
      assert.match(llamada.autorizacion, /^Bearer .+/);
    });

    it('actualiza EstadoPago en la DE con upsert de la fila COMPLETA (misma llave, Correo y AutorizacionDatos)', async () => {
      const { json } = await enviar();
      const [creacion, actualizacion, ...otras] = filasDe(json.idCotizacion);
      assert.equal(otras.length, 0);
      assert.equal(creacion.values.EstadoPago, 'PENDIENTE');
      assert.equal(actualizacion.values.EstadoPago, 'ENLACE_GENERADO');
      assert.deepEqual(actualizacion.keys, creacion.keys);
      const { EstadoPago: _a, FechaActualizacion: _b, ...restoActualizacion } = actualizacion.values;
      const { EstadoPago: _c, FechaActualizacion: _d, ...restoCreacion } = creacion.values;
      assert.deepEqual(restoActualizacion, restoCreacion, 'mismos datos; solo cambian EstadoPago y FechaActualizacion');
      assert.equal(actualizacion.values.Correo, 'ana.perez@correo.com');
      assert.equal(actualizacion.values.AutorizacionDatos, true);
    });

    it('si el lead no quedó guardado (cola o revisión), NO se pide el enlace de pago', async () => {
      const antesPago = llamadasPago();
      mc.estado.rowset = () => ({ estado: 503 });
      const enCola = await enviar();
      mc.estado.rowset = () => ({ estado: 400, cuerpo: { errorcode: 10006 } });
      const enRevision = await enviar();
      assert.equal(enCola.json.codigo, CODIGOS.LEAD_EN_COLA);
      assert.equal(enRevision.json.codigo, CODIGOS.LEAD_EN_REVISION);
      assert.equal('pago' in enCola.json || 'pago' in enRevision.json, false);
      assert.equal(llamadasPago(), antesPago);
    });

    it('422 → el lead queda guardado, pago RECHAZADO, EstadoPago RECHAZADO en la DE y datos conservados para reintentar', async () => {
      mc.estado.pago = () => PAGO_RECHAZADO;
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.deepEqual(json.pago, { estado: 'RECHAZADO' });
      assert.equal(pagosDe(json.idCotizacion).length, 1, 'un rechazo no se reintenta solo');
      assert.equal(filasDe(json.idCotizacion).at(-1).values.EstadoPago, 'RECHAZADO');
      assert.ok(almacen.leerFila(json.idCotizacion), 'se conservan (cifrados) para el reintento');
    });

    it('pasarela caída (503) → un reintento con la misma reference; si vuelve a fallar → ERROR_PASARELA', async () => {
      mc.estado.pago = () => PAGO_CAIDO;
      const { json } = await enviar();
      assert.deepEqual(json.pago, { estado: 'ERROR_PASARELA' }, 'sin el motivo técnico');
      const llamadas = pagosDe(json.idCotizacion);
      assert.equal(llamadas.length, 2);
      assert.ok(llamadas.every((l) => l.cuerpo.reference === json.idCotizacion));
      assert.equal(filasDe(json.idCotizacion).at(-1).values.EstadoPago, 'ERROR_PASARELA');
    });

    it('503 y luego 200 → el reintento lo resuelve y la persona ni lo nota', async () => {
      mc.estado.pago = (n, p) => (pagosDe(p.cuerpo.reference).length === 1 ? PAGO_CAIDO : PAGO_OK(n, p));
      const { json } = await enviar();
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.equal(pagosDe(json.idCotizacion).length, 2);
    });

    it('la pasarela tarda más que PAY_TIMEOUT_MS → se da por caída y se reintenta con la misma reference', async () => {
      mc.estado.pago = (n, p) => (pagosDe(p.cuerpo.reference).length === 1 ? { ...PAGO_OK(n, p), demoraMs: PAGO_TIMEOUT_MS * 3 } : PAGO_OK(n, p));
      const { json } = await enviar();
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.equal(pagosDe(json.idCotizacion).length, 2);
      assert.ok(logs.eventos().some((e) => e.evento === 'pago.reintento' && e.motivo === 'TIMEOUT' && e.idCotizacion === json.idCotizacion));
    });

    it('una demora dentro del tiempo máximo (como la de 8 s del mock con 15 s) llega bien, sin reintentos', async () => {
      mc.estado.pago = (n, p) => ({ ...PAGO_OK(n, p), demoraMs: PAGO_TIMEOUT_MS / 3 });
      const { json } = await enviar();
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
      assert.equal(pagosDe(json.idCotizacion).length, 1);
    });

    it('payment_url de otro sitio → ERROR_PASARELA: el navegador NUNCA recibe ese enlace', async () => {
      const ajeno = 'https://pagos-falsos.example/checkout/robo';
      mc.estado.pago = (n, { cuerpo }) => ({ estado: 200, cuerpo: { status: 'CREATED', payment_url: ajeno, reference: cuerpo.reference } });
      const { json } = await enviar();
      assert.deepEqual(json.pago, { estado: 'ERROR_PASARELA' });
      assert.ok(!JSON.stringify(json).includes('pagos-falsos'));
      assert.ok(logs.eventos().some((e) => e.evento === 'pago.respuesta_invalida' && e.alerta === true && e.idCotizacion === json.idCotizacion));
    });

    it('si la DE no responde al actualizar EstadoPago, la persona igual recibe su enlace y la cola envía la actualización después', async () => {
      const crear = llamadasDE() + 1; // la 1.ª llamada (crear el lead) funciona; la actualización falla
      mc.estado.rowset = (n) => (n === crear ? { estado: 200 } : { estado: 503 });
      const { json } = await enviar();
      assert.equal(json.pago.estado, 'ENLACE_GENERADO', 'la persona no espera a Marketing Cloud para pagar');
      assert.ok(almacen.leerFila(json.idCotizacion), 'la fila con EstadoPago queda (cifrada) para la cola');
      assert.equal(almacen.buscarPorId(json.idCotizacion).pagoPorSincronizar, true);

      mc.estado.rowset = () => ({ estado: 200 });
      adelanto = 60_000;
      try {
        // (La cola también entrega leads que pruebas anteriores dejaron pendientes: solo se mira el pago.)
        const vuelta = await servicio.procesarPendientes();
        assert.equal(vuelta.pagosActualizados, 1);
        assert.equal(vuelta.pendientes, 0);
      } finally {
        adelanto = 0;
      }
      assert.equal(filasDe(json.idCotizacion).at(-1).values.EstadoPago, 'ENLACE_GENERADO');
      assert.equal(almacen.leerFila(json.idCotizacion), null, 'actualizada la DE y generado el enlace: se borran los datos');
    });
  });

  describe('POST /api/cotizaciones/:id/pago (reintentar SOLO el pago)', () => {
    it('tras un 422, reintenta con la MISMA reference, no vuelve a crear el lead y actualiza EstadoPago', async () => {
      mc.estado.pago = () => PAGO_RECHAZADO;
      const { json: primero } = await enviar();
      assert.equal(primero.pago.estado, 'RECHAZADO');

      mc.estado.pago = PAGO_OK;
      const { http, json } = await reintentarPago(primero.idCotizacion);
      assert.equal(http, 200);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.equal(json.idCotizacion, primero.idCotizacion);
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');

      assert.deepEqual(pagosDe(primero.idCotizacion).map((p) => p.cuerpo.reference), [primero.idCotizacion, primero.idCotizacion]);
      const filas = filasDe(primero.idCotizacion);
      assert.deepEqual(filas.map((f) => f.values.EstadoPago), ['PENDIENTE', 'RECHAZADO', 'ENLACE_GENERADO'], 'una creación y dos actualizaciones');
      assert.equal(new Set(filas.map((f) => f.values.IdCotizacion)).size, 1);
      assert.equal(almacen.leerFila(primero.idCotizacion), null, 'pago terminado: datos borrados');
    });

    it('tras ERROR_PASARELA, el reintento funciona cuando la pasarela vuelve', async () => {
      mc.estado.pago = () => PAGO_CAIDO;
      const { json: primero } = await enviar();
      mc.estado.pago = PAGO_OK;
      const { json } = await reintentarPago(primero.idCotizacion);
      assert.equal(json.pago.estado, 'ENLACE_GENERADO');
    });

    it('si el enlace ya se había generado, lo devuelve sin llamar otra vez a la pasarela', async () => {
      const { json: primero } = await enviar();
      const antesPago = llamadasPago();
      const { http, json } = await reintentarPago(primero.idCotizacion);
      assert.equal(http, 200);
      assert.deepEqual(json.pago, primero.pago);
      assert.equal(llamadasPago(), antesPago);
    });

    it('dos reintentos simultáneos (doble clic) → UNA llamada a la pasarela y el mismo resultado', async () => {
      mc.estado.pago = () => PAGO_RECHAZADO;
      const { json: primero } = await enviar();
      mc.estado.pago = (n, p) => ({ ...PAGO_OK(n, p), demoraMs: 100 });
      const antesPago = llamadasPago();
      const [a, b] = await Promise.all([reintentarPago(primero.idCotizacion), reintentarPago(primero.idCotizacion)]);
      assert.equal(llamadasPago(), antesPago + 1);
      assert.deepEqual(a.json, b.json);
      assert.equal(a.json.pago.estado, 'ENLACE_GENERADO');
    });

    it('un lead que aún está en la cola no se puede pagar → 409 LEAD_EN_COLA', async () => {
      mc.estado.rowset = () => ({ estado: 503 });
      const { json: primero } = await enviar();
      const antesPago = llamadasPago();
      const { http, json } = await reintentarPago(primero.idCotizacion);
      assert.equal(http, 409);
      assert.deepEqual(json, { codigo: CODIGOS.LEAD_EN_COLA, idCotizacion: primero.idCotizacion });
      assert.equal(llamadasPago(), antesPago);
    });

    it('un lead en revisión no se puede pagar → 409 LEAD_EN_REVISION', async () => {
      mc.estado.rowset = () => ({ estado: 400 });
      const { json: primero } = await enviar();
      const { http, json } = await reintentarPago(primero.idCotizacion);
      assert.equal(http, 409);
      assert.equal(json.codigo, CODIGOS.LEAD_EN_REVISION);
    });

    it('id inexistente o malformado → 404 NO_ENCONTRADO, sin llamar a nadie', async () => {
      const antesPago = llamadasPago();
      for (const id of [randomUUID(), 'no-es-un-id', "1' OR '1'='1", '..%2F..%2F.env']) {
        const { http, json } = await reintentarPago(id);
        assert.equal(http, 404, id);
        assert.equal(json.codigo, CODIGOS.NO_ENCONTRADO);
      }
      assert.equal(llamadasPago(), antesPago);
    });

    it('con datos en el cuerpo → 400: el navegador no puede cambiar el monto ni la referencia', async () => {
      mc.estado.pago = () => PAGO_RECHAZADO;
      const { json: primero } = await enviar();
      const antesPago = llamadasPago();
      const { http, json } = await reintentarPago(primero.idCotizacion, { cuerpo: { amount: 1, reference: 'otra' } });
      assert.equal(http, 400);
      assert.equal(json.codigo, CODIGOS.SOLICITUD_INVALIDA);
      assert.equal(llamadasPago(), antesPago);
    });

    it('cotización cuyos datos ya se purgaron (más de 24 h) → 410 COTIZACION_VENCIDA', async () => {
      mc.estado.pago = () => PAGO_RECHAZADO;
      const { json: primero } = await enviar();
      almacen.purgar({ datosAntesDe: reloj() + 1, registrosAntesDe: 0 });
      const { http, json } = await reintentarPago(primero.idCotizacion);
      assert.equal(http, 410);
      assert.equal(json.codigo, CODIGOS.COTIZACION_VENCIDA);
    });

    it('preflight CORS desde WordPress Playground → 204', async () => {
      const r = await fetch(`${url}/api/cotizaciones/${randomUUID()}/pago`, {
        method: 'OPTIONS',
        headers: { Origin: ORIGEN_WORDPRESS, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,idempotency-key' },
      });
      assert.equal(r.status, 204);
      assert.equal(r.headers.get('access-control-allow-origin'), ORIGEN_WORDPRESS);
    });
  });

  describe('con las reglas reales del mock (DE y pasarela)', () => {
    it('una racha de 10 envíos: todos guardados; la 4.ª y 8.ª llamada a la pasarela, rechazadas; ninguna se duplica', async () => {
      const desfaseDE = llamadasDE();
      const desfasePago = llamadasPago();
      mc.estado.rowset = (n, p) => reglasDelMock(n - desfaseDE, p);
      mc.estado.pago = (n, p) => reglasPagoDelMock(n - desfasePago, p, { demoraMs: 20 });
      const pagos = [];
      for (let i = 0; i < 10; i++) {
        const { json } = await enviar();
        assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO, `envío ${i + 1}`);
        pagos.push(json.pago.estado);
        assert.equal(filasDe(json.idCotizacion).at(-1).values.EstadoPago, json.pago.estado, 'la DE quedó con el mismo estado');
      }
      assert.deepEqual(pagos.map((e, i) => (e === 'RECHAZADO' ? i + 1 : null)).filter(Boolean), [4, 8]);
      assert.equal(llamadasPago() - desfasePago, 10, 'una llamada a la pasarela por envío');
    });
  });

  describe('CORS (lista blanca ALLOWED_ORIGINS)', () => {
    it('preflight de un origen permitido (WordPress Playground) → 204 con las cabeceras CORS', async () => {
      const r = await fetch(`${url}/api/cotizaciones`, {
        method: 'OPTIONS',
        headers: { Origin: ORIGEN_WORDPRESS, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,idempotency-key' },
      });
      assert.equal(r.status, 204);
      assert.equal(r.headers.get('access-control-allow-origin'), ORIGEN_WORDPRESS);
      assert.match(r.headers.get('access-control-allow-headers'), /Idempotency-Key/);
      assert.equal(r.headers.get('access-control-allow-credentials'), null);
    });

    it('envío desde un origen permitido → lo atiende y permite leer la respuesta', async () => {
      const { http, cabeceras } = await enviar(FORMULARIO, { cabeceras: { Origin: ORIGEN_WORDPRESS } });
      assert.equal(http, 201);
      assert.equal(cabeceras.get('access-control-allow-origin'), ORIGEN_WORDPRESS);
    });

    it('origen no permitido → 403, sin llamar a Marketing Cloud', async () => {
      const antes = llamadasDE();
      const { http, json, cabeceras } = await enviar(FORMULARIO, { cabeceras: { Origin: 'https://sitio-malicioso.example' } });
      assert.equal(http, 403);
      assert.equal(json.codigo, CODIGOS.ORIGEN_NO_PERMITIDO);
      assert.equal(cabeceras.get('access-control-allow-origin'), null);
      assert.equal(llamadasDE(), antes);
    });

    it('la página servida por el mismo servidor siempre puede llamar a la API', async () => {
      const { http } = await enviar(FORMULARIO, { cabeceras: { Origin: url } });
      assert.equal(http, 201);
    });
  });

  describe('archivos que se sirven (y los que no)', () => {
    for (const [ruta, tipo] of [
      ['/', /text\/html/],
      ['/src/client/cotizador-hogar.js', /javascript/],
      ['/src/shared/validation.js', /javascript/],
      ['/themes/jelpit.css', /text\/css/],
    ]) {
      it(`sirve ${ruta}`, async () => {
        const r = await fetch(`${url}${ruta}`);
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type'), tipo);
      });
    }

    for (const ruta of ['/.env', '/src/server/config.js', '/package.json', '/api/builder-ux-mock.json', '/src/client/../server/index.js', '/%2e%2e/.env']) {
      it(`NO sirve ${ruta}`, async () => {
        const r = await fetch(`${url}${ruta}`);
        assert.equal(r.status, 404);
      });
    }

    it('rutas desconocidas de la API → 404 en JSON', async () => {
      const r = await fetch(`${url}/api/otra-cosa`, { method: 'POST' });
      assert.equal(r.status, 404);
      assert.equal((await r.json()).codigo, CODIGOS.NO_ENCONTRADO);
    });

    it('no anuncia la tecnología del servidor (sin X-Powered-By)', async () => {
      const r = await fetch(`${url}/`);
      assert.equal(r.headers.get('x-powered-by'), null);
    });
  });

  describe('logs sin datos personales', () => {
    it('después de todas las pruebas, ningún log contiene documento, correo, celular, nombres ni tokens', () => {
      const texto = logs.texto();
      assert.ok(logs.lineas.length > 50, 'hay registros que revisar');
      for (const dato of [...DATOS_PERSONALES, ...mc.estado.tokens, CREDENCIALES_PRUEBA.secreto]) {
        assert.ok(!texto.includes(dato), `un log contiene un dato prohibido (${dato.slice(0, 3)}…)`);
      }
    });

    it('ningún log contiene los enlaces de pago (son la llave para pagar cada cotización)', () => {
      assert.ok(enlacesRecibidos.length > 5, 'hay enlaces que buscar');
      const texto = logs.texto();
      for (const enlace of enlacesRecibidos) assert.ok(!texto.includes(enlace), 'un log contiene un enlace de pago');
    });

    it('cada petición a la API deja una línea con ruta, código, duración e idCotizacion', () => {
      const peticiones = logs.eventos().filter((e) => e.evento === 'http' && e.ruta === '/api/cotizaciones' && e.estado === 201);
      assert.ok(peticiones.length > 0);
      for (const e of peticiones) {
        assert.match(e.idCotizacion, PATRON_UUID);
        assert.equal(typeof e.duracionMs, 'number');
        assert.equal(e.codigo, CODIGOS.LEAD_GUARDADO);
      }
    });

    it('la red de seguridad elimina campos sensibles aunque se pasen por error', () => {
      const captura = capturaDeLogs();
      crearLogger({ destino: captura.destino }).info(
        { evento: 'prueba', correo: 'x@y.com', datos: { celular: '3000000000' }, token: 'abc', fila: { keys: {} }, idCotizacion: 'id' },
        'mensaje',
      );
      const [linea] = captura.eventos();
      assert.equal(linea.idCotizacion, 'id');
      for (const campo of ['correo', 'datos', 'token', 'fila']) assert.equal(campo in linea, false);
    });
  });
});
