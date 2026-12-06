/**
 * Pruebas del gestor de token: caché hasta expires_in − 60 s, una sola renovación aunque lleguen varias
 * peticiones a la vez, invalidación tras un 401 y credenciales que nunca llegan a los logs.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { crearGestorToken, ErrorToken } from '../../src/server/token.js';
import { crearLogger } from '../../src/server/logger.js';
import { CREDENCIALES_PRUEBA, capturaDeLogs, iniciarMCSimulado } from './apoyo/mc-simulado.js';

describe('gestor de token de Marketing Cloud', () => {
  let mc;
  let logs;
  let ahora;

  before(async () => {
    mc = await iniciarMCSimulado({ expiresIn: 1200 });
  });
  after(() => mc.cerrar());
  beforeEach(() => {
    mc.estado.llamadasToken = 0;
    mc.estado.tokens.length = 0;
    logs = capturaDeLogs();
    ahora = 0;
  });

  const gestor = (credenciales = CREDENCIALES_PRUEBA) =>
    crearGestorToken({
      urlBase: mc.url,
      clientId: credenciales.id,
      clientSecret: credenciales.secreto,
      timeoutMs: 2000,
      logger: crearLogger({ destino: logs.destino }),
      reloj: () => ahora,
    });

  it('pide el token una vez y lo reutiliza', async () => {
    const tokens = gestor();
    const t1 = await tokens.obtener();
    const t2 = await tokens.obtener();
    assert.equal(t1, t2);
    assert.equal(mc.estado.llamadasToken, 1);
  });

  it('si llegan varias peticiones a la vez, hace UNA sola renovación', async () => {
    const tokens = gestor();
    const resultado = await Promise.all(Array.from({ length: 8 }, () => tokens.obtener()));
    assert.equal(new Set(resultado).size, 1);
    assert.equal(mc.estado.llamadasToken, 1);
  });

  it('lo renueva antes de vencer: a los expires_in − 60 s (1140 s de 1200)', async () => {
    const tokens = gestor();
    const t1 = await tokens.obtener();
    ahora = 1139_999;
    assert.equal(await tokens.obtener(), t1);
    ahora = 1140_000;
    assert.notEqual(await tokens.obtener(), t1);
    assert.equal(mc.estado.llamadasToken, 2);
  });

  it('invalidar (tras un 401) obliga a pedir otro', async () => {
    const tokens = gestor();
    const t1 = await tokens.obtener();
    tokens.invalidar(t1);
    const t2 = await tokens.obtener();
    assert.notEqual(t2, t1);
    assert.equal(mc.estado.llamadasToken, 2);
  });

  it('un 401 tardío con un token viejo no descarta el token nuevo', async () => {
    const tokens = gestor();
    const t1 = await tokens.obtener();
    tokens.invalidar(t1);
    const t2 = await tokens.obtener();
    tokens.invalidar(t1); // llega tarde otra respuesta 401 que usó t1
    assert.equal(await tokens.obtener(), t2);
    assert.equal(mc.estado.llamadasToken, 2);
  });

  it('credenciales incorrectas → ErrorToken CREDENCIALES (no transitorio), sin secretos en los logs', async () => {
    const tokens = gestor({ id: CREDENCIALES_PRUEBA.id, secreto: 'secreto-equivocado-xyz' });
    await assert.rejects(tokens.obtener(), (error) => error instanceof ErrorToken && error.motivo === 'CREDENCIALES' && !error.transitorio);
    assert.doesNotMatch(logs.texto(), /secreto-equivocado-xyz|cliente-de-prueba/);
  });

  it('Marketing Cloud caído → ErrorToken RED (transitorio)', async () => {
    const caido = await iniciarMCSimulado();
    const url = caido.url;
    await caido.cerrar();
    const tokens = crearGestorToken({ urlBase: url, clientId: 'x', clientSecret: 'y', timeoutMs: 500, logger: crearLogger({ destino: logs.destino }) });
    await assert.rejects(tokens.obtener(), (error) => error instanceof ErrorToken && error.motivo === 'RED' && error.transitorio);
  });

  it('el token nunca aparece en los logs', async () => {
    const tokens = gestor();
    const token = await tokens.obtener();
    tokens.invalidar(token);
    await tokens.obtener();
    assert.ok(logs.lineas.length >= 2);
    for (const t of mc.estado.tokens) assert.ok(!logs.texto().includes(t));
    assert.doesNotMatch(logs.texto(), new RegExp(CREDENCIALES_PRUEBA.secreto));
  });
});
