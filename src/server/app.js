/**
 * Aplicación Express del servidor propio.
 *
 *   POST /api/cotizaciones   → crea la cotización (ver cotizaciones.js)
 *   /                        → public/       (página demo y temas)
 *   /src/client/             → src/client/   (Web Component)
 *   /src/shared/             → src/shared/   (validación, ciudades y marcas compartidas)
 *
 * Solo se sirven esas tres carpetas: nunca la raíz del proyecto (donde vive .env) ni src/server/.
 *
 * Seguridad de esta fase: CORS con lista blanca (ALLOWED_ORIGINS), límite de tamaño del cuerpo, errores sin
 * detalles internos y logs sin datos personales. (Cabeceras de seguridad, límite por IP y demás
 * endurecimiento llegan en la fase de seguridad.)
 */
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CODIGOS } from './cotizaciones.js';
import { describirError } from './logger.js';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));

/** El formulario completo pesa ~1 KB; 10 KB deja margen y corta cuerpos abusivos. */
export const LIMITE_CUERPO = '10kb';

/**
 * @param {object} opciones
 * @param {{ crear(s: { cuerpo: unknown, claveIdempotencia?: string }): Promise<import('./cotizaciones.js').Respuesta> }} opciones.servicio
 * @param {import('pino').Logger} opciones.logger
 * @param {Set<string>} opciones.origenesPermitidos
 */
export function crearApp({ servicio, logger, origenesPermitidos }) {
  const app = express();
  app.disable('x-powered-by');

  app.use(registrarPeticiones(logger));

  const api = express.Router();
  api.use(cors(origenesPermitidos, logger));
  api.use(express.json({ limit: LIMITE_CUERPO }));

  api.post('/cotizaciones', async (req, res) => {
    const r = await servicio.crear({ cuerpo: req.body, claveIdempotencia: req.get('Idempotency-Key') });
    if (r.idCotizacion) res.locals.idCotizacion = r.idCotizacion;
    res.locals.codigo = r.cuerpo.codigo;
    if (r.repetida) res.set('Idempotent-Replayed', 'true');
    res.status(r.http).json(r.cuerpo);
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
