/**
 * Pruebas del plugin de WordPress (sin WordPress ni PHP: lo que se puede comprobar en Node).
 *  - `npm run build:wp` copia el componente y todo lo que importa, sin archivos del servidor ni archivos viejos,
 *    y cada `import` de la copia encuentra su archivo (si no, el formulario no cargaría en WordPress).
 *  - El selector de marcas del editor sale de src/shared/marcas.js y hay un tema por marca.
 *  - block.json, el PHP, editor.js y el blueprint dicen lo mismo (nombre del bloque, atributos, versión).
 *  - render.php escapa cada atributo que imprime y el plugin no menciona llaves ni tokens.
 *  - El tema del sitio de demostración toma los colores de cada marca de sus tokens (sin escribirlos a mano) y
 *    sus patrones crean una landing por cada marca del plugin.
 * El recorrido real (WordPress Playground → servidor → checkout) está en wordpress/README.md.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, access, cp } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  construirPlugin,
  construirTemaDemo,
  modulosDelComponente,
  variablesDeMarca,
  VERSION_PHP,
  VERSION_WORDPRESS,
} from '../../scripts/build-wp.js';
import { MARCAS, IDS_MARCA } from '../../src/shared/marcas.js';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const PLUGIN = path.join(RAIZ, 'wordpress', 'cotizador-hogar');
const leer = (ruta) => readFile(path.join(RAIZ, ruta), 'utf8');
const existe = (ruta) => access(ruta).then(() => true, () => false);

/** Imports relativos de un módulo (sin comentarios), como los resolvería el navegador. */
function importsRelativos(codigo) {
  const limpio = codigo.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  return [...limpio.matchAll(/(?:^|[\s;])(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
}

/** Todos los archivos de una carpeta, con ruta relativa. */
async function archivos(carpeta, base = carpeta) {
  const salida = [];
  for (const entrada of await readdir(carpeta, { withFileTypes: true })) {
    const ruta = path.join(carpeta, entrada.name);
    if (entrada.isDirectory()) salida.push(...(await archivos(ruta, base)));
    else salida.push(path.relative(base, ruta));
  }
  return salida.sort();
}

describe('npm run build:wp', () => {
  let temporal;
  let destino;
  let resultado;

  before(async () => {
    temporal = await mkdtemp(path.join(tmpdir(), 'build-wp-'));
    destino = path.join(temporal, 'assets');
    resultado = await construirPlugin({ destino });
  });
  after(() => rm(temporal, { recursive: true, force: true }));

  test('sigue los imports del componente: incluye lo compartido y deja fuera el código del servidor', async () => {
    const modulos = (await modulosDelComponente()).map((m) => path.relative(path.join(RAIZ, 'src'), m));
    assert.ok(modulos.includes(path.join('client', 'cotizador-hogar.js')));
    for (const compartido of ['validation.js', 'marcas.js', 'ciudades.js']) {
      assert.ok(modulos.includes(path.join('shared', compartido)), `falta shared/${compartido}`);
    }
    assert.ok(!modulos.includes(path.join('shared', 'data-extension.js')), 'data-extension.js es del servidor');
    assert.ok(modulos.every((m) => m.startsWith('client') || m.startsWith('shared')));
  });

  test('las copias son idénticas, byte a byte, a los originales', async () => {
    for (const modulo of resultado.modulos) {
      const copia = path.join(destino, path.relative(path.join(RAIZ, 'src'), modulo));
      assert.deepEqual(await readFile(copia), await readFile(modulo), path.relative(RAIZ, modulo));
    }
    for (const id of IDS_MARCA) {
      assert.deepEqual(
        await readFile(path.join(destino, 'themes', `${id}.css`)),
        await readFile(path.join(RAIZ, 'public', 'themes', `${id}.css`)),
      );
    }
  });

  test('cada import de la copia encuentra su archivo dentro de assets/', async () => {
    const js = (await archivos(destino)).filter((f) => f.endsWith('.js'));
    assert.ok(js.length >= 5);
    for (const archivo of js) {
      for (const especificador of importsRelativos(await readFile(path.join(destino, archivo), 'utf8'))) {
        const objetivo = path.resolve(path.dirname(path.join(destino, archivo)), especificador);
        assert.ok(!path.relative(destino, objetivo).startsWith('..'), `${archivo} importa fuera de assets/: ${especificador}`);
        assert.ok(await existe(objetivo), `${archivo} importa ${especificador}, que no se copió`);
      }
    }
  });

  test('marcas.json tiene las marcas de src/shared/marcas.js, en orden, y un tema por marca', async () => {
    const marcas = JSON.parse(await readFile(path.join(destino, 'marcas.json'), 'utf8'));
    assert.deepEqual(marcas, IDS_MARCA.map((id) => ({ id, nombre: MARCAS[id].nombre })));
    assert.deepEqual((await readdir(path.join(destino, 'themes'))).sort(), IDS_MARCA.map((id) => `${id}.css`).sort());
  });

  test('vuelve a empezar de cero: no quedan archivos viejos', async () => {
    await writeFile(path.join(destino, 'client', 'viejo.js'), 'export {};');
    await construirPlugin({ destino });
    assert.equal(await existe(path.join(destino, 'client', 'viejo.js')), false);
  });

  test('si falta el tema de una marca, falla con instrucciones y no borra el plugin anterior', async () => {
    const temasIncompletos = path.join(temporal, 'temas');
    await cp(path.join(RAIZ, 'public', 'themes'), temasIncompletos, { recursive: true });
    await rm(path.join(temasIncompletos, `${IDS_MARCA.at(-1)}.css`));
    await assert.rejects(construirPlugin({ destino, carpetaTemas: temasIncompletos }), /npm run build:tokens/);
    assert.ok(await existe(path.join(destino, 'client', 'cotizador-hogar.js')), 'borró el plugin anterior');
  });
});

describe('plugin: block.json, PHP, editor y blueprint coinciden', () => {
  let bloque;
  let php;
  let render;
  let editor;
  before(async () => {
    bloque = JSON.parse(await leer('wordpress/cotizador-hogar/block.json'));
    php = await leer('wordpress/cotizador-hogar/cotizador-hogar.php');
    render = await leer('wordpress/cotizador-hogar/render.php');
    editor = await leer('wordpress/cotizador-hogar/editor.js');
  });

  test('block.json: bloque dinámico con los atributos marca y endpoint', async () => {
    assert.equal(bloque.name, 'cotizador-hogar/cotizador');
    assert.equal(bloque.title, 'Cotizador Seguro de Hogar');
    assert.deepEqual(Object.keys(bloque.attributes).sort(), ['endpoint', 'marca']);
    assert.ok(IDS_MARCA.includes(bloque.attributes.marca.default), 'la marca por defecto debe existir');
    assert.equal(bloque.attributes.endpoint.default, '', 'vacío = endpoint del sitio');
    assert.equal(bloque.render, 'file:./render.php');
    for (const campo of ['render', 'editorStyle']) {
      assert.ok(await existe(path.join(PLUGIN, bloque[campo].replace('file:./', ''))), `falta ${bloque[campo]}`);
    }
  });

  test('el PHP registra el script del editor que pide block.json y la misma versión', () => {
    assert.match(php, new RegExp(`wp_register_script\\(\\s*'${bloque.editorScript}'`));
    assert.match(php, /register_block_type\(\s*__DIR__\s*\)/);
    assert.match(php, new RegExp(`^ \\* Version:\\s+${bloque.version.replaceAll('.', '\\.')}$`, 'm'));
    assert.match(php, new RegExp(`define\\( 'COTIZADOR_HOGAR_VERSION', '${bloque.version}' \\)`));
  });

  test('editor.js registra el mismo bloque, sin JSX ni imports (no necesita compilación)', () => {
    assert.match(editor, new RegExp(`registerBlockType\\(\\s*'${bloque.name}'`));
    assert.doesNotMatch(editor, /^\s*import\s/m);
    assert.doesNotMatch(editor, /<[A-Z][A-Za-z]*[\s/>]/, 'parece JSX');
  });

  test('render.php escapa cada atributo de <cotizador-hogar>', () => {
    const sinComentarios = render.replace(/\/\*[\s\S]*?\*\//g, ''); // el docblock trae un ejemplo de la etiqueta
    const etiqueta = sinComentarios.match(/<cotizador-hogar[\s\S]*?><\/cotizador-hogar>/)?.[0];
    assert.ok(etiqueta, 'render.php debe imprimir <cotizador-hogar>');
    const atributos = [...etiqueta.matchAll(/([a-z-]+)="([^"]*)"/g)];
    assert.deepEqual(atributos.map((a) => a[1]).sort(), ['endpoint', 'marca', 'temas']);
    for (const [, nombre, valor] of atributos) {
      assert.match(valor, /^<\?php echo (esc_attr|esc_url)\( .+ \); \?>$/, `el atributo ${nombre} debe ir escapado`);
    }
    assert.match(render, /sanitize_key\(/, 'la marca se limpia antes de compararla con la lista');
  });

  test('el plugin no menciona llaves, tokens ni credenciales', () => {
    for (const [archivo, texto] of [['cotizador-hogar.php', php], ['render.php', render], ['editor.js', editor]]) {
      assert.doesNotMatch(texto, /client_?secret|client_?id|access_token|authorization|bearer/i, archivo);
      assert.doesNotMatch(texto, /\b(?:MC|PAY|OUTBOX)_[A-Z_]+/, `${archivo} menciona una variable del .env del servidor`);
    }
  });

  test('blueprint: activa este plugin y el tema de demostración y crea una landing por marca', async () => {
    const blueprint = JSON.parse(await leer('wordpress/blueprint.json'));
    const pasos = blueprint.steps.map((s) => s.step);
    const activar = blueprint.steps.find((s) => s.step === 'activatePlugin');
    assert.equal(activar.pluginPath, 'cotizador-hogar/cotizador-hogar.php');
    const tema = blueprint.steps.find((s) => s.step === 'activateTheme');
    assert.equal(tema?.themeFolderName, 'cotizador-demo');
    assert.ok(pasos.indexOf('activateTheme') < pasos.indexOf('runPHP'), 'el tema se activa antes de crear las páginas');
    const codigo = blueprint.steps.find((s) => s.step === 'runPHP').code;
    assert.match(codigo, /foreach \( cotizador_hogar_marcas\(\) as \$id => \$nombre \)/, 'una página por cada marca del plugin');
    assert.match(codigo, /'cotizador-demo\/landing-' \. \$id/);
    assert.match(codigo, /'cotizador', 'Dos marcas', 'cotizador-demo\/dos-marcas'/);
    assert.match(blueprint.landingPage, /^\/cotizador\//);
    assert.deepEqual(blueprint.preferredVersions, { php: VERSION_PHP, wp: VERSION_WORDPRESS }, 'mismas versiones que build:wp --playground');
  });
});

describe('tema del sitio de demostración (wordpress/cotizador-demo)', () => {
  const TEMA = path.join(RAIZ, 'wordpress', 'cotizador-demo');
  let estilos;
  let patrones;
  let temporal;
  let marcasCss;

  before(async () => {
    estilos = await leer('wordpress/cotizador-demo/style.css');
    patrones = await leer('wordpress/cotizador-demo/inc/patrones.php');
    temporal = await mkdtemp(path.join(tmpdir(), 'tema-demo-'));
    await construirTemaDemo({ destino: path.join(temporal, 'marcas.css') });
    marcasCss = await readFile(path.join(temporal, 'marcas.css'), 'utf8');
  });
  after(() => rm(temporal, { recursive: true, force: true }));

  test('es un tema hijo de Twenty Twenty-Five con plantilla de página, cabecera y pie propios', async () => {
    assert.match(estilos, /^Template:\s*twentytwentyfive$/m);
    assert.match(estilos, /^Theme Name:\s*Cotizador Demo$/m);
    for (const archivo of ['functions.php', 'theme.json', 'templates/page.html', 'parts/header.html', 'parts/footer.html']) {
      assert.ok(await existe(path.join(TEMA, archivo)), `falta ${archivo}`);
    }
    JSON.parse(await leer('wordpress/cotizador-demo/theme.json'));
  });

  test('marcas.css: las mismas variables de cada tema de marca, bajo la clase .marca-<id>', async () => {
    assert.doesNotMatch(marcasCss.replace(/\/\*[\s\S]*?\*\//g, ''), /cotizador-hogar\[/, 'solo el selector de la clase .marca-<id>');
    for (const id of IDS_MARCA) {
      const original = await leer(`public/themes/${id}.css`);
      const cuerpo = original.slice(original.indexOf('{') + 1, original.indexOf('}'));
      assert.ok(marcasCss.includes(`.marca-${id} {${cuerpo}}`), `.marca-${id} no tiene las variables de public/themes/${id}.css`);
    }
    const imports = [...marcasCss.matchAll(/^@import /gm)].map((m) => m.index);
    const primeraRegla = marcasCss.search(/^\.marca-/m);
    assert.ok(imports.length > 0 && imports.every((i) => i < primeraRegla), 'los @import van antes de las reglas');
  });

  test('variablesDeMarca falla con instrucciones si el CSS no trae la regla de la marca', () => {
    assert.throws(() => variablesDeMarca('body { color: red; }', 'jelpit'), /npm run build:tokens/);
  });

  test('style.css solo usa variables de marca que existen en todas las marcas y no escribe colores de marca a mano', async () => {
    const usadas = new Set([...estilos.matchAll(/var\((--ch-[a-z0-9-]+)/g)].map((m) => m[1]));
    assert.ok(usadas.size > 5);
    for (const id of IDS_MARCA) {
      const tema = await leer(`public/themes/${id}.css`);
      for (const variable of usadas) assert.match(tema, new RegExp(`${variable}:`), `${variable} no existe en la marca ${id}`);
      const colores = new Set([...tema.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()));
      for (const color of colores) {
        if (color === '#ffffff') continue; // el blanco es neutro
        assert.ok(!estilos.toLowerCase().includes(color), `style.css escribe a mano el color ${color} de ${id}`);
      }
    }
  });

  test('los patrones insertan el bloque del plugin, una landing por cada marca de la lista del plugin', () => {
    assert.match(patrones, /cotizador_hogar_marcas\(\)/);
    assert.match(patrones, new RegExp(`<!-- wp:${bloque().name.replace('/', '\\/')} `));
    assert.match(patrones, /register_block_pattern\(\s*'cotizador-demo\/landing-' \. \$id/);
    assert.match(patrones, /register_block_pattern\(\s*'cotizador-demo\/dos-marcas'/);
    assert.match(patrones, /'marca-' \. \$id/, 'cada sección de marca lleva la clase .marca-<id>');
  });
});

/** block.json del plugin (para las pruebas del tema). */
function bloque() {
  return JSON.parse(readFileSync(path.join(PLUGIN, 'block.json'), 'utf8'));
}
