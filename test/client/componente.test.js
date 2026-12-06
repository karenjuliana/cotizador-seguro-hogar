/**
 * Pruebas del componente <cotizador-hogar> y de sus tokens (sin navegador: lo que se puede probar en Node).
 *  - Los estilos no tienen colores, fuentes ni medidas fijas: todo sale de variables --ch-….
 *  - Cada marca define todas las variables que usa el componente y cumple el contraste WCAG AA.
 *  - El contrato con el servidor se traduce bien a estados de pantalla.
 *  - La plantilla escapa el texto dinámico.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESTILOS } from '../../src/client/estilos.js';
import { escapar, plantilla } from '../../src/client/plantilla.js';
import { formatearPesos } from '../../src/client/formato.js';
import { ESTADOS, interpretarRespuesta, nuevaClaveIdempotencia, urlReintentoPago } from '../../src/client/servidor.js';
import { construirTemas, marcasConTokens } from '../../scripts/build-tokens.js';
import { contraste, hexARgb } from '../../scripts/contraste.js';
import { IDS_MARCA } from '../../src/shared/marcas.js';

// `urlDePagoSegura` resuelve rutas relativas contra la página; en Node se simula su dirección.
globalThis.document ??= { baseURI: 'http://localhost:8080/' };

/** CSS del componente sin comentarios ni el bloque de excepción (patrón «solo para lectores»). */
function cssRevisable() {
  return ESTILOS.replace(/\/\* excepción-inicio[\s\S]*?excepción-fin \*\//g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('estilos del componente: nada quemado', () => {
  const css = cssRevisable();

  test('no hay colores fijos (hex, rgb, hsl ni nombres de color)', () => {
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i);
    assert.doesNotMatch(css, /\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i);
    assert.doesNotMatch(css, /:\s*[^;{}]*\b(white|black|red|green|blue|gray|grey|yellow|purple|orange|pink)\b/i);
  });

  test('no hay medidas ni tiempos fijos (px, rem, em, vh, ms, s…)', () => {
    const medidas = css.match(/(?<![\w-])\d*\.?\d+(px|rem|em|ex|ch|vh|vw|vmin|vmax|pt|cm|mm|ms|s)\b/g);
    assert.equal(medidas, null, `medidas fijas encontradas: ${medidas}`);
  });

  test('fuentes, pesos e interlineados salen de variables', () => {
    for (const propiedad of ['font-family', 'font-size', 'font-weight', 'line-height']) {
      const valores = [...css.matchAll(new RegExp(`${propiedad}:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
      for (const valor of valores) assert.match(valor, /^(var\(--ch-|inherit)/, `${propiedad}: ${valor}`);
    }
  });

  test('el componente solo usa tokens semánticos, nunca la paleta', () => {
    assert.doesNotMatch(ESTILOS, /--ch-paleta-/);
  });
});

describe('temas de marca (tokens → CSS)', () => {
  test('cada marca se construye, define todo lo que usa el componente y cumple WCAG AA', async () => {
    const salida = await mkdtemp(path.join(tmpdir(), 'temas-'));
    try {
      const resultados = await construirTemas({ salida });
      assert.ok(resultados.length >= 2, 'se esperan al menos dos marcas');
      for (const { marca, archivo, problemas } of resultados) {
        assert.deepEqual(problemas, [], `problemas en ${marca}`);
        const css = await readFile(archivo, 'utf8');
        assert.ok(css.includes(`cotizador-hogar[marca="${marca}"] {`), `${marca}: falta el selector de la marca`);
        assert.match(css, /^@import url\("https:\/\//m, `${marca}: falta importar la fuente`);
        assert.match(css, /--ch-color-accion-primario: var\(--ch-paleta-/, `${marca}: los semánticos deben apuntar a la paleta`);
      }
    } finally {
      await rm(salida, { recursive: true, force: true });
    }
  });

  test('las dos marcas se ven distintas (color de acción y radio de botón)', async () => {
    const salida = await mkdtemp(path.join(tmpdir(), 'temas-'));
    try {
      const [a, b] = await construirTemas({ salida, marcas: ['seguros-bolivar', 'jelpit'] });
      assert.notEqual(a.valores.get('color-accion-primario'), b.valores.get('color-accion-primario'));
      assert.notEqual(a.valores.get('radio-boton'), b.valores.get('radio-boton'));
    } finally {
      await rm(salida, { recursive: true, force: true });
    }
  });

  test('cada marca de src/shared/marcas.js tiene su archivo de tokens', async () => {
    const conTokens = await marcasConTokens();
    for (const id of IDS_MARCA) assert.ok(conTokens.includes(id), `falta tokens/${id}.json`);
  });

  test('los temas generados están en public/themes (npm run build:tokens)', async () => {
    for (const id of IDS_MARCA) await access(path.join('public', 'themes', `${id}.css`));
  });

  test('cálculo de contraste', () => {
    assert.equal(Math.round(contraste('#000000', '#FFFFFF')), 21);
    assert.equal(contraste('#016D38', '#016D38'), 1);
    assert.deepEqual(hexARgb('#abc'), [170, 187, 204]);
    assert.equal(contraste('rgb(0,0,0)', '#fff'), null);
  });
});

describe('contrato con el servidor → estado de pantalla', () => {
  const id = '3f2b8c1e-0000-4000-8000-000000000000';
  const casos = [
    [{ http: 200, json: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'ENLACE_GENERADO', urlPago: 'http://localhost:3001/checkout/abc' } } }, ESTADOS.EXITO],
    [{ http: 200, json: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'RECHAZADO' } } }, ESTADOS.PAGO_RECHAZADO],
    [{ http: 200, json: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'ERROR_PASARELA' } } }, ESTADOS.PASARELA_NO_RESPONDE],
    [{ http: 202, json: { codigo: 'LEAD_EN_COLA', idCotizacion: id } }, ESTADOS.REGISTRO_DEMORADO],
    [{ http: 422, json: { codigo: 'LEAD_EN_REVISION', idCotizacion: id } }, ESTADOS.EN_REVISION],
    [{ http: 400, json: { codigo: 'ERROR_VALIDACION', errores: { correo: { codigo: 'FORMATO', mensaje: 'x' } } } }, ESTADOS.ERROR],
    [{ http: 0, json: null }, ESTADOS.ERROR_CONEXION],
    [{ http: 500, json: { error: 'interno' } }, ESTADOS.ERROR_CONEXION],
    [{ http: 429, json: null }, ESTADOS.ERROR_CONEXION],
  ];
  for (const [respuesta, esperado] of casos) {
    test(`${respuesta.http} ${respuesta.json?.codigo ?? 'sin código'}${respuesta.json?.pago ? ` / ${respuesta.json.pago.estado}` : ''} → ${esperado}`, () => {
      assert.equal(interpretarRespuesta(respuesta).estado, esperado);
    });
  }

  test('los errores del servidor llegan como mensaje por campo', () => {
    const r = interpretarRespuesta({ http: 400, json: { codigo: 'ERROR_VALIDACION', errores: { correo: { mensaje: 'Revisa tu correo.' }, celular: 'Revisa tu celular.' } } });
    assert.deepEqual(r.errores, { correo: 'Revisa tu correo.', celular: 'Revisa tu celular.' });
  });

  test('nunca redirige a un enlace que no sea http(s)', () => {
    for (const urlPago of ['javascript:alert(1)', 'data:text/html,hola', '', 42]) {
      const r = interpretarRespuesta({ http: 200, json: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'ENLACE_GENERADO', urlPago } } });
      assert.equal(r.estado, ESTADOS.PASARELA_NO_RESPONDE, String(urlPago));
    }
  });

  test('429 se distingue para mostrar «espera un momento»', () => {
    assert.equal(interpretarRespuesta({ http: 429, json: null }).motivo, 'limite');
  });

  test('clave de idempotencia: UUID v4 distinto en cada envío', () => {
    const a = nuevaClaveIdempotencia();
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.notEqual(a, nuevaClaveIdempotencia());
  });

  test('URL de reintento de pago', () => {
    assert.equal(urlReintentoPago('/api/cotizaciones/', 'a/b'), '/api/cotizaciones/a%2Fb/pago');
  });
});

describe('plantilla y formato', () => {
  test('escapa el texto dinámico y no acepta enlaces que no sean http(s)', () => {
    const html = plantilla({
      marca: { id: 'demo', nombre: '<img src=x onerror=alert(1)>', politicaDatos: { url: 'javascript:alert(1)' } },
      textoLegal: '"><script>alert(1)</script>',
      tiposDocumento: ['CC'],
      ciudades: [{ nombre: 'Bogotá D.C.' }],
      valorMinimo: 50_000_000,
      valorMaximo: 3_000_000_000,
      utm: { utmSource: '"><b>', utmMedium: '', utmCampaign: '' },
    });
    assert.ok(!html.includes('<img'), 'no debe haber <img> sin escapar');
    assert.ok(!html.includes('<script>'), 'no debe haber <script> sin escapar');
    assert.ok(!html.includes('javascript:'), 'el enlace inseguro se reemplaza por #');
    assert.ok(!html.includes('"><b>'), 'el UTM se escapa');
  });

  test('la casilla de autorización empieza desmarcada', () => {
    const html = plantilla({
      marca: { id: 'demo', nombre: 'Demo', politicaDatos: { url: 'https://example.com/politica' } },
      textoLegal: 'Autorizo…',
      tiposDocumento: ['CC'],
      ciudades: [],
      valorMinimo: 1,
      valorMaximo: 2,
      utm: { utmSource: '', utmMedium: '', utmCampaign: '' },
    });
    const casilla = html.match(/<input type="checkbox"[^>]*>/)[0];
    assert.ok(!/\bchecked\b/.test(casilla));
  });

  test('formato de pesos colombianos', () => {
    assert.equal(formatearPesos(50_000_000), '$50.000.000');
    assert.equal(formatearPesos(3_000_000_000), '$3.000.000.000');
    assert.equal(escapar(`<a href="x">'`), '&lt;a href=&quot;x&quot;&gt;&#39;');
  });
});
