/**
 * npm run build:wp
 *
 * Prepara el plugin de WordPress (`wordpress/cotizador-hogar/`) copiando a su carpeta `assets/` lo que
 * necesita el bloque para mostrar el formulario:
 *
 *   src/client/cotizador-hogar.js y todo lo que importa  → assets/client/ y assets/shared/
 *   public/themes/<marca>.css (uno por marca)            → assets/themes/
 *   src/shared/marcas.js (id y nombre de cada marca)     → assets/marcas.json
 *
 * - **Por qué una copia:** WordPress debe servir sus propios archivos. El servidor Node responde con
 *   `Cross-Origin-Resource-Policy: same-origin`, así que el navegador no deja que otro sitio cargue sus JS o
 *   CSS; además, el plugin queda completo para instalarlo en cualquier WordPress. Las copias son idénticas,
 *   byte a byte: lo que prueban las pruebas del componente es lo mismo que corre en WordPress.
 * - **Solo lo que el navegador necesita:** se siguen los `import` desde el archivo principal del componente
 *   (así no viaja código del servidor, como `src/shared/data-extension.js`). Si un `import` apunta a un
 *   archivo que no existe, el build falla aquí y no en la página publicada.
 * - **`marcas.json`:** de ahí salen las opciones del selector «Marca» del editor y la lista con la que el PHP
 *   rechaza marcas desconocidas. Una sola fuente de verdad: `src/shared/marcas.js`.
 * - `assets/` se borra y se vuelve a crear en cada build (sin archivos viejos). Es generada: no se sube al
 *   repositorio (`wordpress/.gitignore`).
 *
 * Con `--playground`, después del build abre WordPress Playground con el plugin montado y la página de
 * demostración (ver wordpress/README.md):  npm run build:wp -- --playground
 */
import { cp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARCAS } from '../src/shared/marcas.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const CARPETA_SRC = path.join(RAIZ, 'src');
const CARPETA_TEMAS = path.join(RAIZ, 'public', 'themes');
const CARPETA_PLUGIN = path.join(RAIZ, 'wordpress', 'cotizador-hogar');
const ENTRADA = path.join(CARPETA_SRC, 'client', 'cotizador-hogar.js');

/** Versión fija de WordPress Playground CLI (la probada con este plugin): el resultado es repetible. */
export const VERSION_PLAYGROUND = '3.1.67';
/** Versiones de WordPress y PHP de la demostración (las mismas de wordpress/blueprint.json). */
export const VERSION_WORDPRESS = '7.1';
export const VERSION_PHP = '8.3';
/**
 * Puerto fijo: su origen (http://127.0.0.1:9400) está en ALLOWED_ORIGINS del servidor. Si estuviera ocupado,
 * Playground elegiría otro en silencio y el servidor rechazaría los envíos (CORS); así, en cambio, falla y avisa.
 */
export const PUERTO_WORDPRESS = 9400;

/**
 * `import … from './x.js'`, `export … from '../y.js'` e `import './z.js'`: solo rutas relativas (el
 * componente no usa paquetes de npm). Los `import(…)` dinámicos no se siguen: el build los rechaza.
 */
const PATRON_IMPORT = /(?:^|[\s;])(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/g;
const PATRON_IMPORT_DINAMICO = /\bimport\s*\(/;

/** Quita los comentarios para que un ejemplo de uso dentro de un comentario no cuente como import. */
function sinComentarios(codigo) {
  return codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * Módulos que necesita el componente: el archivo principal y todo lo que importa, directa o
 * indirectamente. Todos deben vivir dentro de `src/`.
 * @returns {Promise<string[]>} rutas absolutas, ordenadas
 */
export async function modulosDelComponente(entrada = ENTRADA) {
  const visitados = new Set();
  const pendientes = [entrada];
  while (pendientes.length > 0) {
    const archivo = pendientes.pop();
    if (visitados.has(archivo)) continue;
    const relativo = path.relative(CARPETA_SRC, archivo);
    if (relativo.startsWith('..') || path.isAbsolute(relativo)) {
      throw new Error(`El componente importa un archivo fuera de src/: ${path.relative(RAIZ, archivo)}`);
    }
    let codigo;
    try {
      codigo = sinComentarios(await readFile(archivo, 'utf8'));
    } catch {
      throw new Error(`No existe un archivo que importa el componente: ${path.relative(RAIZ, archivo)}`);
    }
    if (PATRON_IMPORT_DINAMICO.test(codigo)) {
      throw new Error(`${path.relative(RAIZ, archivo)} usa import() dinámico: build:wp solo sigue imports estáticos`);
    }
    visitados.add(archivo);
    for (const [, especificador] of codigo.matchAll(PATRON_IMPORT)) {
      pendientes.push(path.resolve(path.dirname(archivo), especificador));
    }
  }
  return [...visitados].sort();
}

/**
 * Construye `assets/` del plugin.
 * @param {{ destino?: string, carpetaTemas?: string }} [opciones] carpeta `assets/` de salida y carpeta de
 *   los temas generados (las pruebas usan carpetas temporales)
 * @returns {Promise<{ destino: string, modulos: string[], temas: string[], marcas: { id: string, nombre: string }[] }>}
 */
export async function construirPlugin({
  destino = path.join(CARPETA_PLUGIN, 'assets'),
  carpetaTemas = CARPETA_TEMAS,
} = {}) {
  // 1. Revisar antes de borrar nada: si falta un tema, se avisa y el plugin anterior queda intacto.
  const marcas = Object.values(MARCAS).map(({ id, nombre }) => ({ id, nombre }));
  const faltan = [];
  for (const { id } of marcas) {
    try {
      await access(path.join(carpetaTemas, `${id}.css`));
    } catch {
      faltan.push(`public/themes/${id}.css`);
    }
  }
  if (faltan.length > 0) {
    throw new Error(`Faltan temas de marca (${faltan.join(', ')}). Ejecuta primero: npm run build:tokens`);
  }
  const modulos = await modulosDelComponente();

  // 2. Empezar de cero y copiar.
  await rm(destino, { recursive: true, force: true });
  for (const modulo of modulos) {
    const salida = path.join(destino, path.relative(CARPETA_SRC, modulo)); // src/client/x.js → assets/client/x.js
    await mkdir(path.dirname(salida), { recursive: true });
    await cp(modulo, salida);
  }
  await mkdir(path.join(destino, 'themes'), { recursive: true });
  const temas = [];
  for (const { id } of marcas) {
    await cp(path.join(carpetaTemas, `${id}.css`), path.join(destino, 'themes', `${id}.css`));
    temas.push(`${id}.css`);
  }
  await writeFile(path.join(destino, 'marcas.json'), `${JSON.stringify(marcas, null, 2)}\n`);

  return { destino, modulos, temas, marcas };
}

/** Abre WordPress Playground con el plugin montado y el blueprint de la demostración (no vuelve hasta Ctrl + C). */
function abrirPlayground() {
  const argumentos = [
    '-y',
    `@wp-playground/cli@${VERSION_PLAYGROUND}`,
    'server',
    `--wp=${VERSION_WORDPRESS}`,
    `--php=${VERSION_PHP}`,
    `--port=${PUERTO_WORDPRESS}`,
    `--mount=${CARPETA_PLUGIN}:/wordpress/wp-content/plugins/cotizador-hogar`,
    `--blueprint=${path.join(RAIZ, 'wordpress', 'blueprint.json')}`,
    '--login',
  ];
  console.log(
    `\nAbriendo WordPress ${VERSION_WORDPRESS} con Playground CLI ${VERSION_PLAYGROUND} en http://127.0.0.1:${PUERTO_WORDPRESS}/cotizador/` +
      ' (la primera vez descarga WordPress; Ctrl + C lo detiene)…',
  );
  const proceso = spawn('npx', argumentos, { stdio: 'inherit', shell: process.platform === 'win32' });
  proceso.on('exit', (codigo) => process.exit(codigo ?? 0));
}

const esComando = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (esComando) {
  try {
    const { destino, modulos, temas, marcas } = await construirPlugin();
    const relativo = (p) => path.relative(RAIZ, p);
    console.log(`Plugin listo en ${relativo(path.dirname(destino))}/`);
    console.log(`  ${modulos.length} módulos del componente → ${relativo(destino)}/client y /shared`);
    console.log(`  ${temas.length} temas → ${relativo(destino)}/themes (${temas.join(', ')})`);
    console.log(`  marcas del selector: ${marcas.map((m) => m.nombre).join(', ')}`);
    if (process.argv.includes('--playground')) abrirPlayground();
  } catch (error) {
    console.error(`build:wp falló: ${error.message}`);
    process.exit(1);
  }
}
