/**
 * Servidor estático de la DEMO del componente, sin dependencias: node scripts/servidor-demo.js
 * Abre http://localhost:8080 (otro puerto: PUERTO_DEMO=8081 node scripts/servidor-demo.js).
 *
 * Sirve solo tres carpetas (nunca la raíz del proyecto, donde vive .env):
 *   /              → public/        (páginas demo y temas)
 *   /src/client/   → src/client/    (el Web Component)
 *   /src/shared/   → src/shared/    (validación, ciudades y marcas compartidas)
 *
 * No tiene API: si una página llega sin ?escenario, redirige a ?escenario=exito para que la demo
 * simule las respuestas. El servidor propio (src/server/) servirá estas mismas rutas con la API real.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const PUERTO = Number(process.env.PUERTO_DEMO) || 8080;

const CARPETAS = [
  ['/src/client/', path.join(RAIZ, 'src', 'client')],
  ['/src/shared/', path.join(RAIZ, 'src', 'shared')],
  ['/', path.join(RAIZ, 'public')],
];

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/** Páginas que usan el simulador cuando no se indica escenario. */
const PAGINAS_CON_SIMULADOR = new Set(['/', '/index.html', '/comparar.html']);

/** Traduce la ruta pedida a un archivo dentro de una de las carpetas permitidas (o null). */
function archivoPara(ruta) {
  for (const [prefijo, carpeta] of CARPETAS) {
    if (!ruta.startsWith(prefijo)) continue;
    const relativa = ruta.slice(prefijo.length) || 'index.html';
    if (relativa.split('/').some((parte) => parte.startsWith('.'))) return null; // sin archivos ocultos ni «..»
    const archivo = path.resolve(carpeta, relativa);
    return archivo.startsWith(carpeta + path.sep) ? archivo : null;
  }
  return null;
}

const servidor = createServer(async (peticion, respuesta) => {
  const responder = (codigo, texto) => {
    respuesta.writeHead(codigo, { 'Content-Type': 'text/plain; charset=utf-8' });
    respuesta.end(texto);
  };
  if (peticion.method !== 'GET' && peticion.method !== 'HEAD') return responder(405, 'Método no permitido');

  let url;
  let ruta;
  try {
    url = new URL(peticion.url, `http://localhost:${PUERTO}`);
    ruta = decodeURIComponent(url.pathname);
  } catch {
    return responder(400, 'Ruta inválida');
  }

  if (PAGINAS_CON_SIMULADOR.has(ruta) && !url.searchParams.has('escenario')) {
    url.searchParams.set('escenario', 'exito');
    respuesta.writeHead(302, { Location: `${url.pathname}${url.search}` });
    return respuesta.end();
  }

  const archivo = archivoPara(ruta);
  try {
    if (!archivo || !(await stat(archivo)).isFile()) return responder(404, 'No encontrado');
    const contenido = await readFile(archivo);
    respuesta.writeHead(200, {
      'Content-Type': TIPOS[path.extname(archivo)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    respuesta.end(peticion.method === 'HEAD' ? undefined : contenido);
  } catch {
    responder(404, 'No encontrado');
  }
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`Demo del cotizador en http://localhost:${PUERTO}`);
  console.log(`  Seguros Bolívar: http://localhost:${PUERTO}/?marca=seguros-bolivar`);
  console.log(`  Jelpit:          http://localhost:${PUERTO}/?marca=jelpit`);
  console.log(`  Las dos marcas:  http://localhost:${PUERTO}/comparar.html`);
  console.log('Ctrl + C para detenerlo.');
});
