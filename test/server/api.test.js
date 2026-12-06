/**
 * Pruebas de punta a punta de POST /api/cotizaciones (app Express + servicio + almacén SQLite en memoria +
 * Marketing Cloud simulado). Cubren: lead guardado, validación en el servidor, idempotencia (doble envío,
 * envíos simultáneos, clave reutilizada con otros datos), cola de pendientes, revisión manual, CORS,
 * límites del cuerpo, archivos que se sirven y logs sin datos personales.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { crearApp } from '../../src/server/app.js';
import { abrirAlmacen } from '../../src/server/almacen.js';
import { crearCifrador } from '../../src/server/cifrado.js';
import { crearClienteDE } from '../../src/server/cliente-de.js';
import { CODIGOS, crearServicioCotizaciones } from '../../src/server/cotizaciones.js';
import { crearLogger } from '../../src/server/logger.js';
import { crearGestorToken } from '../../src/server/token.js';
import { CREDENCIALES_PRUEBA, capturaDeLogs, iniciarMCSimulado, reglasDelMock } from './apoyo/mc-simulado.js';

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

describe('POST /api/cotizaciones (servidor propio)', () => {
  let mc;
  let servidor;
  let url;
  let logs;
  let almacen;
  let servicio;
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
    servicio = crearServicioCotizaciones({ almacen, cifrador, de, logger, reloj });
    const app = crearApp({ servicio, logger, origenesPermitidos: new Set([ORIGEN_WORDPRESS]) });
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
  });

  /** Envía el formulario como lo hace el componente. */
  async function enviar(cuerpo = FORMULARIO, { clave = randomUUID(), cabeceras = {}, crudo } = {}) {
    const respuesta = await fetch(`${url}/api/cotizaciones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(clave ? { 'Idempotency-Key': clave } : {}), ...cabeceras },
      body: crudo ?? JSON.stringify(cuerpo),
    });
    return { http: respuesta.status, json: await respuesta.json().catch(() => null), cabeceras: respuesta.headers, clave };
  }

  const llamadasDE = () => mc.estado.llamadasRowset;

  describe('flujo normal', () => {
    it('guarda el lead en LEADS_HOGAR → 201 LEAD_GUARDADO con un idCotizacion nuevo', async () => {
      const antes = llamadasDE();
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.match(json.idCotizacion, PATRON_UUID);
      assert.deepEqual(Object.keys(json).sort(), ['codigo', 'idCotizacion'], 'al navegador solo van el código y el id');
      assert.equal(llamadasDE(), antes + 1);

      const [{ keys, values }] = mc.estado.filas.at(-1).cuerpo;
      assert.deepEqual(keys, { TipoDocumento: 'CC', NumeroDocumento: '1010101010', Marca: 'jelpit' });
      assert.equal(values.IdCotizacion, json.idCotizacion);
      assert.equal(values.Correo, 'ana.perez@correo.com');
      assert.equal(values.AutorizacionDatos, true);
      assert.equal(values.ValorInmueble, 3_000_000_000);
      assert.equal(values.SubscriberKey, 'CC1010101010');
      assert.equal(values.EstadoPago, 'PENDIENTE');
      assert.match(values.FechaAutorizacion, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    });

    it('al quedar guardado, el servidor ya no conserva los datos personales', async () => {
      const { json } = await enviar();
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

    it('token vencido (401) en medio del envío: se renueva y el usuario ni lo nota', async () => {
      mc.estado.rowset = (n) => (n % 5 === 0 ? { estado: 401, cuerpo: { message: 'Token expired' } } : { estado: 200 });
      while ((llamadasDE() + 1) % 5 !== 0) await enviar(); // deja la próxima llamada en un múltiplo de 5
      const { http, json } = await enviar();
      assert.equal(http, 201);
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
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
    it('el mismo envío dos veces (doble clic) → misma respuesta y UNA sola llamada a Marketing Cloud', async () => {
      const antes = llamadasDE();
      const primero = await enviar();
      const segundo = await enviar(FORMULARIO, { clave: primero.clave });
      assert.deepEqual(segundo.json, primero.json);
      assert.equal(segundo.http, primero.http);
      assert.equal(segundo.cabeceras.get('idempotent-replayed'), 'true');
      assert.equal(llamadasDE(), antes + 1);
    });

    it('cinco envíos simultáneos con la misma clave → una sola llamada y la misma respuesta para todos', async () => {
      mc.estado.rowset = () => ({ estado: 200, demoraMs: 100 });
      const antes = llamadasDE();
      const clave = randomUUID();
      const respuestas = await Promise.all(Array.from({ length: 5 }, () => enviar(FORMULARIO, { clave })));
      assert.equal(llamadasDE(), antes + 1);
      assert.equal(new Set(respuestas.map((r) => r.json.idCotizacion)).size, 1);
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
      const [filaA, filaB] = mc.estado.filas.slice(-2).map((f) => f.cuerpo[0].keys);
      assert.deepEqual(filaA, filaB);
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
      assert.deepEqual(await servicio.procesarPendientes(), { entregados: 0, enRevision: 0, pendientes: 0 });

      // Llega su turno y Marketing Cloud volvió.
      mc.estado.rowset = () => ({ estado: 200 });
      adelanto = 60_000;
      try {
        assert.deepEqual(await servicio.procesarPendientes(), { entregados: 1, enRevision: 0, pendientes: 0 });
      } finally {
        adelanto = 0;
      }
      assert.equal(mc.estado.filas.at(-1).cuerpo[0].values.IdCotizacion, json.idCotizacion);
      assert.equal(almacen.leerFila(json.idCotizacion), null, 'entregado: sus datos personales se borran');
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
