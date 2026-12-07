/**
 * Pruebas de la configuración: el servidor no arranca si falta algo, dice QUÉ variable falla y nunca
 * muestra los valores (pueden ser credenciales).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';

import { cargarConfiguracion, ErrorConfiguracion, VARIABLES_OBLIGATORIAS } from '../../src/server/config.js';

const LLAVE = Buffer.alloc(32, 7).toString('base64');
const SECRETO = 'secreto-que-no-debe-aparecer';

const ENTORNO = Object.freeze({
  MC_BASE_URL: 'http://localhost:3001/',
  MC_CLIENT_ID: 'id-de-prueba',
  MC_CLIENT_SECRET: SECRETO,
  MC_DE_KEY: 'LEADS_HOGAR',
  PAY_BASE_URL: 'http://localhost:3001',
  PORT: '3000',
  ALLOWED_ORIGINS: 'http://localhost:3000, http://127.0.0.1:9400',
  MC_TIMEOUT_MS: '10000',
  PAY_TIMEOUT_MS: '15000',
  PAYMENT_AMOUNT: '19900',
  PAYMENT_CURRENCY: 'COP',
  OUTBOX_ENCRYPTION_KEY: LLAVE,
});

function problemasDe(entorno) {
  try {
    cargarConfiguracion(entorno);
  } catch (error) {
    assert.ok(error instanceof ErrorConfiguracion);
    return error;
  }
  assert.fail('se esperaba un ErrorConfiguracion');
}

describe('configuración del servidor', () => {
  it('lee y normaliza un .env completo', () => {
    const config = cargarConfiguracion(ENTORNO);
    assert.equal(config.puerto, 3000);
    assert.equal(config.marketingCloud.urlBase, 'http://localhost:3001');
    assert.equal(config.marketingCloud.claveDE, 'LEADS_HOGAR');
    assert.equal(config.marketingCloud.timeoutMs, 10_000);
    assert.equal(config.marketingCloud.clientSecret, SECRETO);
    assert.deepEqual([...config.origenesPermitidos], ['http://localhost:3000', 'http://127.0.0.1:9400']);
    assert.deepEqual({ ...config.pago }, { urlBase: 'http://localhost:3001', timeoutMs: 15_000, monto: 19_900, moneda: 'COP' });
    assert.equal(config.llaveCifrado.length, 32);
  });

  it('las credenciales no aparecen si alguien imprime o serializa la configuración', () => {
    const config = cargarConfiguracion(ENTORNO);
    for (const texto of [JSON.stringify(config), inspect(config, { depth: 5 }), String(config.marketingCloud)]) {
      assert.doesNotMatch(texto, new RegExp(SECRETO));
      assert.doesNotMatch(texto, /id-de-prueba/);
      assert.doesNotMatch(texto, new RegExp(LLAVE.slice(0, 10).replace(/[+/]/g, '\\$&')));
    }
  });

  it('usa valores por defecto para puerto, tiempos máximos y pago', () => {
    const { PORT, MC_TIMEOUT_MS, PAY_TIMEOUT_MS, PAYMENT_AMOUNT, PAYMENT_CURRENCY, ...minimo } = ENTORNO;
    const config = cargarConfiguracion(minimo);
    assert.equal(config.puerto, 3000);
    assert.equal(config.marketingCloud.timeoutMs, 10_000);
    assert.equal(config.pago.timeoutMs, 15_000);
    assert.equal(config.pago.monto, 19_900);
    assert.equal(config.pago.moneda, 'COP');
  });

  it('si faltan variables, no arranca y las nombra todas, sin mostrar ningún valor', () => {
    const error = problemasDe({ MC_CLIENT_SECRET: SECRETO });
    for (const nombre of VARIABLES_OBLIGATORIAS.filter((n) => n !== 'MC_CLIENT_SECRET')) {
      assert.match(error.message, new RegExp(nombre));
    }
    assert.doesNotMatch(error.message, new RegExp(SECRETO));
  });

  it('una variable con solo espacios cuenta como faltante', () => {
    assert.match(problemasDe({ ...ENTORNO, MC_CLIENT_ID: '   ' }).message, /MC_CLIENT_ID/);
  });

  for (const [nombre, valor] of [
    ['MC_BASE_URL', 'ftp://localhost'],
    ['MC_BASE_URL', 'http://usuario:clave@localhost:3001'],
    ['PAY_BASE_URL', 'no es una url'],
    ['MC_DE_KEY', 'LEADS_HOGAR/../otra'],
    ['ALLOWED_ORIGINS', 'http://localhost:3000/ruta'],
    ['ALLOWED_ORIGINS', '*'],
    ['OUTBOX_ENCRYPTION_KEY', Buffer.alloc(16).toString('base64')],
    ['OUTBOX_ENCRYPTION_KEY', 'esto no es base64!'],
    ['PORT', '70000'],
    ['MC_TIMEOUT_MS', '10s'],
    ['PAYMENT_AMOUNT', '-5'],
    ['PAYMENT_CURRENCY', 'pesos'],
  ]) {
    it(`rechaza ${nombre} inválida y la nombra sin repetir su valor`, () => {
      const error = problemasDe({ ...ENTORNO, [nombre]: valor });
      assert.match(error.message, new RegExp(nombre));
      assert.ok(!error.message.includes(valor), 'el mensaje no debe incluir el valor recibido');
    });
  }
});
