/**
 * Pruebas del cliente de la pasarela de pago contra una pasarela simulada (mismas reglas del mock):
 * 200 con enlace verificado · 422 rechazado (sin reintento) · 503 / tiempo agotado / red caída (UN reintento
 * con la misma reference) · 401 (renueva el token) · 400 (no reintenta) · enlaces que no son de la pasarela
 * · y la secuencia real del mock (422 en la 4.ª y 8.ª llamada, demora en la 3.ª, 6.ª y 9.ª).
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { crearClientePago, ESPERA_REINTENTO_PAGO_MS, urlPagoPermitida } from '../../src/server/cliente-pago.js';
import { crearGestorToken, ErrorToken } from '../../src/server/token.js';
import { crearLogger } from '../../src/server/logger.js';
import { CREDENCIALES_PRUEBA, capturaDeLogs, iniciarMCSimulado, reglasPagoDelMock } from './apoyo/mc-simulado.js';

const ID = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9a0b3c';

/** Respuesta 200 como la del mock: enlace en el mismo servidor y la reference que llegó. */
const CREADO = (n, { cuerpo, base }) => ({
  estado: 200,
  cuerpo: { status: 'CREATED', payment_url: `${base}/checkout/abc${n}`, reference: cuerpo.reference, expires_in: 900 },
});
const RECHAZADO = { estado: 422, cuerpo: { status: 'REJECTED', message: 'La pasarela rechazó la solicitud de pago.' } };
const CAIDA = { estado: 503, cuerpo: { message: 'Service Unavailable' } };

let mc;
afterEach(() => mc?.cerrar());

/**
 * Cliente de pago contra la pasarela simulada; las esperas se anotan en vez de dormir.
 * `respuestas`: una regla por llamada (la última se repite) o una función (n, peticion) => respuesta.
 */
async function preparar(respuestas, { timeoutMs = 2000, tokens: tokensFalsos, urlBase } = {}) {
  const regla = typeof respuestas === 'function'
    ? respuestas
    : (n, p) => {
        const r = respuestas[Math.min(n, respuestas.length) - 1];
        return typeof r === 'function' ? r(n, p) : r;
      };
  mc = await iniciarMCSimulado({ pago: regla });
  const logs = capturaDeLogs();
  const logger = crearLogger({ destino: logs.destino });
  const esperas = [];
  const tokens = tokensFalsos ?? crearGestorToken({ urlBase: mc.url, clientId: CREDENCIALES_PRUEBA.id, clientSecret: CREDENCIALES_PRUEBA.secreto, timeoutMs: 2000, logger });
  const pago = crearClientePago({
    urlBase: urlBase ?? mc.url,
    timeoutMs,
    monto: 19_900,
    moneda: 'COP',
    tokens,
    logger,
    esperar: async (ms) => {
      esperas.push(ms);
    },
  });
  return { logs, esperas, crear: () => pago.crearEnlace({ idCotizacion: ID }) };
}

describe('cliente de la pasarela de pago', () => {
  it('200 → ENLACE_GENERADO, enviando amount 19900, COP, reference = IdCotizacion y el Bearer', async () => {
    const { crear, esperas } = await preparar([CREADO]);
    const r = await crear();
    assert.deepEqual(r, { estado: 'ENLACE_GENERADO', urlPago: `${mc.url}/checkout/abc1` });
    assert.equal(mc.estado.llamadasPago, 1);
    const [{ autorizacion, cuerpo }] = mc.estado.pagos;
    assert.deepEqual(cuerpo, { amount: 19_900, currency: 'COP', reference: ID });
    assert.equal(autorizacion, `Bearer ${mc.estado.tokens[0]}`, 'usa el mismo token de Marketing Cloud');
    assert.deepEqual(esperas, []);
  });

  it('422 → RECHAZADO sin reintentar (la persona decide si vuelve a intentar)', async () => {
    const { crear, esperas } = await preparar([RECHAZADO, CREADO]);
    assert.deepEqual(await crear(), { estado: 'RECHAZADO', motivo: 'HTTP_422' });
    assert.equal(mc.estado.llamadasPago, 1);
    assert.deepEqual(esperas, []);
  });

  it('503 y luego 200 → se recupera con UN reintento y la MISMA reference', async () => {
    const { crear, esperas } = await preparar([CAIDA, CREADO]);
    const r = await crear();
    assert.equal(r.estado, 'ENLACE_GENERADO');
    assert.equal(mc.estado.llamadasPago, 2);
    assert.deepEqual(mc.estado.pagos.map((p) => p.cuerpo.reference), [ID, ID]);
    assert.deepEqual(esperas, [ESPERA_REINTENTO_PAGO_MS]);
  });

  it('503 persistente → ERROR_PASARELA tras exactamente 2 intentos (1 + 1 reintento)', async () => {
    const { crear, logs } = await preparar([CAIDA]);
    assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'HTTP_503' });
    assert.equal(mc.estado.llamadasPago, 2);
    const final = logs.eventos().find((e) => e.evento === 'pago.error_pasarela');
    assert.equal(final.intentos, 2);
    assert.equal(final.idCotizacion, ID);
  });

  it('tiempo agotado (la pasarela tarda más que PAY_TIMEOUT_MS) → reintento con la misma reference', async () => {
    const { crear, logs } = await preparar([(n, p) => ({ ...CREADO(n, p), demoraMs: 400 }), CREADO], { timeoutMs: 100 });
    const r = await crear();
    assert.deepEqual(r, { estado: 'ENLACE_GENERADO', urlPago: `${mc.url}/checkout/abc2` });
    assert.ok(logs.eventos().some((e) => e.evento === 'pago.reintento' && e.motivo === 'TIMEOUT'));
  });

  it('una demora menor que PAY_TIMEOUT_MS (como la de 8 s del mock con 15 s) NO se trata como caída', async () => {
    const { crear } = await preparar([(n, p) => ({ ...CREADO(n, p), demoraMs: 150 })], { timeoutMs: 1000 });
    assert.equal((await crear()).estado, 'ENLACE_GENERADO');
    assert.equal(mc.estado.llamadasPago, 1);
  });

  it('red caída → un reintento y luego ERROR_PASARELA (RED)', async () => {
    const tokens = { obtener: async () => 'token-falso-de-prueba', invalidar() {} };
    const { crear } = await preparar([CREADO], { tokens, urlBase: 'http://127.0.0.1:9' });
    assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'RED' });
  });

  it('401 → renueva el token y reintenta; no gasta el reintento por fallo pasajero', async () => {
    const { crear } = await preparar([{ estado: 401, cuerpo: { error: 'unauthorized' } }, CAIDA, CREADO]);
    assert.equal((await crear()).estado, 'ENLACE_GENERADO');
    assert.equal(mc.estado.llamadasPago, 3);
    assert.equal(mc.estado.tokens.length, 2, 'pidió un token nuevo');
    assert.equal(mc.estado.pagos[1].autorizacion, `Bearer ${mc.estado.tokens[1]}`);
  });

  it('400 → ERROR_PASARELA sin reintentar, con alerta (es un error de nuestra solicitud)', async () => {
    const { crear, logs } = await preparar([{ estado: 400, cuerpo: { error: 'invalid_request' } }]);
    assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'HTTP_400' });
    assert.equal(mc.estado.llamadasPago, 1);
    assert.equal(logs.eventos().find((e) => e.evento === 'pago.error_pasarela').alerta, true);
  });

  it('si no hay token (credenciales rechazadas) → ERROR_PASARELA sin llamar a la pasarela', async () => {
    const tokens = {
      obtener: async () => {
        throw new ErrorToken('CREDENCIALES');
      },
      invalidar() {},
    };
    const { crear } = await preparar([CREADO], { tokens });
    assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'TOKEN_CREDENCIALES' });
    assert.equal(mc.estado.llamadasPago, 0);
  });

  describe('el enlace se verifica antes de redirigir a la persona', () => {
    for (const [nombre, urlFalsa] of [
      ['otro sitio', 'https://pagos-falsos.example/checkout/abc'],
      ['el mismo host con otro puerto', 'http://127.0.0.1:1/checkout/abc'],
      ['un subdominio engañoso', 'http://127.0.0.1.pagos-falsos.example/checkout/abc'],
      ['javascript:', 'javascript:alert(document.cookie)'],
    ]) {
      it(`payment_url de ${nombre} → ERROR_PASARELA (URL_NO_PERMITIDA) y alerta, sin reintentar`, async () => {
        const { crear, logs } = await preparar([(n, { cuerpo }) => ({ estado: 200, cuerpo: { status: 'CREATED', payment_url: urlFalsa, reference: cuerpo.reference } })]);
        assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'URL_NO_PERMITIDA' });
        assert.equal(mc.estado.llamadasPago, 1);
        const alerta = logs.eventos().find((e) => e.evento === 'pago.respuesta_invalida');
        assert.equal(alerta.alerta, true);
        assert.ok(!logs.texto().includes(urlFalsa), 'el enlace recibido no se escribe en el log');
      });
    }

    it('enlace de OTRA cotización (reference distinta) → ERROR_PASARELA', async () => {
      const { crear } = await preparar([(n, p) => ({ estado: 200, cuerpo: { ...CREADO(n, p).cuerpo, reference: 'otra-cotizacion' } })]);
      assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'REFERENCIA_DISTINTA' });
    });

    it('200 sin payment_url → ERROR_PASARELA (RESPUESTA_INVALIDA)', async () => {
      const { crear } = await preparar([{ estado: 200, cuerpo: { status: 'CREATED' } }]);
      assert.deepEqual(await crear(), { estado: 'ERROR_PASARELA', motivo: 'RESPUESTA_INVALIDA' });
    });
  });

  it('los logs nunca llevan el token ni el enlace de pago', async () => {
    const { crear, logs } = await preparar([{ estado: 401 }, CAIDA, CREADO]);
    const { urlPago } = await crear();
    const texto = logs.texto();
    for (const token of mc.estado.tokens) assert.ok(!texto.includes(token));
    assert.ok(!texto.includes(urlPago));
    assert.ok(logs.eventos().every((e) => !e.evento?.startsWith('pago.') || e.idCotizacion === ID));
  });

  it('con las reglas reales del mock: 422 en la 4.ª y 8.ª llamada, demora en la 3.ª, 6.ª y 9.ª', async () => {
    const { crear } = await preparar((n, p) => reglasPagoDelMock(n, p, { demoraMs: 50 }));
    const estados = [];
    for (let i = 0; i < 10; i++) estados.push((await crear()).estado);
    assert.deepEqual(estados, [
      'ENLACE_GENERADO',
      'ENLACE_GENERADO',
      'ENLACE_GENERADO', // 3.ª: con demora, pero dentro del tiempo máximo
      'RECHAZADO',
      'ENLACE_GENERADO',
      'ENLACE_GENERADO',
      'ENLACE_GENERADO',
      'RECHAZADO',
      'ENLACE_GENERADO',
      'ENLACE_GENERADO',
    ]);
    assert.equal(mc.estado.llamadasPago, 10, 'un 422 no se reintenta solo');
  });
});

describe('urlPagoPermitida', () => {
  const BASE = 'http://localhost:3001';
  for (const [valor, esperado] of [
    ['http://localhost:3001/checkout/AbC123', 'http://localhost:3001/checkout/AbC123'],
    ['https://localhost:3001/checkout/x', null], // otro esquema
    ['http://localhost:3002/checkout/x', null], // otro puerto
    ['http://localhost:3001.evil.example/checkout/x', null],
    ['http://localhost:3001@evil.example/checkout/x', null], // «usuario» localhost:3001 en evil.example
    ['http://usuario:clave@localhost:3001/checkout/x', null],
    ['javascript:alert(1)', null],
    ['data:text/html,<script>alert(1)</script>', null],
    ['/checkout/x', null], // relativa: no se adivina a dónde apunta
    ['', null],
    [undefined, null],
    [42, null],
    [`http://localhost:3001/${'a'.repeat(3000)}`, null],
  ]) {
    it(`${String(valor).slice(0, 60)} → ${esperado ?? 'rechazada'}`, () => {
      assert.equal(urlPagoPermitida(valor, BASE), esperado);
    });
  }
});
