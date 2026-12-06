/**
 * Endurecimiento del servidor propio (src/server/app.js): cabeceras de seguridad con CSP, respuestas de la
 * API sin caché, `Content-Type: application/json` obligatorio (415), campo trampa contra bots y límite de
 * peticiones por IP (429).
 *
 * El servicio de cotizaciones se reemplaza por uno «de mentira» que anota lo que le llega: así se comprueba
 * que lo que se rechaza aquí NUNCA llega a la lógica que llama a Marketing Cloud y a la pasarela. Ese
 * servicio valida con el mismo src/shared/validation.js que el real (esquema estricto).
 * Los flujos completos con Marketing Cloud simulado están en api.test.js.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { CAMPO_TRAMPA, crearApp, LIMITE_POR_IP, POLITICA_CSP } from '../../src/server/app.js';
import { CODIGOS } from '../../src/server/cotizaciones.js';
import { crearLogger } from '../../src/server/logger.js';
import { CAMPO_TRAMPA as CAMPO_TRAMPA_CLIENTE } from '../../src/client/servidor.js';
import { validarCotizacion } from '../../src/shared/validation.js';
import { capturaDeLogs } from './apoyo/mc-simulado.js';

const ORIGEN_WORDPRESS = 'http://127.0.0.1:9400';
const ID = '3f2b8c1e-0000-4000-8000-000000000000';
const TEXTO_DEL_BOT = 'compra-seguidores-baratos.example';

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
  utmSource: '',
  utmMedium: '',
  utmCampaign: '',
});

/** Levanta la app con un servicio que anota lo que recibe y responde como el real. */
async function levantar({ limitePorIp = { ventanaMs: 60_000, maximo: 1000 } } = {}) {
  const logs = capturaDeLogs();
  const logger = crearLogger({ destino: logs.destino, nivel: 'debug' });
  const recibidos = { crear: [], pagar: [] };
  const servicio = {
    async crear({ cuerpo, claveIdempotencia }) {
      recibidos.crear.push({ cuerpo, claveIdempotencia });
      const { valido, errores } = validarCotizacion(cuerpo);
      if (!valido) return { http: 400, cuerpo: { codigo: CODIGOS.ERROR_VALIDACION, errores } };
      return { http: 201, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion: ID, pago: { estado: 'RECHAZADO' } }, idCotizacion: ID };
    },
    async pagar({ idCotizacion, cuerpo }) {
      recibidos.pagar.push({ idCotizacion, cuerpo });
      return { http: 200, cuerpo: { codigo: CODIGOS.LEAD_GUARDADO, idCotizacion, pago: { estado: 'RECHAZADO' } }, idCotizacion };
    },
  };
  const app = crearApp({ servicio, logger, origenesPermitidos: new Set([ORIGEN_WORDPRESS]), limitePorIp });
  const servidor = await new Promise((resolver) => {
    const s = app.listen(0, '127.0.0.1', () => resolver(s));
  });
  return {
    url: `http://127.0.0.1:${servidor.address().port}`,
    logs,
    recibidos,
    async cerrar() {
      servidor.closeAllConnections();
      await new Promise((resolver) => servidor.close(resolver));
    },
  };
}

/** POST como el componente (o como un atacante, cambiando tipo, cuerpo o cabeceras). */
async function post(url, ruta, { cuerpo = FORMULARIO, tipo = 'application/json', crudo, cabeceras = {} } = {}) {
  const respuesta = await fetch(`${url}${ruta}`, {
    method: 'POST',
    headers: { ...(tipo ? { 'Content-Type': tipo } : {}), 'Idempotency-Key': randomUUID(), ...cabeceras },
    body: crudo ?? JSON.stringify(cuerpo),
  });
  return { http: respuesta.status, json: await respuesta.json().catch(() => null), cabeceras: respuesta.headers };
}

/** "default-src 'self';script-src 'self'" → Map { 'default-src' => ["'self'"], … } */
function leerCsp(cabecera) {
  return new Map(
    cabecera
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [nombre, ...valores] = d.split(/\s+/);
        return [nombre, valores];
      }),
  );
}

describe('endurecimiento del servidor propio', () => {
  let s;
  before(async () => {
    s = await levantar();
  });
  after(async () => {
    await s.cerrar();
  });

  describe('cabeceras de seguridad (helmet + CSP)', () => {
    it('la página demo lleva una CSP estricta: solo scripts de este servidor, sin inline ni eval', async () => {
      const r = await fetch(`${s.url}/`);
      assert.equal(r.status, 200);
      const csp = leerCsp(r.headers.get('content-security-policy'));
      assert.deepEqual(csp.get('default-src'), ["'self'"]);
      assert.deepEqual(csp.get('script-src'), ["'self'"]);
      assert.deepEqual(csp.get('script-src-attr'), ["'none'"], 'sin manejadores onclick=… en el HTML');
      assert.deepEqual(csp.get('object-src'), ["'none'"]);
      assert.deepEqual(csp.get('base-uri'), ["'self'"]);
      assert.deepEqual(csp.get('connect-src'), ["'self'"], 'el navegador solo habla con este servidor');
      for (const [directiva, valores] of csp) {
        assert.ok(!valores.includes("'unsafe-inline'"), `${directiva} no permite código en línea`);
        assert.ok(!valores.includes("'unsafe-eval'"), `${directiva} no permite eval`);
      }
    });

    it('las demás cabeceras de seguridad', async () => {
      const r = await fetch(`${s.url}/`);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('referrer-policy'), 'no-referrer', 'la URL (con UTM) no viaja a otros sitios');
      assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN', 'otro sitio no puede meter el formulario en un iframe');
      assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
      assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.match(r.headers.get('strict-transport-security'), /max-age=\d+/);
      assert.equal(r.headers.get('x-powered-by'), null);
    });

    it('las respuestas de la API también las llevan, y además no se guardan en caché', async () => {
      const { http, cabeceras } = await post(s.url, '/api/cotizaciones');
      assert.equal(http, 201);
      assert.equal(cabeceras.get('cache-control'), 'no-store', 'llevan el idCotizacion y el enlace de pago');
      assert.ok(cabeceras.get('content-security-policy'));
      assert.equal(cabeceras.get('x-content-type-options'), 'nosniff');
    });

    it('la CSP permite las fuentes que importa cada tema de marca (si no, la marca se vería mal)', async () => {
      const carpeta = path.join('public', 'themes');
      const temas = (await readdir(carpeta)).filter((f) => f.endsWith('.css'));
      assert.ok(temas.length >= 2);
      for (const tema of temas) {
        const css = await readFile(path.join(carpeta, tema), 'utf8');
        for (const [, url] of css.matchAll(/@import\s+url\(["']?([^"')]+)["']?\)/g)) {
          const origen = new URL(url).origin;
          assert.ok(POLITICA_CSP['style-src'].includes(origen), `${tema}: la CSP debe permitir ${origen} en style-src`);
          if (origen === 'https://fonts.googleapis.com') {
            assert.ok(POLITICA_CSP['font-src'].includes('https://fonts.gstatic.com'), 'Google Fonts sirve los archivos desde fonts.gstatic.com');
          }
        }
      }
    });

    it('las páginas no tienen scripts, estilos ni manejadores en línea (la CSP los bloquearía)', async () => {
      const paginas = (await readdir('public')).filter((f) => f.endsWith('.html'));
      assert.ok(paginas.length > 0);
      for (const pagina of paginas) {
        const html = await readFile(path.join('public', pagina), 'utf8');
        assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${pagina}: <script> en línea`);
        assert.doesNotMatch(html, /<style\b/i, `${pagina}: <style> en línea`);
        assert.doesNotMatch(html, /\sstyle\s*=/i, `${pagina}: atributo style`);
        assert.doesNotMatch(html, /\son[a-z]+\s*=/i, `${pagina}: manejador on…=`);
      }
    });
  });

  describe('Content-Type obligatorio: application/json (415)', () => {
    for (const [nombre, tipo, crudo] of [
      ['texto plano (lo que envía un formulario de otro sitio sin preflight)', 'text/plain', JSON.stringify(FORMULARIO)],
      ['formulario HTML (urlencoded)', 'application/x-www-form-urlencoded', 'nombres=Ana&correo=ana%40correo.com'],
      ['multipart', 'multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nb\r\n--x--'],
      ['sin Content-Type', null, JSON.stringify(FORMULARIO)],
    ]) {
      it(`rechaza ${nombre} → 415 sin llegar al servicio`, async () => {
        const antes = s.recibidos.crear.length;
        const { http, json } = await post(s.url, '/api/cotizaciones', { tipo, crudo });
        assert.equal(http, 415);
        assert.equal(json.codigo, CODIGOS.TIPO_NO_SOPORTADO);
        assert.equal(s.recibidos.crear.length, antes);
      });
    }

    it('el reintento de pago también exige JSON', async () => {
      const antes = s.recibidos.pagar.length;
      const { http, json } = await post(s.url, `/api/cotizaciones/${ID}/pago`, { tipo: 'text/plain', crudo: '{}' });
      assert.equal(http, 415);
      assert.equal(json.codigo, CODIGOS.TIPO_NO_SOPORTADO);
      assert.equal(s.recibidos.pagar.length, antes);
    });

    it('acepta application/json con charset', async () => {
      const { http } = await post(s.url, '/api/cotizaciones', { tipo: 'application/json; charset=utf-8' });
      assert.equal(http, 201);
    });

    it('una ruta desconocida de la API sigue respondiendo 404 (no 415)', async () => {
      const r = await fetch(`${s.url}/api/otra-cosa`, { method: 'POST' });
      assert.equal(r.status, 404);
    });
  });

  describe('campo trampa contra bots (honeypot)', () => {
    it('se llama igual en el componente y en el servidor', () => {
      assert.equal(CAMPO_TRAMPA, CAMPO_TRAMPA_CLIENTE);
    });

    it('vacío (una persona) → se quita antes de validar y el envío sigue normal', async () => {
      const { http, json } = await post(s.url, '/api/cotizaciones', { cuerpo: { ...FORMULARIO, [CAMPO_TRAMPA]: '' } });
      assert.equal(http, 201, 'el esquema estricto no lo ve como campo desconocido');
      assert.equal(json.codigo, CODIGOS.LEAD_GUARDADO);
      assert.equal(CAMPO_TRAMPA in s.recibidos.crear.at(-1).cuerpo, false);
    });

    it('sin el campo (p. ej. alguien que usa la API directamente) → envío normal', async () => {
      const { http } = await post(s.url, '/api/cotizaciones');
      assert.equal(http, 201);
    });

    for (const [nombre, valor] of [
      ['texto', TEXTO_DEL_BOT],
      ['solo espacios', '   '],
      ['un número', 1],
      ['null', null],
      ['un objeto', { a: 1 }],
    ]) {
      it(`lleno con ${nombre} (un bot) → 400 SOLICITUD_INVALIDA sin llegar al servicio`, async () => {
        const antes = s.recibidos.crear.length;
        const { http, json } = await post(s.url, '/api/cotizaciones', { cuerpo: { ...FORMULARIO, [CAMPO_TRAMPA]: valor } });
        assert.equal(http, 400);
        assert.deepEqual(json, { codigo: CODIGOS.SOLICITUD_INVALIDA });
        assert.equal(s.recibidos.crear.length, antes, 'no se llama a Marketing Cloud');
      });
    }

    it('queda registrado como posible bot, sin lo que escribió', () => {
      const eventos = s.logs.eventos().filter((e) => e.evento === 'bot.campo_trampa');
      assert.ok(eventos.length >= 5);
      assert.ok(!s.logs.texto().includes(TEXTO_DEL_BOT));
    });
  });

  describe('logs', () => {
    it('ni datos personales ni la IP de quien envía', () => {
      const texto = s.logs.texto();
      assert.ok(s.logs.lineas.length > 10, 'hay registros que revisar');
      for (const dato of ['1010101010', 'ana.perez@correo.com', '3001234567', 'Ana María', '127.0.0.1']) {
        assert.ok(!texto.includes(dato), `un log contiene un dato prohibido (${dato.slice(0, 3)}…)`);
      }
    });
  });
});

describe('límite de peticiones por IP (429)', () => {
  const LIMITE = 3;
  let s;
  before(async () => {
    s = await levantar({ limitePorIp: { ventanaMs: 60_000, maximo: LIMITE } });
  });
  after(async () => {
    await s.cerrar();
  });

  it('el límite real es razonable para una persona y frena una ráfaga', () => {
    assert.ok(LIMITE_POR_IP.maximo >= 10 && LIMITE_POR_IP.maximo <= 60, 'entre 10 y 60 peticiones');
    assert.ok(LIMITE_POR_IP.ventanaMs >= 60_000, 'por ventana de al menos un minuto');
  });

  it('los preflight CORS (OPTIONS) no cuentan', async () => {
    for (let i = 0; i < LIMITE + 2; i++) {
      const r = await fetch(`${s.url}/api/cotizaciones`, {
        method: 'OPTIONS',
        headers: { Origin: ORIGEN_WORDPRESS, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,idempotency-key' },
      });
      assert.equal(r.status, 204);
    }
  });

  it(`hasta ${LIMITE} peticiones pasan; la siguiente → 429 con Retry-After, sin llegar al servicio`, async () => {
    for (let i = 0; i < LIMITE - 1; i++) {
      const { http } = await post(s.url, '/api/cotizaciones');
      assert.equal(http, 201, `petición ${i + 1}`);
    }
    // Crear y reintentar el pago comparten el contador.
    const pago = await post(s.url, `/api/cotizaciones/${ID}/pago`, { cuerpo: {} });
    assert.equal(pago.http, 200, `petición ${LIMITE}`);
    assert.match(pago.cabeceras.get('ratelimit'), /r=0/, 'avisa cuántas quedan (cabeceras estándar RateLimit)');

    const antes = s.recibidos.crear.length;
    const { http, json, cabeceras } = await post(s.url, '/api/cotizaciones');
    assert.equal(http, 429);
    assert.equal(json.codigo, CODIGOS.DEMASIADAS_SOLICITUDES);
    assert.ok(Number(cabeceras.get('retry-after')) > 0, 'dice en cuántos segundos reintentar');
    assert.equal(s.recibidos.crear.length, antes, 'no se llama a Marketing Cloud');
  });

  it('el reintento de pago también queda limitado', async () => {
    const { http } = await post(s.url, `/api/cotizaciones/${ID}/pago`, { cuerpo: {} });
    assert.equal(http, 429);
  });

  it('cambiar X-Forwarded-For no sirve para saltarse el límite', async () => {
    const { http } = await post(s.url, '/api/cotizaciones', { cabeceras: { 'X-Forwarded-For': '203.0.113.7' } });
    assert.equal(http, 429);
  });

  it('las páginas y archivos del componente no cuentan (solo la API)', async () => {
    const r = await fetch(`${s.url}/src/client/cotizador-hogar.js`);
    assert.equal(r.status, 200);
  });

  it('se registra como alerta, sin la IP', () => {
    assert.ok(s.logs.eventos().some((e) => e.evento === 'limite.excedido' && e.ruta === '/api/cotizaciones'));
    assert.ok(!s.logs.texto().includes('127.0.0.1'));
    assert.ok(!s.logs.texto().includes('203.0.113.7'));
  });
});
