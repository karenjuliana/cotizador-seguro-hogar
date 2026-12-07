# Agregar una marca nueva al cotizador

El componente `<cotizador-hogar>` **no se toca** para agregar una marca. Una marca nueva son dos cosas:

1. Un **archivo de tokens** (`tokens/<marca>.json`): colores, tipografías, espacios y radios.
2. Una **entrada de configuración** (`src/shared/marcas.js`): nombre, responsable de los datos y política de datos.

Después se corre `npm run build:tokens` y se usa el atributo `marca="<marca>"`. Se probó con una tercera marca
ficticia («Hogar Demo», al final de este documento) sin cambiar una sola línea del componente.

## Cómo funciona

```mermaid
flowchart LR
  T["tokens/&lt;marca&gt;.json<br/>(formato DTCG)"] -- "npm run build:tokens<br/>(Style Dictionary)" --> C["public/themes/&lt;marca&gt;.css<br/>variables --ch-…"]
  C --> W["&lt;cotizador-hogar marca=&quot;&lt;marca&gt;&quot;&gt;"]
  M["src/shared/marcas.js<br/>nombre · responsable · política"] --> W
  M --> S["Servidor: solo acepta<br/>marcas de esta lista"]
```

- **Dos capas de tokens.** `paleta` guarda los colores crudos de la marca (primitivos). Los tokens **semánticos**
  (`color.accion.primario`, `color.estado.error`, `radio.boton`…) dicen *para qué* se usa cada valor y apuntan a la
  paleta. El componente usa **solo semánticos** (65 variables); así, cambiar de marca nunca obliga a tocar su CSS.
- **Un tema por marca, limitado a su componente.** Cada CSS declara sus variables dentro de
  `cotizador-hogar[marca="<marca>"]`, por eso varias marcas pueden convivir en la misma página.
- **Shadow DOM.** Los estilos del componente viven aislados: el CSS de WordPress o de otro sitio no los rompe. Las
  variables CSS sí atraviesan el Shadow DOM, y por eso el tema puede estar en la página.
- **El build revisa cada marca** y falla con un mensaje claro si falta un token, si el componente usa un primitivo o si
  una pareja de colores no cumple el contraste WCAG AA (las parejas están en `scripts/contraste.js`).

## Pasos

### 1. Crear el archivo de tokens

Copia el de una marca existente y cambia los valores:

```bash
cp tokens/jelpit.json tokens/mi-marca.json
```

- **Nombre del archivo** = id de la marca: minúsculas, números y guiones (`mi-marca`). Es también el valor del atributo
  `marca` y del campo `Marca` de la Data Extension (máximo 30 caracteres).
- **`paleta`**: pon los colores de la marca. Luego revisa a qué color de la paleta apunta cada token semántico
  (por ejemplo, `"primario": { "$value": "{paleta.lima.500}" }`).
- **Tipografía**: en `fuente.familia.texto` y `fuente.familia.titulo` va la lista de fuentes. Si la fuente se carga de
  internet, su URL (https) va en `$extensions`; el build la convierte en un `@import` dentro del tema:

  ```json
  "titulo": {
    "$value": ["Merriweather", "Georgia", "serif"],
    "$extensions": { "cotizador-hogar": { "importar": "https://fonts.googleapis.com/css2?family=Merriweather:wght@700&display=swap" } }
  }
  ```

- **No borres ni renombres tokens semánticos**: el componente los necesita todos (ver la referencia al final).
  Puedes agregar colores a la paleta libremente.

### 2. Registrar la marca en `src/shared/marcas.js`

```js
'mi-marca': Object.freeze({
  id: 'mi-marca',
  nombre: 'Mi Marca',                     // se muestra en el encabezado y en el enlace a la política
  responsable: 'Mi Marca S.A.S.',         // quien trata los datos (Ley 1581): aparece en la autorización
  politicaDatos: Object.freeze({
    url: 'https://www.mimarca.com/politica-de-datos',   // enlace de la casilla de autorización
    version: '2026-12-v1',                // se guarda en la Data Extension como prueba de la autorización
  }),
}),
```

Este archivo lo comparten el formulario y el servidor: el servidor **rechaza** cualquier marca que no esté aquí
(lista blanca), y el texto de la autorización nombra al responsable de los datos.

### 3. Generar el tema

```bash
npm run build:tokens
```

Resultado esperado:

```
✔ jelpit: public/themes/jelpit.css (87 variables)
✔ mi-marca: public/themes/mi-marca.css (87 variables)
✔ seguros-bolivar: public/themes/seguros-bolivar.css (85 variables)
```

Si algo falla, el build dice qué y dónde:

| Mensaje | Qué pasó | Qué hacer |
| --- | --- | --- |
| `falta el token --ch-color-estado-error-fondo (lo usa el componente)` | Se borró o renombró un token semántico. | Vuelve a agregarlo en `tokens/<marca>.json` con ese mismo nombre (`color.estado.error-fondo`). |
| `color-accion-primario-texto (#0b3d4a) sobre color-accion-primario-hover (#f2703d) tiene 4.02:1; WCAG AA pide al menos 4.5:1` | Esa pareja de colores no se lee bien. | Oscurece o aclara uno de los dos colores de la paleta hasta pasar el mínimo. |
| `la marca no está en src/shared/marcas.js` | Hay archivo de tokens pero falta el paso 2. | Agrega la marca a `src/shared/marcas.js`. |
| `«Mi_Marca» no sirve como nombre de marca` | El nombre del archivo tiene mayúsculas, espacios o guiones bajos. | Renombra el archivo: `tokens/mi-marca.json`. |

Los CSS de `public/themes/` son archivos generados (no se editan a mano) y se versionan para que la demo funcione sin
correr el build.

### 4. Usar la marca

```html
<link rel="stylesheet" href="themes/mi-marca.css">
<script type="module" src="src/client/cotizador-hogar.js"></script>

<cotizador-hogar marca="mi-marca" endpoint="/api/cotizaciones"></cotizador-hogar>
```

O, sin el `<link>`, con el atributo `temas` (el componente agrega el CSS de su marca a la página):

```html
<cotizador-hogar marca="mi-marca" temas="themes/" endpoint="/api/cotizaciones"></cotizador-hogar>
```

En WordPress, después del build, vuelve a copiar los recursos al plugin con `npm run build:wp`. El mismo comando
prepara los colores de la marca para el sitio de demostración: al abrir Playground aparece su landing
(`/<id>/`), con títulos genéricos que se pueden personalizar en `wordpress/cotizador-demo/inc/patrones.php`.

### 5. Comprobar

```bash
npm test                          # incluye: cada marca define todo y cumple el contraste
node scripts/servidor-demo.js     # demo sin servidor, con respuestas simuladas
```

Abre `http://localhost:8080/?marca=mi-marca` y recorre los estados con el selector «Respuesta del servidor»
(éxito, pago rechazado, pasarela lenta, registro demorado…).

## Ejemplo probado: «Hogar Demo» (marca ficticia)

Para comprobar este procedimiento se creó, en una copia del proyecto, la marca ficticia `hogar-demo`:

- **Tokens:** se partió de `tokens/jelpit.json` y se cambiaron 7 colores de la paleta (petróleo `#0B3D4A` y coral
  `#FF8A5B`), la fuente de los títulos (Merriweather, con serifa) y los radios (botones de 8 px en vez de píldora).
- **Configuración:** una entrada en `src/shared/marcas.js`.
- **Componente:** 0 líneas cambiadas.

El build detectó un problema real en la primera versión de la paleta: el texto oscuro sobre el coral del botón al pasar
el mouse daba **4,02:1**. Se aclaró ese coral (`#FFA585`) y la marca pasó todas las revisiones y las pruebas. El
formulario se vio con sus propios colores, su tipografía y sus esquinas, en todos los estados.

## Si llega el Figma

Los tokens actuales de Seguros Bolívar y Jelpit son **aproximados**: salen de la identidad pública de cada marca
(variables CSS de sus sitios oficiales, revisadas el 6 de diciembre de 2026) porque el Figma no llegó. Cuando llegue:

1. Exporta las variables de Figma en formato DTCG (por ejemplo, con el plugin Tokens Studio o la exportación de
   variables de Figma).
2. Reemplaza los valores de `paleta` y, si cambia, a qué apunta cada semántico en `tokens/<marca>.json`.
   Conserva los **nombres** de los tokens semánticos.
3. Corre `npm run build:tokens` y `npm test`.

## Referencia: tokens semánticos que usa el componente

Cada nombre se convierte en una variable CSS con el prefijo `--ch-` (por ejemplo, `color.accion.primario` →
`--ch-color-accion-primario`).

| Grupo | Tokens | Dónde se ven |
| --- | --- | --- |
| `color.texto` | `principal`, `secundario`, `enlace` | Textos, ayudas, enlace a la política |
| `color.superficie` | `base`, `sutil`, `campo` | Tarjeta, caja de autorización y número de cotización, fondo de los campos |
| `color.borde` | `base`, `campo`, `campo-hover`, `foco` | Borde de la tarjeta y de los campos, anillo de foco |
| `color.accion` | `primario`, `primario-hover`, `primario-texto`, `secundario`, `secundario-hover`, `secundario-texto` | Botón principal («Cotizar», «Reintentar pago») y secundario («Ir al pago ahora») |
| `color.control` | `marcado` | Casilla de autorización marcada |
| `color.encabezado` | `fondo`, `texto`, `marca`, `acento` | Encabezado con el nombre de la marca y su franja de color |
| `color.estado` | `error`, `exito`, `aviso`, `info` y su `-fondo` | Errores de campo, avisos y pantallas de resultado |
| `fuente` | `familia.texto`, `familia.titulo`, `peso.*` (`regular`, `medio`, `negrita`, `titulo`, `boton`), `tamano.*` (`xs` a `xl`), `interlineado.texto`, `interlineado.titulo` | Toda la tipografía |
| `espacio` | `xxs`, `xs`, `sm`, `md`, `lg` | Márgenes, rellenos y separaciones |
| `radio` | `campo`, `boton`, `tarjeta`, `aviso` | Esquinas |
| `borde.ancho` | `base`, `campo`, `foco`, `acento` | Grosor de bordes, del foco y de la franja del encabezado |
| `sombra` | `tarjeta` | Sombra de la tarjeta |
| `tamano` | `control`, `casilla`, `icono`, `icono-resultado`, `contenido-max`, `columna-min` | Alto de campos y botones (48 px táctiles), íconos, ancho máximo y punto en que el formulario pasa a dos columnas |
| `movimiento` | `rapido`, `giro` | Transiciones e indicador de carga |
