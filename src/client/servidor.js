/**
 * Comunicación del <cotizador-hogar> con el servidor propio. El navegador solo habla con ese servidor:
 * nunca con Marketing Cloud ni con la pasarela, y nunca ve llaves ni tokens.
 *
 * ── Contrato con el servidor (lo implementan las fases del servidor y del pago) ─────────────────────
 *
 *   POST {endpoint}
 *     Cabeceras: Content-Type: application/json · Idempotency-Key: <UUID, uno por envío>
 *     Cuerpo:    los campos de `CAMPOS` en src/shared/validation.js, ya normalizados
 *                (valorInmueble como entero, autorizacionDatos: true, marca y utm*), más el campo
 *                trampa `CAMPO_TRAMPA` (vacío si lo envía una persona; el servidor lo quita antes de validar).
 *
 *   POST {endpoint}/{idCotizacion}/pago      ← reintenta SOLO el pago (no vuelve a crear el lead)
 *     Cabeceras: las mismas · Cuerpo: {}
 *
 *   Respuesta JSON de ambas (el componente decide por `codigo` y `pago.estado`, no por el código HTTP):
 *     { codigo: 'LEAD_GUARDADO', idCotizacion, pago: { estado: 'ENLACE_GENERADO', urlPago } } → éxito y redirige
 *     { codigo: 'LEAD_GUARDADO', idCotizacion, pago: { estado: 'RECHAZADO' } }              → pago rechazado
 *     { codigo: 'LEAD_GUARDADO', idCotizacion, pago: { estado: 'ERROR_PASARELA' } }         → pasarela no responde
 *     { codigo: 'LEAD_EN_COLA', idCotizacion }        → registro demorado (quedó en la cola de pendientes)
 *     { codigo: 'LEAD_EN_REVISION', idCotizacion }    → la Data Extension lo rechazó (revisión manual)
 *     { codigo: 'ERROR_VALIDACION', errores: { campo: { codigo, mensaje } } } → errores por campo
 *     { codigo: 'COTIZACION_VENCIDA', idCotizacion } (410, solo al reintentar el pago) → cotización vencida:
 *         el servidor ya borró los datos (más de 24 h); la persona vuelve al formulario y cotiza de nuevo.
 *   Cualquier otra cosa → aviso bajo el formulario: 429 → «espera un momento»; SOLICITUD_INVALIDA o 415
 *   (solicitud mal formada) → «recarga la página»; red caída, tiempo agotado, 5xx o JSON inválido → conexión.
 *
 * Si la misma petición se repite con la misma Idempotency-Key (doble clic, reintento tras un corte de
 * red), el servidor responde lo mismo sin volver a llamar a Marketing Cloud ni a la pasarela.
 */

/** Estados de pantalla del componente (también se reflejan en el atributo `data-estado`). */
export const ESTADOS = Object.freeze({
  VACIO: 'vacio',
  ERROR: 'error',
  CARGANDO: 'cargando',
  EXITO: 'exito',
  PAGO_RECHAZADO: 'pago-rechazado',
  PASARELA_NO_RESPONDE: 'pasarela-no-responde',
  REGISTRO_DEMORADO: 'registro-demorado',
  EN_REVISION: 'en-revision',
  /** Reintento de pago de una cotización cuyos datos el servidor ya borró (más de 24 h). */
  COTIZACION_VENCIDA: 'cotizacion-vencida',
  ERROR_CONEXION: 'error-conexion',
});

/**
 * Campo trampa (honeypot) contra bots: invisible para las personas, viaja vacío en cada envío. Debe
 * llamarse igual que `CAMPO_TRAMPA` en src/server/app.js.
 */
export const CAMPO_TRAMPA = 'comentarios';

/** Tiempo máximo de espera de una petición al servidor (cubre reintentos y la demora de la pasarela). */
export const TIEMPO_ESPERA_POR_DEFECTO_MS = 60_000;

/** Clave de idempotencia: un UUID v4 (con respaldo si `randomUUID` no existe, p. ej. fuera de HTTPS). */
export function nuevaClaveIdempotencia() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Hace un POST JSON al servidor propio con tiempo máximo. Nunca lanza: devuelve el código HTTP
 * (0 si no hubo respuesta) y el JSON (o null).
 * @param {string} url
 * @param {object} cuerpo
 * @param {{ clave: string, tiempoEspera: number }} opciones
 * @returns {Promise<{ http: number, json: any }>}
 */
export async function postJson(url, cuerpo, { clave, tiempoEspera }) {
  const control = new AbortController();
  const temporizador = setTimeout(() => control.abort(), tiempoEspera);
  try {
    const respuesta = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': clave },
      body: JSON.stringify(cuerpo),
      credentials: 'omit',
      signal: control.signal,
    });
    let json = null;
    try {
      json = await respuesta.json();
    } catch {
      json = null;
    }
    return { http: respuesta.status, json };
  } catch {
    return { http: 0, json: null };
  } finally {
    clearTimeout(temporizador);
  }
}

/** URL del reintento de pago de una cotización. */
export function urlReintentoPago(endpoint, idCotizacion) {
  return `${endpoint.replace(/\/+$/, '')}/${encodeURIComponent(idCotizacion)}/pago`;
}

/**
 * Solo se redirige a direcciones http(s): nunca a `javascript:` ni a otros esquemas.
 * (El servidor además verifica que el host sea el de la pasarela.)
 * @returns {string | null}
 */
export function urlDePagoSegura(valor) {
  if (typeof valor !== 'string' || valor === '') return null;
  try {
    const url = new URL(valor, document.baseURI);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Traduce la respuesta del servidor a un estado de pantalla.
 * @param {{ http: number, json: any }} respuesta
 * @returns {{ estado: string, idCotizacion?: string | null, urlPago?: string, errores?: Record<string, string>, motivo?: 'limite' | 'solicitud' | 'conexion' }}
 */
export function interpretarRespuesta({ http, json }) {
  const cuerpo = json && typeof json === 'object' ? json : {};
  const idCotizacion = typeof cuerpo.idCotizacion === 'string' ? cuerpo.idCotizacion : null;

  switch (cuerpo.codigo) {
    case 'ERROR_VALIDACION':
      return { estado: ESTADOS.ERROR, errores: mensajesPorCampo(cuerpo.errores) };
    case 'LEAD_EN_COLA':
      return { estado: ESTADOS.REGISTRO_DEMORADO, idCotizacion };
    case 'LEAD_EN_REVISION':
      return { estado: ESTADOS.EN_REVISION, idCotizacion };
    case 'LEAD_GUARDADO': {
      const pago = cuerpo.pago && typeof cuerpo.pago === 'object' ? cuerpo.pago : {};
      if (pago.estado === 'ENLACE_GENERADO') {
        const urlPago = urlDePagoSegura(pago.urlPago);
        if (urlPago) return { estado: ESTADOS.EXITO, idCotizacion, urlPago };
      }
      if (pago.estado === 'RECHAZADO') return { estado: ESTADOS.PAGO_RECHAZADO, idCotizacion };
      return { estado: ESTADOS.PASARELA_NO_RESPONDE, idCotizacion };
    }
    case 'COTIZACION_VENCIDA':
      return { estado: ESTADOS.COTIZACION_VENCIDA, idCotizacion };
    default: {
      let motivo = 'conexion';
      if (http === 429) motivo = 'limite';
      else if (http === 415 || cuerpo.codigo === 'SOLICITUD_INVALIDA') motivo = 'solicitud';
      return { estado: ESTADOS.ERROR_CONEXION, motivo };
    }
  }
}

/** Acepta `{ campo: { mensaje } }` o `{ campo: 'mensaje' }` y devuelve `{ campo: 'mensaje' }`. */
function mensajesPorCampo(errores) {
  const salida = {};
  if (!errores || typeof errores !== 'object') return salida;
  for (const [campo, valor] of Object.entries(errores)) {
    const mensaje = typeof valor === 'string' ? valor : valor?.mensaje;
    if (typeof mensaje === 'string' && mensaje !== '') salida[campo] = mensaje;
  }
  return salida;
}
