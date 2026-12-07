/**
 * Pruebas del cliente de la Data Extension contra un Marketing Cloud simulado:
 * 200 · 401 Token expired (renueva y reintenta 1 vez) · 503 (reintentos con espera) · 400 (no reintenta) ·
 * tiempo agotado · red caída · y una secuencia larga con las mismas reglas del mock.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { crearClienteDE, ESPERAS_REINTENTO_MS, RESULTADOS_DE } from '../../src/server/cliente-de.js';
import { crearGestorToken } from '../../src/server/token.js';
import { crearLogger } from '../../src/server/logger.js';
import { construirFila } from '../../src/shared/data-extension.js';
import { validarCotizacion } from '../../src/shared/validation.js';
import { CREDENCIALES_PRUEBA, capturaDeLogs, iniciarMCSimulado } from './apoyo/mc-simulado.js';

const DATOS = validarCotizacion({
  nombres: 'Ana María',
  apellidos: 'Pérez Gómez',
  tipoDocumento: 'CC',
  numeroDocumento: '1010101010',
  correo: 'ana@correo.com',
  celular: '3001234567',
  ciudad: 'Medellín',
  valorInmueble: 250_000_000,
  autorizacionDatos: true,
  marca: 'seguros-bolivar',
}).datos;
const ID = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9a0b3c';
const FILA = construirFila({ datos: DATOS, idCotizacion: ID, fechaAutorizacion: new Date('2026-12-06T15:00:00Z') });

const OK = { estado: 200, cuerpo: { rowsAffected: 1 } };
const EXPIRADO = { estado: 401, cuerpo: { message: 'Token expired. Request a new access token.' } };
const CAIDO = { estado: 503, cuerpo: { message: 'Service Unavailable. Please retry later.' } };
const RECHAZO = { estado: 400, cuerpo: { message: 'Unable to save rows', errorcode: 10006 } };

let mc;
afterEach(() => mc?.cerrar());

/** Cliente DE contra el simulado; las esperas se anotan en vez de dormir. */
async function preparar(rowset, { timeoutMs = 2000 } = {}) {
  mc = await iniciarMCSimulado(rowset ? { rowset } : {});
  const logs = capturaDeLogs();
  const logger = crearLogger({ destino: logs.destino });
  const esperas = [];
  const tokens = crearGestorToken({ urlBase: mc.url, clientId: CREDENCIALES_PRUEBA.id, clientSecret: CREDENCIALES_PRUEBA.secreto, timeoutMs, logger });
  const de = crearClienteDE({
    urlBase: mc.url,
    claveDE: 'LEADS_HOGAR',
    timeoutMs,
    tokens,
    logger,
    esperar: async (ms) => {
      esperas.push(ms);
    },
  });
  return { de, logs, esperas, guardar: () => de.guardar(FILA, { idCotizacion: ID }) };
}

describe('cliente de la Data Extension LEADS_HOGAR', () => {
  it('200 → GUARDADO, enviando [ { keys, values } ] con el Bearer', async () => {
    const { guardar, esperas } = await preparar(() => OK);
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.GUARDADO });
    assert.equal(mc.estado.llamadasRowset, 1);
    const [{ autorizacion, cuerpo }] = mc.estado.filas;
    assert.equal(autorizacion, `Bearer ${mc.estado.tokens[0]}`);
    assert.deepEqual(cuerpo, [FILA]);
    assert.deepEqual(esperas, []);
  });

  it('401 Token expired → renueva el token y reintenta UNA vez, sin esperar', async () => {
    const { guardar, esperas } = await preparar((n) => (n === 1 ? EXPIRADO : OK));
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.GUARDADO });
    assert.equal(mc.estado.llamadasRowset, 2);
    assert.equal(mc.estado.llamadasToken, 2);
    assert.equal(mc.estado.filas[1].autorizacion, `Bearer ${mc.estado.tokens[1]}`, 'el reintento usa el token nuevo');
    assert.deepEqual(esperas, []);
  });

  it('401 otra vez tras renovar → no insiste más (NO_DISPONIBLE: va a la cola)', async () => {
    const { guardar } = await preparar(() => EXPIRADO);
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.NO_DISPONIBLE, motivo: 'HTTP_401' });
    assert.equal(mc.estado.llamadasRowset, 2);
  });

  it('credenciales incorrectas → NO_DISPONIBLE sin insistir: el lead va a la cola, no se pierde', async () => {
    mc = await iniciarMCSimulado({ rowset: () => OK });
    const logs = capturaDeLogs();
    const logger = crearLogger({ destino: logs.destino });
    const esperas = [];
    const tokens = crearGestorToken({ urlBase: mc.url, clientId: CREDENCIALES_PRUEBA.id, clientSecret: 'secreto-equivocado', timeoutMs: 2000, logger });
    const de = crearClienteDE({ urlBase: mc.url, claveDE: 'LEADS_HOGAR', timeoutMs: 2000, tokens, logger, esperar: async (ms) => void esperas.push(ms) });
    assert.deepEqual(await de.guardar(FILA, { idCotizacion: ID }), { resultado: RESULTADOS_DE.NO_DISPONIBLE, motivo: 'TOKEN_CREDENCIALES' });
    assert.equal(mc.estado.llamadasRowset, 0, 'sin token no se llama a la Data Extension');
    assert.equal(mc.estado.llamadasToken, 1, 'unas credenciales rechazadas no se arreglan reintentando');
    assert.deepEqual(esperas, []);
    assert.ok(!logs.texto().includes('secreto-equivocado'));
  });

  it('503 → reintenta con espera (0,5 s) y guarda', async () => {
    const { guardar, esperas } = await preparar((n) => (n === 1 ? CAIDO : OK));
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.GUARDADO });
    assert.equal(mc.estado.llamadasRowset, 2);
    assert.deepEqual(esperas, [500]);
  });

  it('503 persistente → 3 reintentos (0,5 s, 1 s, 2 s) y NO_DISPONIBLE', async () => {
    const { guardar, esperas } = await preparar(() => CAIDO);
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.NO_DISPONIBLE, motivo: 'HTTP_503' });
    assert.equal(mc.estado.llamadasRowset, 1 + ESPERAS_REINTENTO_MS.length);
    assert.deepEqual(esperas, [500, 1000, 2000]);
  });

  it('reintentar es seguro: todas las llamadas llevan la MISMA fila (upsert por llave primaria)', async () => {
    await (await preparar((n) => (n < 3 ? CAIDO : OK))).guardar();
    const cuerpos = mc.estado.filas.map((f) => JSON.stringify(f.cuerpo));
    assert.equal(new Set(cuerpos).size, 1);
  });

  it('400 → RECHAZADO sin reintentar (el dato no se arregla solo)', async () => {
    const { guardar, esperas, logs } = await preparar(() => RECHAZO);
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.RECHAZADO, motivo: 'HTTP_400' });
    assert.equal(mc.estado.llamadasRowset, 1);
    assert.deepEqual(esperas, []);
    const rechazo = logs.eventos().find((e) => e.evento === 'de.rechazado');
    assert.equal(rechazo.codigoSFMC, 10006);
    assert.equal(rechazo.idCotizacion, ID);
  });

  it('tiempo agotado → se trata como fallo pasajero y se reintenta', async () => {
    const { guardar, esperas } = await preparar((n) => (n === 1 ? { ...OK, demoraMs: 400 } : OK), { timeoutMs: 100 });
    assert.deepEqual(await guardar(), { resultado: RESULTADOS_DE.GUARDADO });
    assert.deepEqual(esperas, [500]);
  });

  it('Marketing Cloud apagado → NO_DISPONIBLE (el lead irá a la cola)', async () => {
    const { guardar, esperas } = await preparar(() => OK);
    await mc.cerrar();
    const r = await guardar();
    assert.equal(r.resultado, RESULTADOS_DE.NO_DISPONIBLE);
    assert.match(r.motivo, /^TOKEN_RED$/);
    assert.deepEqual(esperas, [500, 1000, 2000]);
    mc = null;
  });

  it('con las reglas del mock (401 en 5, 10, 15…; 503 en 7, 17…), 12 envíos seguidos quedan todos guardados', async () => {
    const { de } = await preparar(); // reglas por defecto = las del mock
    for (let i = 0; i < 12; i++) {
      assert.deepEqual(await de.guardar(FILA, { idCotizacion: ID }), { resultado: RESULTADOS_DE.GUARDADO }, `envío ${i + 1}`);
    }
    // 12 envíos + reintentos en las llamadas 5 (401), 7 (503), 10 (401) y 15 (401)
    assert.equal(mc.estado.llamadasRowset, 16);
    const respuestas = mc.estado.filas.map(({ n }) => n);
    assert.deepEqual(respuestas, Array.from({ length: 16 }, (_, i) => i + 1));
    assert.equal(mc.estado.llamadasToken, 4, '1 inicial + 3 renovaciones por «Token expired»');
  });

  it('los logs del cliente no llevan datos personales ni el token', async () => {
    const { guardar, logs } = await preparar((n) => [EXPIRADO, CAIDO, OK][n - 1] ?? OK);
    await guardar();
    const texto = logs.texto();
    for (const dato of ['1010101010', 'ana@correo.com', '3001234567', 'Ana María', 'Pérez', 'CC1010101010', ...mc.estado.tokens]) {
      assert.ok(!texto.includes(dato), `el log no debe incluir ${dato.slice(0, 3)}…`);
    }
    assert.ok(logs.eventos().every((e) => !e.idCotizacion || e.idCotizacion === ID));
  });
});
