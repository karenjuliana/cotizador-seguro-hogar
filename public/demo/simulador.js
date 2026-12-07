/**
 * Simulador del servidor propio, SOLO para las páginas de demostración.
 *
 * Intercepta `fetch` hacia el endpoint del cotizador y responde según el escenario elegido, con el mismo
 * contrato que tendrá el servidor real (ver src/client/servidor.js). Así se ven todos los estados del
 * componente sin servidor. Con el escenario «real» no intercepta nada.
 *
 * También imita la idempotencia: si llega otra vez la misma Idempotency-Key, devuelve la misma respuesta.
 */

export const ESCENARIOS = Object.freeze({
  real: 'Servidor real (sin simulación)',
  exito: 'Éxito: guarda el lead y redirige al pago',
  'pasarela-lenta': 'Pasarela lenta (8 s) y luego éxito',
  'pago-rechazado': 'Pago rechazado (422); el reintento funciona',
  'pasarela-no-responde': 'Pasarela no responde; el reintento funciona',
  'registro-demorado': 'Marketing Cloud caído: el lead queda en cola',
  'en-revision': 'Marketing Cloud rechaza el registro (400)',
  'cotizacion-vencida': 'Pago rechazado y, al reintentar, cotización vencida (410)',
  'error-servidor': 'El servidor rechaza un dato (validación en servidor)',
  'sin-conexion': 'Se cae la conexión en el primer intento',
});

const DEMORA_MS = 1_200;

function esperar(ms, senal) {
  return new Promise((resolver, rechazar) => {
    const t = setTimeout(resolver, ms);
    senal?.addEventListener('abort', () => {
      clearTimeout(t);
      rechazar(new DOMException('Tiempo agotado', 'AbortError'));
    });
  });
}

const json = ({ status, cuerpo }) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { 'Content-Type': 'application/json' } });

/** URL del checkout simulado (en la demo no hay pasarela). */
const urlCheckout = (id) => new URL(`checkout-simulado.html?referencia=${encodeURIComponent(id)}`, document.baseURI).href;

const exito = (id) => ({
  status: 200,
  cuerpo: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'ENLACE_GENERADO', urlPago: urlCheckout(id) } },
});

/**
 * @param {keyof typeof ESCENARIOS} escenario
 * @param {{ endpoint?: string, alRegistrar?: (evento: { ruta: string, clave: string, repetida: boolean, resultado: string }) => void }} [opciones]
 */
export function instalarSimulador(escenario, { endpoint = '/api/cotizaciones', alRegistrar } = {}) {
  if (escenario === 'real' || !Object.hasOwn(ESCENARIOS, escenario)) return;
  const fetchOriginal = window.fetch.bind(window);
  const base = new URL(endpoint, document.baseURI).pathname.replace(/\/+$/, '');
  /** Idempotency-Key → respuesta ya entregada */
  const respuestas = new Map();
  let intentos = 0;
  /** Escenario «cotización vencida»: después del 410, la nueva cotización sí funciona. */
  let yaVencio = false;

  window.fetch = async (entrada, opciones = {}) => {
    const url = new URL(typeof entrada === 'string' ? entrada : entrada.url, document.baseURI);
    if (url.pathname !== base && !url.pathname.startsWith(`${base}/`)) return fetchOriginal(entrada, opciones);

    const clave = new Headers(opciones.headers).get('Idempotency-Key') ?? '';
    const registrar = (resultado, repetida = false) => alRegistrar?.({ ruta: url.pathname, clave, repetida, resultado });

    if (respuestas.has(clave)) {
      registrar('misma respuesta que antes (idempotencia)', true);
      return json(respuestas.get(clave));
    }

    intentos += 1;
    const esPago = url.pathname.endsWith('/pago');
    const id = esPago ? decodeURIComponent(url.pathname.split('/').at(-2)) : crypto.randomUUID();
    let demora = DEMORA_MS;
    let respuesta;

    switch (escenario) {
      case 'pasarela-lenta':
        demora = 8_000;
        respuesta = exito(id);
        break;
      case 'pago-rechazado':
        respuesta = esPago ? exito(id) : { status: 200, cuerpo: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'RECHAZADO' } } };
        break;
      case 'pasarela-no-responde':
        demora = esPago ? DEMORA_MS : 5_000;
        respuesta = esPago ? exito(id) : { status: 200, cuerpo: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'ERROR_PASARELA' } } };
        break;
      case 'registro-demorado':
        demora = 2_500;
        respuesta = { status: 202, cuerpo: { codigo: 'LEAD_EN_COLA', idCotizacion: id } };
        break;
      case 'cotizacion-vencida':
        if (esPago) {
          yaVencio = true;
          respuesta = { status: 410, cuerpo: { codigo: 'COTIZACION_VENCIDA', idCotizacion: id } };
        } else {
          respuesta = yaVencio ? exito(id) : { status: 200, cuerpo: { codigo: 'LEAD_GUARDADO', idCotizacion: id, pago: { estado: 'RECHAZADO' } } };
        }
        break;
      case 'en-revision':
        respuesta = { status: 422, cuerpo: { codigo: 'LEAD_EN_REVISION', idCotizacion: id } };
        break;
      case 'error-servidor':
        respuesta =
          intentos === 1
            ? {
                status: 400,
                cuerpo: {
                  codigo: 'ERROR_VALIDACION',
                  errores: { correo: { codigo: 'FORMATO', mensaje: 'El servidor no aceptó este correo. Revísalo e inténtalo de nuevo.' } },
                },
              }
            : exito(id);
        break;
      case 'sin-conexion':
        if (intentos === 1) {
          await esperar(800, opciones.signal);
          registrar('sin conexión (la petición no llegó)');
          throw new TypeError('Failed to fetch');
        }
        respuesta = exito(id);
        break;
      default:
        respuesta = exito(id);
    }

    await esperar(demora, opciones.signal);
    respuestas.set(clave, respuesta);
    registrar(`${respuesta.status} ${respuesta.cuerpo.codigo}${respuesta.cuerpo.pago ? ` · pago ${respuesta.cuerpo.pago.estado}` : ''}`);
    return json(respuesta);
  };
}
