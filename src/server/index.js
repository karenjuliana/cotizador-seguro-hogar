/**
 * Punto de entrada del servidor propio: `npm start` (lee el archivo .env con --env-file).
 *
 * Conecta las piezas: configuración → logger → cifrado → almacén SQLite → token → cliente de la Data
 * Extension y cliente de la pasarela de pago → servicio de cotizaciones → cola de pendientes → app Express.
 *
 * Escucha solo en 127.0.0.1 (este equipo): nada queda expuesto a la red local.
 * El almacén vive en data/cotizador.db (carpeta ignorada por git).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { cargarConfiguracion, ErrorConfiguracion } from './config.js';
import { crearLogger, describirError } from './logger.js';
import { crearCifrador } from './cifrado.js';
import { abrirAlmacen } from './almacen.js';
import { crearGestorToken } from './token.js';
import { crearClienteDE } from './cliente-de.js';
import { crearClientePago } from './cliente-pago.js';
import { crearServicioCotizaciones } from './cotizaciones.js';
import { iniciarCola } from './cola.js';
import { crearApp, LIMITE_POR_IP } from './app.js';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const HOST = '127.0.0.1';

let config;
try {
  config = cargarConfiguracion(process.env);
} catch (error) {
  if (!(error instanceof ErrorConfiguracion)) throw error;
  console.error(error.message);
  console.error('Copia .env.example como .env y completa los valores del paquete de la prueba.');
  process.exit(1);
}

const logger = crearLogger();
const cifrador = crearCifrador(config.llaveCifrado);
const almacen = abrirAlmacen({ ruta: path.join(RAIZ, 'data', 'cotizador.db'), cifrador });
const { urlBase, claveDE, timeoutMs, clientId, clientSecret } = config.marketingCloud;
const tokens = crearGestorToken({ urlBase, clientId, clientSecret, timeoutMs, logger });
const de = crearClienteDE({ urlBase, claveDE, timeoutMs, tokens, logger });
// La pasarela del paquete usa el mismo token de Marketing Cloud (no trae credenciales propias).
const pago = crearClientePago({ ...config.pago, tokens, logger });
const servicio = crearServicioCotizaciones({ almacen, cifrador, de, pago, logger });
const app = crearApp({ servicio, logger, origenesPermitidos: config.origenesPermitidos });

const servidor = app.listen(config.puerto, HOST, (error) => {
  if (error) {
    logger.fatal({ evento: 'servidor.no_inicio', ...describirError(error) }, `No se pudo usar el puerto ${config.puerto}`);
    process.exit(1);
  }
  logger.info(
    {
      evento: 'servidor.iniciado',
      puerto: config.puerto,
      origenesPermitidos: [...config.origenesPermitidos],
      pagoTimeoutMs: config.pago.timeoutMs,
      limitePorIp: `${LIMITE_POR_IP.maximo} peticiones cada ${LIMITE_POR_IP.ventanaMs / 60_000} min`,
      leads: almacen.resumen(),
    },
    `Servidor propio en http://localhost:${config.puerto}`,
  );
  // Comprobación inicial: si las credenciales están mal o Marketing Cloud no responde, se sabe desde ya
  // (el gestor de token lo registra). El servidor sigue arriba: los leads irían a la cola, no se pierden.
  tokens.obtener().catch(() => {});
});
const cola = iniciarCola({ servicio, almacen, logger });

let deteniendo = false;
function detener(senal) {
  if (deteniendo) return;
  deteniendo = true;
  logger.info({ evento: 'servidor.deteniendo', senal }, 'Deteniendo el servidor (las peticiones en curso terminan)');
  cola.detener();
  servidor.close(() => {
    almacen.cerrar();
    process.exit(0);
  });
  // Los leads en curso ya están guardados en el almacén: si algo tarda demasiado, se sale igual.
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.once('SIGINT', detener);
process.once('SIGTERM', detener);
