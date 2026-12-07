/**
 * Marketing Cloud y pasarela simulados para las pruebas del servidor: un servidor HTTP local en un puerto
 * libre que imita las reglas del mock de la prueba (contador por ruta, también para las llamadas que fallan):
 *
 *   POST /v2/token                               credenciales correctas → 200 con token; si no, 401
 *   POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset (por defecto, `reglasDelMock`):
 *     sin Bearer → 401 · llamada 5, 10, 15… → 401 Token expired · falta keys/Correo/AutorizacionDatos → 400
 *     · llamada 7, 17, 27… → 503 · resto → 200
 *   POST /payment-links (por defecto, `reglasPagoDelMock`):
 *     sin Bearer → 401 · falta amount o reference → 400 · llamada terminada en 4 u 8 → 422
 *     · terminada en 3, 6 o 9 → 200 con demora · resto → 200 con payment_url
 *   GET /checkout/:id                            → 200 (checkout simulado)
 *
 * Cada prueba puede reemplazar la regla del rowset (`rowset: (n, peticion) => respuesta`) o la de la
 * pasarela (`pago: (n, peticion) => respuesta`) para forzar un caso (siempre 503, una demora, etc.). Así
 * las pruebas no dependen de Mockoon ni de credenciales reales.
 */
import { createServer } from 'node:http';

export const CREDENCIALES_PRUEBA = Object.freeze({ id: 'cliente-de-prueba', secreto: 'secreto-de-prueba-123' });

/**
 * @typedef {{ estado: number, cuerpo?: unknown, demoraMs?: number }} RespuestaSimulada
 * @typedef {{ autorizacion: string | undefined, cuerpo: any, base: string }} PeticionRecibida
 *   base: URL del propio simulador (para armar el payment_url como lo hace el mock)
 */

/** Las mismas reglas, en el mismo orden de prioridad, que el mock de la prueba. */
export function reglasDelMock(n, { autorizacion, cuerpo }) {
  if (!/^Bearer .+/u.test(autorizacion ?? '')) return { estado: 401, cuerpo: { errorcode: 0, message: 'Not Authorized' } };
  if (n % 5 === 0) return { estado: 401, cuerpo: { errorcode: 0, message: 'Token expired. Request a new access token.' } };
  const fila = Array.isArray(cuerpo) ? cuerpo[0] : undefined;
  if (!fila?.keys || !fila?.values?.Correo || fila?.values?.AutorizacionDatos == null) {
    return { estado: 400, cuerpo: { message: 'Unable to save rows for data extension ID LEADS_HOGAR', errorcode: 10006 } };
  }
  if (n % 10 === 7) return { estado: 503, cuerpo: { message: 'Service Unavailable. Please retry later.', errorcode: 503 } };
  return { estado: 200, cuerpo: { requestId: `req-${n}`, rowsAffected: 1, message: 'Row saved (upsert) in LEADS_HOGAR' } };
}

/** Demora del mock en las llamadas 3, 6, 9, 13… (en las pruebas se acorta). */
export const DEMORA_PAGO_MOCK_MS = 8000;

/**
 * Las mismas reglas, en el mismo orden de prioridad, que la ruta de pago del mock.
 * @param {number} n número de llamada a la ruta
 * @param {PeticionRecibida} peticion
 * @param {{ demoraMs?: number }} [opciones] demora de las llamadas «lentas»
 */
export function reglasPagoDelMock(n, { autorizacion, cuerpo, base }, { demoraMs = DEMORA_PAGO_MOCK_MS } = {}) {
  if (!/^Bearer .+/u.test(autorizacion ?? '')) return { estado: 401, cuerpo: { error: 'unauthorized' } };
  if (cuerpo?.amount == null || cuerpo?.reference == null) {
    return { estado: 400, cuerpo: { error: 'invalid_request', message: 'amount, currency y reference son obligatorios' } };
  }
  if (/[48]$/u.test(String(n))) return { estado: 422, cuerpo: { status: 'REJECTED', message: 'La pasarela rechazó la solicitud de pago.' } };
  const creado = { status: 'CREATED', payment_url: `${base}/checkout/chk${String(n).padStart(9, '0')}`, reference: cuerpo.reference, expires_in: 900 };
  if (/[369]$/u.test(String(n))) return { estado: 200, cuerpo: creado, demoraMs };
  return { estado: 200, cuerpo: creado };
}

/**
 * @param {object} [opciones]
 * @param {(n: number, peticion: PeticionRecibida) => RespuestaSimulada} [opciones.rowset]
 * @param {(n: number, peticion: PeticionRecibida) => RespuestaSimulada} [opciones.pago]
 * @param {number} [opciones.expiresIn] segundos de vida del token (1200 en el mock)
 */
export async function iniciarMCSimulado({ rowset = reglasDelMock, pago = reglasPagoDelMock, expiresIn = 1200 } = {}) {
  const estado = {
    llamadasToken: 0,
    llamadasRowset: 0,
    llamadasPago: 0,
    /** Tokens emitidos, en orden. */
    tokens: [],
    /** Cuerpos recibidos en el rowset (con su cabecera Authorization), en orden. */
    filas: [],
    /** Cuerpos recibidos en /payment-links (con su cabecera Authorization), en orden. */
    pagos: [],
    /** Regla vigente del rowset (se puede cambiar a mitad de una prueba). */
    rowset,
    /** Regla vigente de la pasarela (se puede cambiar a mitad de una prueba). */
    pago,
  };
  let base = '';

  const servidor = createServer(async (req, res) => {
    let texto = '';
    for await (const trozo of req) texto += trozo;
    let cuerpo = null;
    try {
      cuerpo = JSON.parse(texto);
    } catch {
      cuerpo = null;
    }
    const responder = ({ estado: codigo, cuerpo: salida = {}, demoraMs = 0 }) => {
      setTimeout(() => {
        if (res.destroyed) return;
        res.writeHead(codigo, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(salida));
      }, demoraMs);
    };

    if (req.method === 'POST' && req.url === '/v2/token') {
      estado.llamadasToken++;
      if (cuerpo?.client_id === CREDENCIALES_PRUEBA.id && cuerpo?.client_secret === CREDENCIALES_PRUEBA.secreto) {
        const token = `token-simulado-${estado.llamadasToken}-abcdefghij`;
        estado.tokens.push(token);
        return responder({ estado: 200, cuerpo: { access_token: token, token_type: 'Bearer', expires_in: expiresIn } });
      }
      return responder({ estado: 401, cuerpo: { error: 'invalid_client' } });
    }

    if (req.method === 'POST' && req.url === '/hub/v1/dataevents/key:LEADS_HOGAR/rowset') {
      const n = ++estado.llamadasRowset;
      const autorizacion = req.headers.authorization;
      estado.filas.push({ n, autorizacion, cuerpo });
      return responder(estado.rowset(n, { autorizacion, cuerpo, base }));
    }

    if (req.method === 'POST' && req.url === '/payment-links') {
      const n = ++estado.llamadasPago;
      const autorizacion = req.headers.authorization;
      estado.pagos.push({ n, autorizacion, cuerpo });
      return responder(estado.pago(n, { autorizacion, cuerpo, base }));
    }

    if (req.method === 'GET' && req.url?.startsWith('/checkout/')) {
      return responder({ estado: 200, cuerpo: { message: 'Checkout simulado: aquí terminaría el pago.', id: req.url.slice('/checkout/'.length) } });
    }

    return responder({ estado: 404, cuerpo: { message: 'No encontrado' } });
  });

  await new Promise((resolver) => servidor.listen(0, '127.0.0.1', resolver));
  const { port } = /** @type {import('node:net').AddressInfo} */ (servidor.address());
  base = `http://127.0.0.1:${port}`;

  return {
    url: base,
    estado,
    async cerrar() {
      servidor.closeAllConnections();
      await new Promise((resolver) => servidor.close(resolver));
    },
  };
}

/** Logger que guarda cada línea JSON en un arreglo (para revisar qué se registró). */
export function capturaDeLogs() {
  const lineas = [];
  return {
    lineas,
    destino: { write: (linea) => lineas.push(linea) },
    /** Todos los eventos como objetos. */
    eventos: () => lineas.map((l) => JSON.parse(l)),
    /** Todo el texto registrado, para buscar datos que no deberían estar. */
    texto: () => lineas.join(''),
  };
}
