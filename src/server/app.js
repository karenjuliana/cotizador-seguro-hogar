/**
 * Aplicación Express del servidor propio.
 *
 *   POST /api/cotizaciones                     → crea la cotización y pide el enlace de pago (cotizaciones.js)
 *   POST /api/cotizaciones/:idCotizacion/pago  → reintenta SOLO el pago (no vuelve a crear el lead)
 *   /                        → public/       (página demo y temas)
 *   /src/client/             → src/client/   (Web Component)
 *   /src/shared/             → src/shared/   (validación, ciudades y marcas compartidas)
 *
 * Solo se sirven esas tres carpetas: nunca la raíz del proyecto (donde vive .env) ni src/server/.
 *
 * Seguridad (detalle y motivos en docs/fallos-y-seguridad.md):
 *   - Cabeceras de seguridad con helmet, incluida una CSP estricta: solo scripts de este mismo servidor.
 *   - API: CORS con lista blanca (ALLOWED_ORIGINS), límite de peticiones por IP, `Content-Type:
 *     application/json` obligatorio (415), límite de tamaño del cuerpo (413), campo trampa contra bots y
 *     respuestas sin caché (`Cache-Control: no-store`).
 *   - Errores sin detalles internos y logs sin datos personales (ni la IP).
 */
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CODIGOS } from './cotizaciones.js';
import { describirError } from './logger.js';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));

/** El formulario completo pesa ~1 KB; 10 KB deja margen y corta cuerpos abusivos. */
export const LIMITE_CUERPO = '10kb';

/**
 * Peticiones a la API por IP: 30 cada 10 minutos (crear y reintentar el pago cuentan juntas). Una persona
 * real envía 1 o 2; el límite frena a quien quiera inundar Marketing Cloud y la pasarela desde un equipo.
 * Los preflight CORS (OPTIONS) no cuentan.
 */
export const LIMITE_POR_IP = Object.freeze({ ventanaMs: 10 * 60_000, maximo: 30 });

/**
 * Campo trampa (honeypot): el componente lo dibuja invisible para las personas (ni se ve, ni se enfoca con
 * el teclado, ni lo anuncia el lector de pantalla), pero un bot que llena todos los campos lo llena. Llega
 * vacío → se quita y sigue el flujo normal. Llega con algo → 400 sin llamar a Marketing Cloud.
 * Debe llamarse igual que `CAMPO_TRAMPA` en src/client/servidor.js (lo comprueba una prueba).
 */
export const CAMPO_TRAMPA = 'comentarios';

/**
 * Content Security Policy: qué puede cargar y ejecutar el navegador en las páginas de este servidor.
 * Sin 'unsafe-inline' ni 'unsafe-eval': un <script> inyectado no se ejecuta. Las páginas demo y el
 * componente no usan scripts ni estilos en línea (el componente usa hojas de estilo construibles); los
 * temas de marca importan su fuente de Google Fonts, por eso se permiten esos dos orígenes.
 * Sin `upgrade-insecure-requests`: en este equipo todo corre por http (en producción va HTTPS).
 */
export const POLITICA_CSP = Object.freeze({
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'https://fonts.gstatic.com'],
  'img-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'self'"],
});

/**
 * @param {object} opciones
 * @param {{
 *   crear(s: { cuerpo: unknown, claveIdempotencia?: string }): Promise<import('./cotizaciones.js').Respuesta>,
 *   pagar(s: { idCotizacion: string, cuerpo: unknown }): Promise<import('./cotizaciones.js').Respuesta>,
 * }} opciones.servicio
 * @param {import('pino').Logger} opciones.logger
 * @param {Set<string>} opciones.origenesPermitidos
 * @param {{ ventanaMs: number, maximo: number }} [opciones.limitePorIp] por defecto LIMITE_POR_IP
 */
export function crearApp({ servicio, logger, origenesPermitidos, limitePorIp = LIMITE_POR_IP }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(registrarPeticiones(logger));
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: POLITICA_CSP },
      // El resto, con los valores de helmet: X-Content-Type-Options: nosniff, Referrer-Policy: no-referrer
      // (la URL con UTM no viaja a la pasarela), X-Frame-Options: SAMEORIGIN, Cross-Origin-Opener-Policy y
      // Cross-Origin-Resource-Policy: same-origin, Strict-Transport-Security (efectiva al servir por HTTPS).
    }),
  );

  const api = express.Router();
  api.use(sinCache);
  api.use(cors(origenesPermitidos, logger));
  api.use(limitarPorIp(limitePorIp, logger));

  // Cada ruta exige JSON antes de leer el cuerpo (una ruta desconocida sigue respondiendo 404).
  const cuerpoJson = [exigirJson, express.json({ limit: LIMITE_CUERPO })];

  api.post('/cotizaciones', ...cuerpoJson, quitarCampoTrampa(logger), async (req, res) => {
    responder(res, await servicio.crear({ cuerpo: req.body, claveIdempotencia: req.get('Idempotency-Key') }));
  });

  api.post('/cotizaciones/:idCotizacion/pago', ...cuerpoJson, async (req, res) => {
    responder(res, await servicio.pagar({ idCotizacion: req.params.idCotizacion, cuerpo: req.body }));
  });

  api.use((req, res) => {
    res.locals.codigo = CODIGOS.NO_ENCONTRADO;
    res.status(404).json({ codigo: CODIGOS.NO_ENCONTRADO });
  });

  app.use('/api', api);
  app.use('/src/client', express.static(path.join(RAIZ, 'src', 'client'), { index: false }));
  app.use('/src/shared', express.static(path.join(RAIZ, 'src', 'shared'), { index: false }));
  app.use(express.static(path.join(RAIZ, 'public')));

  app.use(manejarErrores(logger));
  return app;
}

/** Las respuestas de la API (idCotizacion, enlace de pago) no se guardan en cachés del navegador ni intermedias. */
function sinCache(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

/**
 * Límite de peticiones por IP (memoria del proceso; con varias instancias haría falta un almacén compartido,
 * p. ej. Redis). La IP es la de la conexión: el servidor no está detrás de un proxy, así que una cabecera
 * X-Forwarded-For solo puede venir del propio cliente y se ignora (no sirve para saltarse el límite).
 * Detrás de un proxy habría que configurar `app.set('trust proxy', …)`.
 * La IP no se escribe en el log (también es un dato personal).
 */
function limitarPorIp({ ventanaMs, maximo }, logger) {
  return rateLimit({
    windowMs: ventanaMs,
    limit: maximo,
    standardHeaders: 'draft-8', // RateLimit-Policy, RateLimit y, al pasarse, Retry-After
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    handler: (req, res) => {
      logger.warn({ evento: 'limite.excedido', ruta: req.originalUrl.split('?')[0].slice(0, 200) }, 'Demasiadas peticiones desde la misma IP');
      res.locals.codigo = CODIGOS.DEMASIADAS_SOLICITUDES;
      res.status(429).json({
        codigo: CODIGOS.DEMASIADAS_SOLICITUDES,
        mensaje: 'Hiciste varios intentos seguidos. Espera un momento y vuelve a intentarlo.',
      });
    },
  });
}

/**
 * Solo se acepta `Content-Type: application/json`. Un formulario HTML de otro sitio solo puede enviar
 * peticiones «simples» (texto plano, formulario), que el navegador manda sin preguntar antes (sin
 * preflight CORS); exigir JSON obliga a ese preflight, y ahí la lista blanca de orígenes lo frena.
 */
function exigirJson(req, res, next) {
  if (req.is('application/json')) return next();
  res.locals.codigo = CODIGOS.TIPO_NO_SOPORTADO;
  return res.status(415).json({
    codigo: CODIGOS.TIPO_NO_SOPORTADO,
    mensaje: 'Envía el cuerpo como JSON (Content-Type: application/json).',
  });
}

/**
 * Campo trampa: vacío → se quita del cuerpo (el esquema estricto de la validación no lo conoce) y sigue;
 * con contenido → 400, sin llamar a Marketing Cloud. Se responde con un error visible (no con un éxito
 * falso) para que, si alguna vez una persona real cae en él, sepa que su cotización no se registró: un
 * lead nunca se pierde en silencio. Lo escrito en el campo nunca va al log.
 */
function quitarCampoTrampa(logger) {
  return (req, res, next) => {
    const cuerpo = req.body;
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo) || !Object.hasOwn(cuerpo, CAMPO_TRAMPA)) return next();
    const valor = cuerpo[CAMPO_TRAMPA];
    delete cuerpo[CAMPO_TRAMPA];
    if (valor === '') return next();

    logger.warn({ evento: 'bot.campo_trampa' }, 'El campo trampa llegó lleno: solicitud descartada (posible bot)');
    res.locals.codigo = CODIGOS.SOLICITUD_INVALIDA;
    return res.status(400).json({ codigo: CODIGOS.SOLICITUD_INVALIDA });
  };
}

/** Envía la respuesta del servicio y deja el idCotizacion y el código propio para la línea de log. */
function responder(res, r) {
  if (r.idCotizacion) res.locals.idCotizacion = r.idCotizacion;
  res.locals.codigo = r.cuerpo.codigo;
  if (r.repetida) res.set('Idempotent-Replayed', 'true');
  res.status(r.http).json(r.cuerpo);
}

/**
 * CORS con lista blanca. La página servida por este mismo servidor siempre puede llamar a la API; otros
 * sitios (p. ej. WordPress Playground) solo si su origen está en ALLOWED_ORIGINS. Sin cookies: el
 * componente usa `credentials: 'omit'`.
 */
function cors(origenesPermitidos, logger) {
  return (req, res, next) => {
    res.vary('Origin');
    const origen = req.get('Origin');
    if (!origen) return next(); // sin navegador de por medio (curl, servidor a servidor)

    const propio = `${req.protocol}://${req.get('host')}`;
    if (origen !== propio && !origenesPermitidos.has(origen)) {
      // El origen es una URL de un sitio, no un dato personal: sirve para saber qué agregar a ALLOWED_ORIGINS.
      logger.warn({ evento: 'cors.rechazado', origen: origen.slice(0, 200) }, 'Origen no permitido (revisa ALLOWED_ORIGINS)');
      res.locals.codigo = CODIGOS.ORIGEN_NO_PERMITIDO;
      return res.status(403).json({ codigo: CODIGOS.ORIGEN_NO_PERMITIDO });
    }

    res.set('Access-Control-Allow-Origin', origen);
    if (req.method === 'OPTIONS') {
      res.set({
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept, Idempotency-Key',
        'Access-Control-Max-Age': '600',
      });
      return res.sendStatus(204);
    }
    return next();
  };
}

/**
 * Una línea por petición a la API: método, ruta (sin parámetros de consulta), código, duración y, si hay,
 * idCotizacion y código propio. Nunca cabeceras ni cuerpo. Los archivos estáticos solo en nivel debug.
 */
function registrarPeticiones(logger) {
  return (req, res, next) => {
    const inicio = performance.now();
    res.on('finish', () => {
      const ruta = req.originalUrl.split('?')[0].slice(0, 200);
      const registro = {
        evento: 'http',
        metodo: req.method,
        ruta,
        estado: res.statusCode,
        duracionMs: Math.round(performance.now() - inicio),
        ...(res.locals.idCotizacion ? { idCotizacion: res.locals.idCotizacion } : {}),
        ...(res.locals.codigo ? { codigo: res.locals.codigo } : {}),
      };
      if (ruta.startsWith('/api/')) logger.info(registro, 'Petición atendida');
      else logger.debug(registro, 'Archivo servido');
    });
    next();
  };
}

/**
 * Errores: al navegador, solo un código propio; al log, el tipo de error sin su mensaje (el de JSON
 * inválido cita parte del cuerpo, que puede traer datos personales).
 */
function manejarErrores(logger) {
  // Express reconoce el manejador de errores por sus 4 parámetros (aunque `next` casi no se use).
  return (error, req, res, next) => {
    if (res.headersSent) return next(error);
    let estado = 500;
    let cuerpo = { codigo: CODIGOS.ERROR_INTERNO };

    if (error?.type === 'entity.too.large') {
      estado = 413;
      cuerpo = { codigo: CODIGOS.SOLICITUD_MUY_GRANDE };
    } else if (error?.type === 'entity.parse.failed') {
      estado = 400;
      cuerpo = {
        codigo: CODIGOS.ERROR_VALIDACION,
        errores: { _solicitud: { codigo: 'TIPO', mensaje: 'La solicitud no es un JSON válido.' } },
      };
    } else if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
      estado = error.status;
      cuerpo = { codigo: CODIGOS.SOLICITUD_INVALIDA };
    }

    if (estado === 500) logger.error({ evento: 'error.interno', ...describirError(error) }, 'Error inesperado');
    else logger.info({ evento: 'solicitud.rechazada', estado, tipo: error?.type ?? error?.name }, 'Solicitud rechazada');

    res.locals.codigo = cuerpo.codigo;
    res.status(estado).json(cuerpo);
  };
}
