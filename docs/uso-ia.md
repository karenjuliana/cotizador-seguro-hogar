# Uso de inteligencia artificial

Registro de qué herramienta de IA se usó, en qué fase y para qué. Alimenta la diapositiva «Uso de IA» de la
presentación. Cada fase agrega su entrada al terminar.

| Fecha | Fase | Herramienta | Para qué se usó | Qué verificó o decidió la persona |
| --- | --- | --- | --- | --- |
| 2026-12-06 | 0 · Entorno y preguntas | Claude Code (modelo Claude Opus 5.5) | Ordenar los insumos, crear `.gitignore`, `.env` y `.env.example` (sin valores), `package.json` con dependencias y scripts, levantar Mockoon, probar los `curl` del LEEME y sondear los contadores del mock (30 llamadas a la DE y 16 a la pasarela), README inicial y borrador del correo de preguntas. | Nombre y visibilidad del repositorio en GitHub; revisión y envío del correo de preguntas. |
| 2026-12-06 | 1 · Data Extension y contrato de datos | Claude Code (modelo Claude Opus 5.5) con un subagente de investigación web | Diseñar la Data Extension `LEADS_HOGAR` y documentarla (`docs/data-extension.md`); verificar tipos, límites, retención y envío contra la ayuda oficial de Salesforce, los artículos de la Ley 1581 de 2012 y el Decreto 1377 de 2013, y los códigos DANE de las ciudades; escribir el contrato de datos compartido (`src/shared/`: validación, ciudades, marcas y armado de la fila) y 201 pruebas automáticas (reglas, esquema estricto e inyección); probar la fila contra la API simulada (inserción y actualización responden 200). | Revisar el diseño y los supuestos (lista de ciudades, retención de 180 días, Subscriber Key, responsable y política de cada marca, texto de autorización) antes de sustentarlos. |
| 2026-12-06 | 2 · Tokens de diseño y componente | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Extraer colores, tipografías y radios de las hojas de estilo públicas de segurosbolivar.com y jelpit.com; escribir los tokens DTCG de las dos marcas (paleta + semánticos), el build con Style Dictionary (con revisión automática de tokens faltantes y contraste WCAG AA), el Web Component `<cotizador-hogar>` con todos sus estados, la demo con respuestas simuladas, `docs/agregar-marca.md` y 26 pruebas. Verificar en Chrome cada estado de las dos marcas, el móvil (320 y 390 px), el foco, el doble clic y la reutilización de la clave de idempotencia; probar el procedimiento con una tercera marca ficticia. | Revisar que las dos marcas se reconozcan (los tokens son aproximados hasta que llegue el Figma) y los textos de cada estado. |
| 2026-12-06 | 3 · Servidor propio y Data Extension | Claude Code (modelo Claude Opus 5.5) | Diseñar y escribir el servidor Express (`src/server/`): configuración validada, gestor de token, cliente de la Data Extension con reintentos, idempotencia y cola de pendientes cifrada en SQLite, CORS con lista blanca y logs sin datos personales; 91 pruebas automáticas contra un Marketing Cloud simulado con las mismas reglas del mock; recorrido real contra Mockoon (token vencido, 503, doble clic, Mockoon detenido → cola → entrega automática) y búsqueda de datos personales en los logs y en la base local (cero coincidencias). | Revisar los códigos de respuesta y los tiempos de la cola (de 10 s a 5 min entre rondas), y decidir cuánto tiempo se conservan los datos cifrados cuando se conecte el pago. |
| 2026-12-06 | 4 · Conexión con la API de pago | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Diseñar y escribir el cliente de la pasarela (enlace de pago con reintento único y la misma `reference`, verificación del enlace antes de redirigir), la actualización de `EstadoPago` en la Data Extension, el reintento de solo el pago (`POST /api/cotizaciones/:id/pago`) y su paso por la cola; 60 pruebas automáticas nuevas (378 en total) contra una pasarela simulada con las reglas del mock; recorrido real contra Mockoon (15 llamadas a la pasarela: demoras de 8 s, rechazos en las llamadas 4, 8 y 14, reintento) y en Chrome hasta el checkout simulado; búsqueda de datos personales, tokens y enlaces de pago en los logs y en la base local (cero coincidencias). | Revisar cuánto tiempo se conservan los datos cifrados para reintentar un pago rechazado (24 h) y confirmar con la empresa si la pasarela real usa el mismo token y si sus enlaces pueden venir de otro dominio. |
| 2026-12-06 | 5 · Fallos, seguridad y pruebas | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Endurecer el servidor (helmet con CSP estricta, límite de peticiones por IP, `Content-Type` JSON obligatorio, campo trampa contra bots, API sin caché); agregar al formulario el aviso «Esta cotización ya venció» (`410`) con «Volver a cotizar»; 36 pruebas automáticas nuevas (414 en total); escribir `docs/fallos-y-seguridad.md` (tabla de fallos con su prueba, cómo provocar cada fallo con el mock, medidas de seguridad); buscar los valores reales del `.env` en los archivos versionables y en todo el historial de git (cero coincidencias); `npm audit`; recorrido real contra Mockoon (token vencido, pasarela lenta, 422 y reintento, doble clic, cola con Mockoon detenido, campo trampa, 415, inyección, límite por IP) y en Chrome con la CSP activa (sin bloqueos en la consola, envío real hasta el checkout). | Revisar los textos nuevos que ve la persona y el límite de 30 peticiones cada 10 minutos por IP, y decidir si el campo trampa responde con un error visible (elegido: ningún lead se pierde en silencio) o con un éxito falso. |
| 2026-12-06 | 6 · Bloque de WordPress | Claude Code (modelo Claude Opus 5.5), WordPress Playground CLI y Google Chrome sin ventana manejado por la IA | Diseñar y escribir el plugin `wordpress/cotizador-hogar/` (bloque dinámico con `block.json`, `render.php` con atributos escapados, editor en JavaScript plano con vista previa real del formulario y selector de marca), el build `npm run build:wp` (sigue los `import` del componente y copia temas y marcas) y el *blueprint* de WordPress Playground con páginas de demostración; revisar la sintaxis PHP con el PHP de Playground (7.4 y 8.3, sin instalar PHP); 12 pruebas automáticas nuevas (426 en total); recorrido real en WordPress 7.1 con el servidor propio y Mockoon (envío desde cada marca hasta el checkout, también con pasarela lenta y con pago rechazado + reintento), `render.php` con valores hostiles, búsqueda de datos personales en el log (cero coincidencias) y capturas del editor y de la página publicada. | Revisar que el bloque se entienda en el editor y decidir si el `endpoint` de cada bloque puede apuntar a cualquier servidor (elegido: solo al mismo servidor configurado para el sitio). |
| 2026-12-06 | 7 · Documentación y diagramas | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Reescribir el `README.md` para quien evalúa (qué resuelve, cómo correrlo paso a paso, cómo provocar cada fallo, API del servidor, supuestos y hallazgos, matriz requisito → evidencia); dibujar en Mermaid el diagrama de arquitectura y dos diagramas de secuencia del flujo con sus fallos, revisando el orden real de los pasos en el código del servidor; exportarlos a PNG para la presentación (`docs/diagramas/`); comprobar cada afirmación del README contra el código y los logs reales de las fases anteriores; probar los `curl` del README contra un servidor aislado; revisar los 93 enlaces y anclas de la documentación con un verificador (cero rotos) y buscar los secretos del `.env` en los archivos cambiados (cero coincidencias). | Revisar que el README se entienda sin conocer el proyecto y que los supuestos y preguntas a la empresa sean los que quiere sustentar. |
| 2026-12-06 | Ajuste · Número de documento del pasaporte | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Implementar la decisión de la persona: el pasaporte acepta 6 a 12 letras o números y la cédula y la cédula de extranjería, solo dígitos. Regla compartida en `src/shared/validation.js` (el número se valida con el tipo de documento como contexto, en el formulario y en el servidor); filtro en el formulario que solo deja escribir lo que admite el tipo, con teclado, mayúsculas y ayuda según el tipo; 34 pruebas automáticas nuevas (460 en total), entre ellas inyección con pasaporte y la fila de la Data Extension (`PAAB123456`); recorrido en Chrome del campo (teclear, pegar, cambiar de tipo con letras escritas, envío con pasaporte); actualización de la documentación. | **Decidió** que el pasaporte acepte letras porque así son los pasaportes reales, y que se presente como un problema identificado en el paquete y como una decisión de diseño. |
| 2026-12-06 | 8 · Evidencias: capturas y video | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Tomar 24 capturas del componente en las dos marcas (vacío, error, cargando, éxito, pago rechazado, los demás fallos, pasaporte con letras, celular y las dos marcas lado a lado) con un script temporal que llena el formulario como una persona y espera cada estado, usando las respuestas simuladas de la demo para no mover los contadores del mock; escribir el índice `docs/capturas/README.md`; calcular qué envío cae en cada fallo y ensayar el guion completo del video en una copia aislada del servidor y del mock (otros puertos y otra base), midiendo tiempos y eventos del log; preparar una vista resumida y legible de los logs para el video con `jq`, y comprobar que el log completo no contiene los datos inventados que se escriben en cámara (cero coincidencias); al final, revisar el video ya subido: que el enlace abre sin iniciar sesión, que dura menos de 5 minutos (4:40) y que el log de la grabación tiene cero datos personales. | Grabar y narrar el video, revisar que no se vea nada sensible, subirlo y comprobar que el enlace abre sin iniciar sesión; revisar que las capturas representen bien las dos marcas. |
| 2026-12-06 | Ajuste · Diseño del sitio de WordPress | Claude Code (modelo Claude Opus 5.5), WordPress Playground CLI y Google Chrome sin ventana manejado por la IA | Diseñar y escribir el tema hijo `wordpress/cotizador-demo/` (Twenty Twenty-Five): cabecera y pie en español, una landing por marca (portada con el formulario, coberturas, pasos, preguntas frecuentes y cierre) y la página «Dos marcas», como patrones de bloques del núcleo; extender `npm run build:wp` para que los colores de cada landing salgan de los mismos tokens del formulario (`assets/marcas.css`); actualizar el *blueprint* (activa el tema, quita el contenido de ejemplo y crea las páginas con los patrones); 5 pruebas nuevas (465 en total); revisar en Chrome las tres páginas en escritorio, 860 px y celular, comprobar en el editor de WordPress 7.1 que los 171 bloques son válidos y rehacer las cinco capturas de WordPress (las dos de éxito con un envío real desde cada landing hasta el enlace de pago; el log no guardó ninguno de los datos escritos). | Pedir un diseño más elaborado antes de grabar el video y revisar que el sitio represente bien a las dos marcas. |
| 2026-12-07 | 9 · Presentación | Claude Code (modelo Claude Opus 5.5) y Microsoft PowerPoint manejado por la IA | Armar con pptxgenjs la presentación de 14 diapositivas (`presentacion/`): tema con los colores de las dos marcas, diseños de diapositiva y secciones para que se pueda editar en PowerPoint, la arquitectura dibujada con formas, las tablas de la Data Extension, recortes de las capturas de la Fase 8 con texto alternativo y notas del orador con tiempos que suman 10 minutos; exportar el PDF con PowerPoint y devolver con un script el ancla (`#…`) que PowerPoint quita de los enlaces; revisar cada página como imagen y corregir textos montados o partidos; comprobar que el PDF tiene los mismos 56 enlaces del .pptx, que el video y el repositorio abren sin iniciar sesión, que las fuentes van incrustadas y que ninguno de los dos archivos contiene las credenciales del `.env`. | Elegir PowerPoint + PDF (el PDF va en el correo), dar el nombre y la fecha de la portada, indicar que el pasaporte, la falta de Figma y los demás hallazgos van en «Supuestos y preguntas», revisar el contenido y presentarlo. |

## Hallazgos de la Fase 0 que la IA ayudó a detectar

- El mock cuenta **todas** las llamadas, también las fallidas, y tiene un orden de prioridad entre reglas.
  Esto define cómo se diseñan los reintentos del servidor.
- El plan pedía Node 18, pero `node:sqlite` y Style Dictionary 5 exigen Node 22: se fijó `>=22.13` en `package.json`.
- `npm audit` muestra alertas solo en herramientas de desarrollo (Mockoon y Style Dictionary); la corrección
  automática rompería Mockoon, así que se documentó en vez de aplicarla.

## Hallazgos de la Fase 1 que la IA ayudó a detectar

- **Zona horaria de SFMC:** Marketing Cloud guarda los campos Date sin zona y genera sus fechas en hora central de
  EE. UU. sin horario de verano (UTC−6). Si el servidor enviara UTC, `FechaCreacion` (la pone SFMC) y
  `FechaActualizacion` (la pone el servidor) quedarían con 6 horas de diferencia en una fila recién creada; por eso
  todas las fechas se envían en hora de SFMC.
- **Retención:** solo se puede activar al crear la Data Extension, y con «registros individuales» cada fila se
  cuenta desde su creación (una nueva cotización no reinicia el plazo).
- **Responsable de Jelpit:** según el pie de página de su sitio, el servicio lo ofrece Banco Davivienda S.A. y
  enlaza la política de Davivienda; el texto de autorización nombra a ese responsable.
- **Errata en la ayuda de SFMC:** el máximo de `Number` aparece como 2.147.483.648; el real es 2.147.483.647.
  En cualquier caso, `ValorInmueble` (hasta 3.000.000.000) necesita `Decimal`.
- Verificación cruzada: la IA investigó en fuentes oficiales (ayuda de Salesforce, Secretaría del Senado, Función
  Pública, datos.gov.co), citó cada dato y marcó lo que no pudo confirmar (p. ej. si SFMC admite `Decimal` con
  escala 0), y el documento lo dice así en vez de afirmarlo.

## Hallazgos de la Fase 2 que la IA ayudó a detectar

- **Las dos marcas ya trabajan con tokens:** Jelpit publica en su sitio las variables de color del sistema de diseño
  del grupo (`--sb-ui-color-primary-base: #2e0063`, `--sb-ui-color-secondary-base: #82e778`…), y ese mismo sistema
  declara «Roboto Condensed» como respaldo de la fuente propietaria «Bolivar Condensed». Los tokens del proyecto
  parten de esos valores públicos.
- **Botón primario de Jelpit:** es verde lima con texto morado (no morado con texto blanco); en Seguros Bolívar es
  verde con texto blanco y el secundario amarillo con texto verde. Esto hace que las dos marcas se distingan a simple vista.
- **Accesibilidad desde los tokens:** el rojo de error del sistema del grupo (`#dc3545`) apenas llega a 4,5:1 sobre
  blanco y no lo alcanza sobre fondo rosado; se usó un tono más oscuro del mismo sistema. El build revisa 20 parejas
  de colores en cada marca y, al probar la tercera marca, detectó un 4,02:1 que se corrigió antes de publicarla.
- **Botón «deshabilitado» sin perder el foco:** mientras carga, el botón usa `aria-disabled` en vez de `disabled`,
  para que el lector de pantalla no pierda su lugar; los clics repetidos se ignoran y la clave de idempotencia se
  reutiliza si el envío se repite con los mismos datos (comprobado: tras un corte de red, el reintento llevó la misma clave).

## Hallazgos de la Fase 3 que la IA ayudó a detectar

- **El mock solo revisa la primera fila del arreglo** (`$[0]`) que recibe la Data Extension. El servidor envía una
  fila por llamada: así cada lead recibe su propia respuesta y su propio reintento.
- **Guardar antes de enviar (patrón *outbox*):** el lead se guarda cifrado en la base local *antes* de llamar a
  Marketing Cloud. Si se guardara solo cuando la llamada falla, un corte del servidor justo en medio lo perdería.
- **Doble clic simultáneo:** dos peticiones con la misma `Idempotency-Key` pueden llegar al mismo tiempo; la
  segunda espera el resultado de la primera en lugar de llamar otra vez (probado: 5 envíos a la vez → 1 llamada).
- **Una clave reutilizada con otros datos se rechaza (409)** sin guardar esos datos: se compara una huella con
  llave (HMAC) de los datos, no los datos.
- **El error de «JSON inválido» de Express cita parte del cuerpo recibido** (podría traer un correo o un documento):
  el log registra solo el tipo de error, nunca su mensaje.
- **Las credenciales no aparecen aunque alguien imprima la configuración** por error: quedan como propiedades
  ocultas del objeto. Además, el logger elimina cualquier campo con nombre sensible antes de escribir la línea.
- **Comprobado contra el mock real:** con Mockoon recién iniciado, el envío 5 recibe `401 Token expired` (se renueva
  el token y se reintenta), el 6 recibe `503` (reintento a los 0,5 s) y el 8 otra vez `401`; los ocho terminan
  guardados. Con Mockoon detenido, el lead queda en cola y se entrega solo al volver.

## Hallazgos de la Fase 4 que la IA ayudó a detectar

- **Verificar el enlace antes de redirigir:** se compara el *origen* completo (esquema + host + puerto) del
  `payment_url` con `PAY_BASE_URL`, no solo el nombre del host. Así se rechazan también un cambio de `https` a
  `http`, otro puerto del mismo equipo y trucos como `http://localhost:3001@sitio-falso.com` (el navegador lo lee
  como el sitio falso). Además, la `reference` de la respuesta debe ser la de la cotización.
- **El pago nunca se pide si el lead no quedó guardado**, y la persona no espera a Marketing Cloud para pagar: si la
  actualización de `EstadoPago` falla, recibe igual su enlace y la cola envía la actualización después.
- **Un solo trabajo de pago por cotización:** evita que un doble clic en «Reintentar pago» llame dos veces a la
  pasarela y que dos actualizaciones de la misma fila lleguen a la Data Extension en desorden (p. ej. `RECHAZADO`
  después de `ENLACE_GENERADO`).
- **Datos mínimos:** el servidor conserva la fila cifrada solo hasta generar el enlace (para poder reintentar el pago
  sin volver a llenar el formulario); con el enlace generado la borra, y un pago rechazado que nadie reintenta se
  purga a las 24 h. El enlace de pago tampoco va a los logs: es la «llave» para pagar esa cotización.
- **Con dos llamadas por envío, una prueba de la Fase 3 habría quedado en un ciclo infinito** (esperaba que la
  siguiente llamada a la DE fuera múltiplo de 5, y con saltos de 2 o 3 nunca llegaba): se reescribió para provocar
  el `401` en una llamada exacta.
- **Comprobado contra el mock real y en Chrome:** la llamada lenta de la pasarela tarda 8,0 s; el aviso «Estamos
  generando tu enlace de pago…» aparece a los 3,0 s y la redirección al checkout ocurre 1,5 s después del éxito. El
  rechazo (`422`) muestra «Tu cotización está guardada, pero el pago fue rechazado» y el reintento lleva al checkout.

## Hallazgos de la Fase 5 que la IA ayudó a detectar

- **El reintento de pago después de 24 h mostraba un aviso falso de conexión** («revisa tu conexión»), cuando el
  problema era que la cotización había vencido. Ahora tiene su propio panel y un botón que vuelve al formulario con
  los datos. Ese botón usa una **clave de idempotencia nueva**: con la anterior, el servidor habría devuelto otra vez
  la misma cotización vencida y la persona habría quedado en un ciclo.
- **Bajar `PAY_TIMEOUT_MS` no sirve para mostrar «pasarela no responde» con el mock** (comprobado): la llamada lenta
  se agota, pero el reintento usa el número siguiente del contador, que nunca es lento, y termina en éxito o en `422`.
  Para la demostración se apunta `PAY_BASE_URL` a un puerto sin nada.
- **Exigir `Content-Type: application/json` es una defensa, no un detalle:** un formulario HTML de otro sitio puede
  enviar texto plano sin que el navegador pida permiso (sin *preflight* CORS); con JSON obligatorio, ese permiso se
  pide y la lista blanca lo niega.
- **Una CSP estricta puede romper la página sin que ninguna prueba lo note:** por eso se comprobó en Chrome (cero
  bloqueos en la consola) y se agregaron pruebas que fallan si una página trae código en línea o si un tema de marca
  importa una fuente de un origen que la CSP no permite.
- **El campo trampa responde con un error visible y no con un éxito falso** (lo habitual): si alguna vez una persona
  real cayera en él, sabría que su cotización no quedó registrada. Así ningún lead se pierde en silencio.
- **El límite por IP no se puede saltar cambiando la cabecera `X-Forwarded-For`**, porque el servidor no está detrás
  de un proxy. La IP tampoco se escribe en el log: también es un dato personal.

## Hallazgos de la Fase 6 que la IA ayudó a detectar

- **WordPress no puede cargar los archivos del componente desde el servidor Node:** la cabecera
  `Cross-Origin-Resource-Policy: same-origin` (de la Fase 5) lo impide. Por eso el plugin lleva su propia copia,
  idéntica byte a byte, y queda completo para instalarlo en cualquier WordPress.
- **El atributo `endpoint` era una puerta para desviar datos:** cualquiera con permiso de editar páginas (no solo
  el administrador) podría apuntar el formulario a su propio servidor y recibir los datos de los clientes. Ahora
  solo se acepta una ruta del mismo servidor configurado para el sitio, y la comprobación se hace en PHP (el
  editor solo avisa), porque el código del bloque también se puede editar a mano.
- **La vista previa del editor vive dentro de un iframe:** un elemento personalizado solo existe en la ventana que
  lo define, así que el editor carga el componente dentro de ese iframe. Además, el elemento se crea con el DOM y
  no con React: React 19 intentaría asignar `marca` como propiedad, y en el componente esa propiedad es de solo
  lectura (el editor fallaría).
- **El build sigue los `import` en lugar de copiar carpetas enteras:** así no viaja código del servidor
  (`data-extension.js`) y, si un archivo importado no existe, el error aparece en el build y no en la página publicada.
- **Fijar versiones y puerto:** con «latest», cada persona podría recibir otro WordPress; y si el puerto 9400
  estuviera ocupado, Playground elegiría otro en silencio y el servidor rechazaría los envíos (CORS). Se fijaron
  WordPress 7.1, PHP 8.3, Playground CLI 3.1.67 y el puerto 9400.
- **El PHP se revisó sin instalar PHP:** Playground trae PHP compilado a WebAssembly, con el que se revisó la
  sintaxis en PHP 7.4 (el mínimo del plugin) y 8.3.

## Hallazgos de la Fase 7 que la IA ayudó a detectar

- **Un `;` rompe un diagrama de secuencia de Mermaid:** separa instrucciones, así que el mensaje «Recibimos tus
  datos; el registro está demorado» habría dejado el diagrama sin dibujar en GitHub. Se detectó al exportar las
  imágenes y se reescribió el texto.
- **Documentar sin mover los contadores del mock:** Mockoon y el servidor estaban corriendo; enviar cotizaciones
  para probar el README habría corrido la secuencia de fallos que se usa en el video. Los ejemplos con `curl` se
  probaron contra un servidor aislado (base en memoria y Marketing Cloud simulado con las mismas reglas del mock).
- **No prometer más de lo que prueban las pruebas:** las del componente revisan estilos sin valores fijos,
  contraste WCAG AA y que cada respuesta del servidor lleve a su estado, pero no la accesibilidad del DOM (que se
  revisó a mano en Chrome). El README lo dice así.
- **Afirmaciones comprobadas contra la evidencia:** los nombres de los eventos del log que el README cita en cada
  fallo (`token.invalidado` → `token.renovado`, `pago.rechazado`, `lead.en_cola` → `cola.entregado`…) se
  confirmaron en el código y en los registros reales de las fases anteriores; y que `npm test` no necesita Mockoon
  ni `.env`, revisando que las pruebas levantan su propio simulador en un puerto libre.
- **Texto desactualizado en la demo:** el panel decía «Sin el servidor propio (fases siguientes)…» cuando el
  servidor ya existía; habría salido así en las capturas y en el video.

## Hallazgos del ajuste del pasaporte que la IA ayudó a detectar

- **El número depende del tipo:** hasta ahora cada campo se validaba solo. La regla del número de documento ahora
  recibe el tipo como contexto; si el tipo falta o no es válido, se aplica la regla más estricta (solo dígitos),
  para que nadie cuele letras en una cédula enviando un tipo vacío.
- **Mayúsculas antes de guardar:** sin ellas, `ab123456` y `AB123456` serían dos llaves primarias distintas y la
  misma persona quedaría duplicada en la Data Extension.
- **Revisar antes de pasar a mayúsculas:** en JavaScript, `'ß'.toUpperCase()` es `'SS'`. Si se convirtiera primero,
  una letra de otro alfabeto se volvería letras válidas; por eso el patrón se revisa sobre el texto original.
- **No borrar datos al cambiar de tipo:** si alguien escribe un pasaporte con letras y luego elige cédula, quitar
  las letras en silencio podría dejar un número válido pero equivocado. Se deja el texto y se marca el error.
- **El servidor en marcha no toma el cambio solo:** carga las reglas al arrancar, así que hay que reiniciarlo
  (`npm start`) para que acepte pasaportes con letras. Las copias del plugin de WordPress se regeneran con
  `npm run build:wp`.

## Hallazgos de la Fase 8 que la IA ayudó a detectar

- **Ensayar sin mover los contadores del mock:** el mock decide cuándo fallar contando llamadas, y Mockoon y el
  servidor estaban en marcha. Las capturas se tomaron con las respuestas simuladas de la demo, y el guion del video se
  ensayó en una copia aislada (servidor y mock en otros puertos, base de datos propia). El enlace de pago del mock
  trae el puerto 3001 escrito a mano, así que la copia temporal del mock necesitó ese ajuste (y se borró al terminar,
  porque contiene las credenciales de prueba).
- **Cinco minutos alcanzan si un envío muestra varias cosas:** con dos envíos previos de calentamiento, el primer
  envío en cámara llega al checkout y, de paso, muestra el token vencido renovado, la pasarela lenta con su aviso y
  un `503` reintentado. El siguiente da el pago rechazado y su reintento.
- **Mockoon imprime un token al arrancar:** Mockoon CLI 9 muestra un «Admin API token» autogenerado. No es una
  credencial de la empresa, pero en un video que demuestra que no hay tokens a la vista no debe aparecer: el guion
  lo corre en segundo plano.
- **El nivel del log es texto:** pino escribe `"info"` o `"warn"`, no un número. El primer filtro de `jq` comparaba
  con números y pintaba todas las líneas como error; se detectó al probarlo y se corrigió.
- **La espera de la cola, medida:** con Mockoon apagado, el servidor reintenta tres veces y responde «Recibimos tus
  datos» a los 3,5 s; si Mockoon vuelve antes de 10 s, el lead se entrega entre 10 y 20 s después (14 s en el
  ensayo). Si tarda más, la siguiente ronda espera 20 s más.
- **Un lead pendiente puede arruinar la siguiente toma:** si una toma se corta con Mockoon apagado, ese lead se
  entrega cuando Mockoon vuelve, consume una llamada y corre toda la secuencia de fallos. El guion pide esperar
  `cola.entregado` antes de reiniciar los contadores.
- **Un video sin cortes:** en la primera versión del guion había que pasar a DevTools y a una segunda terminal, y eso
  alargaba y cortaba el video. Se simplificó: en pantalla solo quedan las páginas de WordPress y el log. Un script
  local prepara todo con un comando y apaga y prende Marketing Cloud simulado en el momento justo (después del
  reintento de pago y después de que el lead entra en la cola), y lo anuncia en el log. Así también desaparece la
  carrera de prenderlo antes de 10 s. Si una toma se corta con un lead en la cola, el script consulta la base y
  espera a que se entregue antes de reiniciar. Que el navegador no recibe tokens se explica con el log: la única
  petición del navegador va al servidor propio.

## Hallazgos del ajuste del diseño de WordPress que la IA ayudó a detectar

- **Separar el producto de la vitrina:** el diseño de las páginas va en un tema hijo, no en el plugin. El bloque se
  sigue instalando en cualquier WordPress sin arrastrar estilos de una campaña.
- **Un solo origen para los colores:** escribir los verdes y morados de cada marca en el CSS del tema los habría
  duplicado. El build reutiliza las variables generadas desde los tokens bajo la clase `.marca-<id>`, y una prueba
  falla si el tema escribe a mano un color de marca o usa una variable que alguna marca no tiene.
- **El editor también es parte de la demo:** un contenido mal armado abre con el aviso «este bloque contiene
  contenido inesperado». Las secciones se arman con funciones que producen el mismo HTML que guardaría el editor, y
  se comprobó en WordPress 7.1 que los 171 bloques de las tres páginas son válidos.
- **El tamaño de la grabación:** el guion pone Chrome al 60 % de la pantalla (≈ 860 px). A ese ancho las cuatro
  tarjetas no cabían y una palabra se partía; entre 782 y 1100 px pasan a 2 × 2. La causa de que no cupieran ni así
  era el `box-sizing` de las columnas (el relleno se sumaba al 50 %).
- **Un WordPress abierto no toma el cambio:** las páginas se crean al arrancar Playground; hay que detenerlo y
  volver a lanzarlo para ver el diseño nuevo.
- **Las capturas con envío real mueven los contadores del mock:** la IA envió el primero sin revisar que el servidor
  ya estaba preparado para grabar (calentamiento hecho), y consumió el envío que el video usa para mostrar el token
  vencido. Hubo que repetir la preparación. Desde entonces: tomar las capturas con envío real **antes** de preparar
  la grabación, o revisar el log del servidor antes de enviar.

## Hallazgos de la Fase 9 que la IA ayudó a detectar

- **PowerPoint recorta los enlaces al exportar a PDF:** PowerPoint para Mac quita el ancla (`#…`) de cada enlace (el
  enlace funciona, pero abre el documento desde arriba) y descarta los enlaces puestos en una figura. Todos los
  enlaces van en el texto, y un paso posterior devuelve las anclas comparando la posición de cada enlace del PDF con
  la del cuadro de texto que lo generó.
- **Los enlaces apuntan a `main`:** mientras el trabajo estaba en `develop`, cinco de los documentos enlazados
  (`docs/data-extension.md`, `docs/fallos-y-seguridad.md`, `docs/agregar-marca.md`, `docs/capturas/README.md` y
  `wordpress/README.md`) aún no existían en `main` y daban 404. Hay que publicar en `main` antes de enviar el correo y
  volver a probar los enlaces sin iniciar sesión.
- **Un diagrama ancho no cabe en una diapositiva:** reducido al ancho de la diapositiva, el diagrama de arquitectura
  de la Fase 7 tenía letra ilegible. Se redibujó con formas de PowerPoint (queda editable), y los diagramas de
  secuencia se enlazan en lugar de pegarse.
- **La revisión como imagen encontró lo que el código no ve:** textos montados sobre una captura, títulos centrados
  que no alineaban con el resto y un «15 s» partido en dos líneas. Se corrigieron antes de exportar; entre número y
  unidad va un espacio que no se parte.
- **El validador de la guía no corrió en este equipo:** pide Python 3.10 o más y aquí hay 3.9. En su lugar, el
  archivo se abrió y se exportó en PowerPoint sin que pidiera reparación.
