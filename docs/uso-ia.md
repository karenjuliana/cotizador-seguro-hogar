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
