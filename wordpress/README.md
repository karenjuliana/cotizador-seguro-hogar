# Bloque de WordPress «Cotizador Seguro de Hogar»

El mismo formulario de la página demo, como bloque del editor de WordPress (Gutenberg): se inserta en cualquier
página y la marca (Seguros Bolívar o Jelpit) se elige en el panel lateral. El bloque solo **envuelve** el Web
Component `<cotizador-hogar>`: la validación, los estados y el envío son los mismos, y los datos viajan **solo**
al servidor propio (Node). WordPress no guarda ni conoce llaves, tokens ni credenciales.

![El bloque en el editor de WordPress](../docs/capturas/wordpress-editor-jelpit.png)

## Probarlo en 3 pasos (WordPress Playground, sin instalar PHP ni bases de datos)

Requisitos: lo mismo que el resto del proyecto (Node ≥ 22.13, `npm install`, `.env` creado) y conexión a internet
la primera vez (Playground descarga WordPress y su traducción al español).

1. **Mockoon** (la API simulada), en una terminal: `npm run mock`
2. **Servidor propio**, en otra terminal: `npm start`. En el `.env`, `ALLOWED_ORIGINS` debe incluir el origen de
   WordPress Playground, `http://127.0.0.1:9400` (y `http://localhost:9400` si lo abres con ese nombre).
3. **WordPress**, en una tercera terminal:

   ```bash
   npm run build:wp -- --playground
   ```

   Copia el componente al plugin, prepara el tema del sitio de demostración y abre WordPress 7.1 en
   <http://127.0.0.1:9400/cotizador/> con la sesión de administrador ya iniciada. Ctrl + C lo detiene. Cada
   arranque crea un sitio nuevo y limpio.

El comando equivale a `npm run build:wp` seguido de:

```bash
npx -y @wp-playground/cli@3.1.67 server --wp=7.1 --php=8.3 --port=9400 \
  --mount=./wordpress/cotizador-hogar:/wordpress/wp-content/plugins/cotizador-hogar \
  --mount=./wordpress/cotizador-demo:/wordpress/wp-content/themes/cotizador-demo \
  --blueprint=./wordpress/blueprint.json --login
```

[`blueprint.json`](blueprint.json) es la receta del sitio de demostración: activa el plugin y el tema
[`cotizador-demo`](#sitio-de-demostración-tema-cotizador-demo), pone el sitio en español de Colombia, quita la
guía de bienvenida del editor y el contenido de ejemplo de WordPress, y crea una página por marca más una con
todas:

| Página | Qué muestra |
| --- | --- |
| `/cotizador/` «Dos marcas» | El mismo bloque una vez por marca, lado a lado (cada una con su tema, sin mezclarse), y qué pasa al cotizar |
| `/seguros-bolivar/` | Landing de Seguros Bolívar: portada con el formulario, coberturas, pasos, preguntas frecuentes y cierre |
| `/jelpit/` | La misma landing con la marca Jelpit |

Para ver el bloque en el editor: «Editar página» en la barra superior, o <http://127.0.0.1:9400/wp-admin/edit.php?post_type=page>.
Para agregarlo a otra página: botón **+** → busca «Cotizador» → elige la marca en el panel **Cotizador**.

## Cómo está hecho

```
wordpress/
  blueprint.json            receta de WordPress Playground (sitio de demostración)
  cotizador-demo/           tema hijo de Twenty Twenty-Five, solo para el sitio de demostración (ver abajo)
  cotizador-hogar/          el plugin (esta carpeta es la que se instala en WordPress)
    cotizador-hogar.php     registra el módulo del componente, el script del editor y el bloque
    block.json              nombre, atributos (marca, endpoint) y archivos del bloque
    render.php              HTML de la página publicada: <cotizador-hogar> con los atributos escapados
    editor.js               panel «Cotizador» y vista previa en el editor (JavaScript plano, sin compilar)
    editor.css              marco de la vista previa (solo en el editor)
    assets/                 generada por npm run build:wp (no se versiona)
      client/  shared/      el Web Component y lo que importa (copias idénticas de src/)
      themes/               un CSS por marca (copias de public/themes/, generados desde tokens/)
      marcas.json           id y nombre de cada marca (desde src/shared/marcas.js)
```

- **Bloque dinámico.** En la base de datos de WordPress solo quedan los atributos
  (`<!-- wp:cotizador-hogar/cotizador {"marca":"jelpit"} /-->`). `render.php` arma el HTML en cada visita, así que
  al actualizar el componente (`npm run build:wp`) todas las páginas usan la versión nueva sin volver a editarlas.
- **Sin paso de compilación.** `editor.js` usa las funciones globales de WordPress (`wp.blocks`, `wp.element`…)
  en lugar de JSX: no hace falta `@wordpress/scripts` ni webpack.
- **El componente se carga solo donde hay un bloque**, como módulo (`<script type="module">`), una sola vez
  aunque la página tenga varios. Cada instancia carga el CSS de su marca (atributo `temas`).
- **Vista previa real en el editor.** El editor muestra el mismo `<cotizador-hogar>`, *inerte* (no se puede llenar
  mientras se edita), y cambia al instante al elegir otra marca. El componente se carga dentro del iframe del
  editor porque un elemento personalizado solo existe en la ventana que lo define.
- **Una sola fuente de verdad.** Las opciones del selector «Marca» salen de `src/shared/marcas.js`. Para agregar
  una marca: [docs/agregar-marca.md](../docs/agregar-marca.md) y luego `npm run build:wp`.
- **Por qué copiar los archivos y no cargarlos desde el servidor Node:** el servidor responde con
  `Cross-Origin-Resource-Policy: same-origin` (el navegador no deja que otro sitio use sus JS y CSS) y, además,
  así el plugin queda completo para instalarlo en cualquier WordPress.

## Sitio de demostración (tema `cotizador-demo`)

El plugin es el producto: se instala en cualquier WordPress y no depende de ningún tema. Para mostrarlo en un
contexto realista, el sitio de Playground usa un **tema hijo de Twenty Twenty-Five** que arma las páginas
alrededor del bloque, como lo haría un equipo de marketing con una landing de campaña.

```
cotizador-demo/
  style.css            base neutra del sitio y diseño de las secciones (cabecera, portada, tarjetas, pasos…)
  theme.json           anchos de contenido (720 px) y de secciones anchas (1200 px)
  functions.php        carga los estilos en la página y en el editor
  templates/page.html  páginas sin título automático: cada una trae su propia portada
  parts/               cabecera y pie en español (el menú sale de las páginas publicadas)
  inc/patrones.php     landing por marca y página «Dos marcas», como patrones de bloques
  assets/marcas.css    generado por npm run build:wp (no se versiona)
```

- **Los colores de la página también salen de los tokens.** `npm run build:wp` copia las variables de cada
  `public/themes/<marca>.css` (generadas desde `tokens/<marca>.json`) bajo la clase `.marca-<id>`. La portada, los
  íconos, los pasos y la franja de cierre usan esas variables: si cambian los tokens de una marca (por ejemplo,
  cuando llegue el Figma), cambian el formulario **y** su landing. `style.css` no escribe ningún color de marca a
  mano; solo la base neutra del sitio (cabecera, pie y fondos grises).
- **Una landing por marca, sin tocar el tema.** Los patrones se arman con la lista de marcas del plugin
  (`cotizador_hogar_marcas()`): al agregar una marca al proyecto aparece su landing. Los títulos de portada de
  Seguros Bolívar y Jelpit son propios; una marca nueva usa unos genéricos con su nombre.
- **Bloques del núcleo, editables.** Las secciones son grupos, columnas, títulos, párrafos, listas, botones y
  detalles (preguntas frecuentes) con clases del tema. El editor las abre sin avisos de «contenido inesperado»
  (comprobado en WordPress 7.1: los 171 bloques de las tres páginas son válidos) y se ven igual que publicadas.
- **Patrones reutilizables.** Además de crear las páginas, quedan en el insertador del editor (categoría
  «Cotizador Seguro de Hogar») y se ofrecen al crear una página nueva: otra campaña parte de la misma landing.
- **Contenido honesto.** Las coberturas son ejemplos de un seguro de hogar y la página lo dice; las preguntas
  frecuentes repiten las reglas reales del formulario (rango del valor del inmueble, pasaporte con letras, pago
  que se puede reintentar). El pie aclara que Marketing Cloud y la pasarela son simulados.

## Seguridad

| Riesgo | Qué hace el plugin |
| --- | --- |
| Llaves o tokens en el navegador | El plugin no los tiene: solo conoce la URL del servidor propio, que guarda las credenciales de Marketing Cloud y de la pasarela. |
| Código inyectado por un atributo | `render.php` escapa cada atributo: `esc_attr` para la marca y `esc_url` (el `esc_attr` para direcciones, que además descarta `javascript:`) para las URL. La marca pasa por `sanitize_key` y debe estar en la lista de marcas. |
| Alguien con permiso de editar páginas desvía los datos a otro servidor | El `endpoint` de un bloque solo se acepta si va al **mismo servidor** (esquema, host y puerto) que el del sitio; si no, se usa el del sitio y el editor muestra un aviso. Tampoco se aceptan URL con usuario y clave. |
| Otro sitio usa el formulario contra nuestro servidor | El servidor solo acepta los orígenes de `ALLOWED_ORIGINS` (CORS). |
| Marca mal configurada | Quien visita no ve un formulario roto; quien puede editar el sitio ve un aviso con la causa. |

Comprobado en WordPress 7.1 (Chrome sin ventana): una marca con `"><script>`, un endpoint `javascript:`, uno de
otro servidor y uno con usuario y clave terminan, respectivamente, en un aviso solo para editores y en el
endpoint del sitio. Las comillas y etiquetas dentro de una URL se eliminan.

## Configuración en un WordPress real

1. `npm run build:wp` y comprime la carpeta `wordpress/cotizador-hogar/` (por ejemplo
   `cd wordpress && zip -r cotizador-hogar.zip cotizador-hogar`). En WordPress: *Plugins → Añadir nuevo → Subir plugin*.
   Requiere WordPress ≥ 6.5 (módulos de JavaScript) y PHP ≥ 7.4.
2. En `wp-config.php`, la URL del servidor propio (por HTTPS en producción):

   ```php
   define( 'COTIZADOR_HOGAR_ENDPOINT', 'https://cotizador.ejemplo.com/api/cotizaciones' );
   ```

   Sin esta línea se usa `http://localhost:3000/api/cotizaciones`. Si el valor no es una URL http(s) válida, el
   escritorio de WordPress lo avisa.
3. En el `.env` del servidor, agrega el origen del sitio de WordPress a `ALLOWED_ORIGINS`
   (p. ej. `https://www.ejemplo.com`).

## Si algo falla

| Síntoma | Causa y solución |
| --- | --- |
| «No pudimos conectarnos con el servidor» | El servidor propio no está corriendo (`npm start`), o el origen de WordPress no está en `ALLOWED_ORIGINS`: el log del servidor dice `cors.rechazado` con el origen que falta. |
| «Hiciste varios intentos seguidos» | Límite de 30 envíos cada 10 minutos por IP (la demo y WordPress comparten la IP 127.0.0.1). Reiniciar el servidor lo pone en cero. |
| El editor dice «Faltan los archivos del formulario» | Falta `npm run build:wp` (la carpeta `assets/` no se versiona). |
| Playground no arranca: puerto 9400 en uso | Otro Playground sigue abierto: ciérralo (Ctrl + C) o `lsof -ti tcp:9400 \| xargs kill`. El puerto es fijo porque su origen está en `ALLOWED_ORIGINS`. |
| Avisos `EBADENGINE` o «Error downloading translations» al arrancar | Inofensivos: Playground CLI 3.1.67 pide Node ≥ 24.18 (funciona con 24.14) y algunos temas no tienen traducción a es_CO. |

## Pruebas

`npm test` incluye [`test/wordpress/plugin.test.js`](../test/wordpress/plugin.test.js): el build copia el
componente y todo lo que importa (byte a byte, sin código del servidor ni archivos viejos) y falla con
instrucciones si falta un tema; `block.json`, el PHP, `editor.js` y el blueprint coinciden; `render.php` escapa
cada atributo; y el plugin no menciona llaves ni tokens. Del tema de demostración: `marcas.css` trae las mismas
variables de cada tema de marca; `style.css` solo usa variables que existen en todas las marcas y no escribe a
mano ningún color de marca; y los patrones crean una landing por cada marca del plugin.

El recorrido completo se comprobó con WordPress 7.1 en Playground, el servidor propio y Mockoon: desde
`/seguros-bolivar/` y desde `/jelpit/` el envío llega al checkout simulado, también con la pasarela lenta (8 s) y
con un pago rechazado seguido de «Reintentar pago». El navegador solo llamó a `http://localhost:3000/api/cotizaciones`.

| Página «Dos marcas» | Éxito antes de ir al pago | Editor: la marca se elige en el panel |
| --- | --- | --- |
| ![](../docs/capturas/wordpress-pagina-dos-marcas.png) | ![](../docs/capturas/wordpress-exito-jelpit.png) | ![](../docs/capturas/wordpress-editor-seguros-bolivar.png) |
