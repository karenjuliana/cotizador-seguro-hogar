/**
 * npm run build:tokens
 *
 * Convierte cada `tokens/<marca>.json` (formato DTCG: `$value`, `$type`, referencias `{…}`) en
 * `public/themes/<marca>.css` con Style Dictionary. Cada archivo:
 *
 *   1. Importa la fuente de la marca (la URL vive en el token de la familia tipográfica).
 *   2. Declara variables CSS `--ch-…` solo dentro de `cotizador-hogar[marca="<marca>"]`, así dos marcas
 *      pueden convivir en la misma página. Los tokens semánticos salen como referencias a la paleta
 *      (`--ch-color-accion-primario: var(--ch-paleta-verde-800)`) para que se vea de dónde sale cada uno.
 *
 * Además revisa cada marca y falla (código de salida 1) si:
 *   - le falta una variable que usa el componente (`src/client/`),
 *   - el componente usa un primitivo (`--ch-paleta-…`) en lugar de un token semántico,
 *   - una pareja de colores no cumple el contraste WCAG AA (ver scripts/contraste.js).
 *
 * Agregar una marca: ver docs/agregar-marca.md.
 */
import { readdir, readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import StyleDictionary from 'style-dictionary';
import { fileHeader, formattedVariables } from 'style-dictionary/utils';
import { revisarContraste } from './contraste.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const CARPETA_TOKENS = path.join(RAIZ, 'tokens');
const CARPETA_COMPONENTE = path.join(RAIZ, 'src', 'client');
const SALIDA_POR_DEFECTO = path.join(RAIZ, 'public', 'themes');

/** Prefijo de todas las variables: `--ch-` (cotizador de hogar), para no chocar con las del sitio. */
export const PREFIJO = 'ch';

/** El id de la marca va dentro de un selector CSS y de una URL: solo minúsculas, números y guiones. */
const PATRON_ID_MARCA = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Clave de `$extensions` donde el token de una familia tipográfica indica de dónde cargarla. */
const EXTENSION = 'cotizador-hogar';

/** Lista las marcas: un archivo `tokens/<id>.json` por marca. */
export async function marcasConTokens() {
  const archivos = (await readdir(CARPETA_TOKENS)).filter((f) => f.endsWith('.json')).sort();
  return archivos.map((f) => f.slice(0, -'.json'.length));
}

/**
 * Variables `--ch-…` que usa el componente (todas las `var(--ch-…)` de los .js de src/client/).
 * Es el "contrato" que cada archivo de tokens debe cumplir.
 */
export async function variablesDelComponente() {
  const usadas = new Set();
  let archivos = [];
  try {
    archivos = (await readdir(CARPETA_COMPONENTE)).filter((f) => f.endsWith('.js'));
  } catch {
    return usadas; // el componente aún no existe
  }
  for (const archivo of archivos) {
    const codigo = await readFile(path.join(CARPETA_COMPONENTE, archivo), 'utf8');
    for (const [, nombre] of codigo.matchAll(/var\(\s*--ch-([a-z0-9-]+)/g)) usadas.add(nombre);
  }
  return usadas;
}

/** Nombre visible de cada marca (de src/shared/marcas.js), solo para el comentario del CSS. */
async function nombresVisibles() {
  try {
    const { MARCAS } = await import(pathToFileURL(path.join(RAIZ, 'src', 'shared', 'marcas.js')).href);
    return new Map(Object.values(MARCAS).map((m) => [m.id, m.nombre]));
  } catch {
    return new Map();
  }
}

/** Formato propio: cabecera en español + @import de fuentes + variables limitadas a la marca. */
async function formatoTema({ dictionary, options, file }) {
  const { marca, nombre } = options;
  const importaciones = [
    ...new Set(dictionary.allTokens.map((t) => t.$extensions?.[EXTENSION]?.importar).filter(Boolean)),
  ];
  for (const url of importaciones) {
    if (!/^https:\/\/[^\s"'()\\]+$/.test(url)) {
      throw new Error(`tokens/${marca}.json: la URL de fuente «${url}» debe ser https y sin comillas ni espacios`);
    }
  }
  const cabecera = await fileHeader({
    file: {
      ...file,
      options: {
        ...file.options,
        fileHeader: () => [
          `Tema «${nombre}» del componente <cotizador-hogar marca="${marca}">.`,
          `ARCHIVO GENERADO desde tokens/${marca}.json con npm run build:tokens: no lo edites a mano.`,
          'Los colores, fuentes y medidas son APROXIMADOS (identidad pública de la marca; no llegó el Figma).',
        ],
      },
    },
  });
  const variables = formattedVariables({
    format: 'css',
    dictionary,
    outputReferences: true,
    usesDtcg: true,
    formatting: { indentation: '  ' },
  });
  const fuentes = importaciones.map((url) => `@import url("${url}");\n`).join('');
  return `${cabecera}${fuentes}${fuentes ? '\n' : ''}cotizador-hogar[marca="${marca}"] {\n${variables}\n}\n`;
}

/**
 * Construye el CSS de una marca y devuelve sus variables con el valor ya resuelto.
 * @param {string} marca
 * @param {{ salida: string, nombre: string }} opciones
 */
async function construirMarca(marca, { salida, nombre }) {
  const sd = new StyleDictionary({
    source: [path.join(CARPETA_TOKENS, `${marca}.json`)],
    log: { verbosity: 'silent', warnings: 'disabled' },
    hooks: { formats: { 'cotizador/tema': formatoTema } },
    platforms: {
      css: {
        transformGroup: 'css',
        prefix: PREFIJO,
        buildPath: salida.endsWith(path.sep) ? salida : salida + path.sep,
        files: [{ destination: `${marca}.css`, format: 'cotizador/tema', options: { marca, nombre } }],
      },
    },
  });
  await sd.buildAllPlatforms();
  const { allTokens } = await sd.getPlatformTokens('css');
  const valores = new Map(allTokens.map((t) => [t.name.slice(PREFIJO.length + 1), String(t.$value ?? t.value)]));
  return { archivo: path.join(salida, `${marca}.css`), valores };
}

/**
 * Construye todos los temas y revisa cada marca.
 * @param {{ salida?: string, marcas?: string[] }} [opciones]
 * @returns {Promise<{ marca: string, archivo: string, valores: Map<string, string>, problemas: string[] }[]>}
 */
export async function construirTemas({ salida = SALIDA_POR_DEFECTO, marcas } = {}) {
  const lista = marcas ?? (await marcasConTokens());
  if (lista.length === 0) throw new Error('No hay archivos de tokens en tokens/');
  await mkdir(salida, { recursive: true });
  const usadas = await variablesDelComponente();
  const nombres = await nombresVisibles();
  const resultados = [];

  for (const marca of lista) {
    if (!PATRON_ID_MARCA.test(marca)) {
      throw new Error(`«${marca}» no sirve como nombre de marca: usa minúsculas, números y guiones (p. ej. mi-marca)`);
    }
    const { archivo, valores } = await construirMarca(marca, { salida, nombre: nombres.get(marca) ?? marca });
    const problemas = [];
    for (const nombre of usadas) {
      if (nombre.startsWith('paleta-')) {
        problemas.push(`el componente usa el primitivo --ch-${nombre}: debe usar un token semántico`);
      } else if (!valores.has(nombre)) {
        problemas.push(`falta el token --ch-${nombre} (lo usa el componente)`);
      }
    }
    problemas.push(...revisarContraste(valores));
    if (nombres.size > 0 && !nombres.has(marca)) {
      problemas.push(`la marca no está en src/shared/marcas.js (el componente y el servidor no la aceptarán)`);
    }
    resultados.push({ marca, archivo, valores, problemas });
  }
  return resultados;
}

// Ejecución directa: node scripts/build-tokens.js
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const resultados = await construirTemas();
    let fallas = 0;
    for (const { marca, archivo, valores, problemas } of resultados) {
      const relativo = path.relative(RAIZ, archivo);
      if (problemas.length === 0) {
        console.log(`✔ ${marca}: ${relativo} (${valores.size} variables)`);
      } else {
        fallas += 1;
        console.error(`✘ ${marca}: ${relativo} se generó, pero tiene problemas:`);
        for (const p of problemas) console.error(`   - ${p}`);
      }
    }
    if (fallas > 0) {
      console.error(`\n${fallas} marca(s) con problemas. Corrige su archivo en tokens/ y vuelve a correr npm run build:tokens.`);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`✘ No se pudieron construir los temas: ${error.message}`);
    process.exitCode = 1;
  }
}
