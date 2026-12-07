/**
 * Pruebas del plugin de WordPress (sin WordPress ni PHP: lo que se puede comprobar en Node).
 *  - `npm run build:wp` copia el componente y todo lo que importa, sin archivos del servidor ni archivos viejos,
 *    y cada `import` de la copia encuentra su archivo (si no, el formulario no cargaría en WordPress).
 *  - El selector de marcas del editor sale de src/shared/marcas.js y hay un tema por marca.
 *  - block.json, el PHP, editor.js y el blueprint dicen lo mismo (nombre del bloque, atributos, versión).
 *  - render.php escapa cada atributo que imprime y el plugin no menciona llaves ni tokens.
 * El recorrido real (WordPress Playground → servidor → checkout) está en wordpress/README.md.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, access, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { construirPlugin, modulosDelComponente, VERSION_PHP, VERSION_WORDPRESS } from '../../scripts/build-wp.js';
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

  test('blueprint: activa este plugin y crea un bloque por marca', async () => {
    const blueprint = JSON.parse(await leer('wordpress/blueprint.json'));
    const activar = blueprint.steps.find((s) => s.step === 'activatePlugin');
    assert.equal(activar.pluginPath, 'cotizador-hogar/cotizador-hogar.php');
    const codigo = blueprint.steps.find((s) => s.step === 'runPHP').code;
    assert.match(codigo, new RegExp(`wp:${bloque.name.replace('/', '\\/')} `));
    for (const id of IDS_MARCA) assert.match(codigo, new RegExp(`cotizador_demo_bloque\\( '${id}' \\)`), `falta la marca ${id}`);
    assert.match(blueprint.landingPage, /^\/cotizador\//);
    assert.deepEqual(blueprint.preferredVersions, { php: VERSION_PHP, wp: VERSION_WORDPRESS }, 'mismas versiones que build:wp --playground');
  });
});
