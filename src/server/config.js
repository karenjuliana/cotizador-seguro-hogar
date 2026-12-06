/**
 * Configuración del servidor propio, leída de variables de entorno (archivo `.env`, que nunca se sube).
 *
 * Si falta una variable obligatoria o tiene un formato inválido, el servidor NO arranca y dice cuál es el
 * problema, nombrando la variable pero nunca su valor (puede ser una credencial).
 *
 * Las credenciales y la llave de cifrado quedan como propiedades no enumerables: si alguien llegara a
 * imprimir o serializar la configuración por error (`console.log`, `JSON.stringify`, un log), no aparecen.
 */

export class ErrorConfiguracion extends Error {
  /** @param {string[]} problemas un texto por variable, sin valores */
  constructor(problemas) {
    super(`El servidor no puede arrancar. Revisa el archivo .env:\n${problemas.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'ErrorConfiguracion';
    this.problemas = problemas;
  }
}

/** Variables sin las que el servidor no puede funcionar (no tienen un valor por defecto razonable). */
export const VARIABLES_OBLIGATORIAS = Object.freeze([
  'MC_BASE_URL',
  'MC_CLIENT_ID',
  'MC_CLIENT_SECRET',
  'MC_DE_KEY',
  'PAY_BASE_URL',
  'ALLOWED_ORIGINS',
  'OUTBOX_ENCRYPTION_KEY',
]);

/** Variables opcionales y su valor por defecto. */
export const VALORES_POR_DEFECTO = Object.freeze({
  PORT: 3000,
  /** Cada llamada a Marketing Cloud (token o fila). */
  MC_TIMEOUT_MS: 10_000,
  /** La pasarela simulada tarda hasta 8 s a propósito: el tiempo máximo debe superarlo. */
  PAY_TIMEOUT_MS: 15_000,
  PAYMENT_AMOUNT: 19_900,
  PAYMENT_CURRENCY: 'COP',
});

/** El External Key va dentro de la URL: solo letras, números, guion y guion bajo. */
const PATRON_CLAVE_DE = /^[A-Za-z0-9_-]{1,100}$/;
const PATRON_BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const PATRON_MONEDA = /^[A-Z]{3}$/;

/**
 * Lee y valida la configuración.
 * @param {Record<string, string | undefined>} entorno normalmente `process.env`
 * @throws {ErrorConfiguracion} con la lista de variables que faltan o son inválidas
 */
export function cargarConfiguracion(entorno) {
  /** @type {string[]} */
  const problemas = [];
  const texto = (nombre) => (typeof entorno[nombre] === 'string' ? entorno[nombre].trim() : '');

  const faltantes = VARIABLES_OBLIGATORIAS.filter((nombre) => texto(nombre) === '');
  if (faltantes.length > 0) problemas.push(`Faltan variables obligatorias: ${faltantes.join(', ')}.`);

  /** URL base http(s), sin usuario ni contraseña, sin `/` final. */
  function url(nombre) {
    const valor = texto(nombre);
    if (valor === '') return null;
    try {
      const u = new URL(valor);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
      if (u.username || u.password || u.search || u.hash) throw new Error();
      return `${u.origin}${u.pathname}`.replace(/\/+$/u, '');
    } catch {
      problemas.push(`${nombre} debe ser una URL http(s) sin usuario, contraseña ni parámetros.`);
      return null;
    }
  }

  /** Entero opcional dentro de un rango; si no viene, el valor por defecto. */
  function entero(nombre, minimo, maximo) {
    const valor = texto(nombre);
    if (valor === '') return VALORES_POR_DEFECTO[nombre];
    const numero = Number(valor);
    if (!/^\d+$/u.test(valor) || numero < minimo || numero > maximo) {
      problemas.push(`${nombre} debe ser un número entero entre ${minimo} y ${maximo}.`);
      return null;
    }
    return numero;
  }

  const mcUrlBase = url('MC_BASE_URL');
  const pagoUrlBase = url('PAY_BASE_URL');

  const claveDE = texto('MC_DE_KEY');
  if (claveDE !== '' && !PATRON_CLAVE_DE.test(claveDE)) {
    problemas.push('MC_DE_KEY solo puede tener letras, números, guion y guion bajo.');
  }

  const origenes = new Set();
  for (const origen of texto('ALLOWED_ORIGINS').split(',').map((o) => o.trim()).filter(Boolean)) {
    try {
      const u = new URL(origen);
      // Un origen es esquema + host + puerto: sin ruta, parámetros ni barra final.
      if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin !== origen) throw new Error();
      origenes.add(u.origin);
    } catch {
      problemas.push('ALLOWED_ORIGINS debe ser una lista separada por comas de orígenes como http://localhost:3000 (sin ruta ni barra final).');
      break;
    }
  }

  let llaveCifrado = null;
  const llaveTexto = texto('OUTBOX_ENCRYPTION_KEY');
  if (llaveTexto !== '') {
    const llave = PATRON_BASE64.test(llaveTexto) ? Buffer.from(llaveTexto, 'base64') : Buffer.alloc(0);
    if (llave.length === 32) {
      llaveCifrado = llave;
    } else {
      problemas.push(
        'OUTBOX_ENCRYPTION_KEY debe ser una llave de 32 bytes en base64. Genérala con: ' +
          `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`,
      );
    }
  }

  const puerto = entero('PORT', 1, 65_535);
  const mcTimeoutMs = entero('MC_TIMEOUT_MS', 100, 120_000);
  const pagoTimeoutMs = entero('PAY_TIMEOUT_MS', 100, 120_000);
  const monto = entero('PAYMENT_AMOUNT', 1, 1_000_000_000);

  const moneda = texto('PAYMENT_CURRENCY') || VALORES_POR_DEFECTO.PAYMENT_CURRENCY;
  if (!PATRON_MONEDA.test(moneda)) problemas.push('PAYMENT_CURRENCY debe ser un código de moneda de 3 letras, p. ej. COP.');

  if (problemas.length > 0) throw new ErrorConfiguracion(problemas);

  const marketingCloud = { urlBase: mcUrlBase, claveDE, timeoutMs: mcTimeoutMs };
  oculta(marketingCloud, 'clientId', texto('MC_CLIENT_ID'));
  oculta(marketingCloud, 'clientSecret', texto('MC_CLIENT_SECRET'));

  const config = {
    puerto,
    origenesPermitidos: origenes,
    marketingCloud: Object.freeze(marketingCloud),
    pago: Object.freeze({ urlBase: pagoUrlBase, timeoutMs: pagoTimeoutMs, monto, moneda }),
  };
  oculta(config, 'llaveCifrado', llaveCifrado);
  return Object.freeze(config);
}

/** Propiedad de solo lectura que no aparece al serializar ni al imprimir el objeto. */
function oculta(objeto, nombre, valor) {
  Object.defineProperty(objeto, nombre, { value: valor, enumerable: false, writable: false });
}
