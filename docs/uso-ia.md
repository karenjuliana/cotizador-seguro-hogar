# Uso de inteligencia artificial

Registro de qué herramienta de IA se usó, en qué fase y para qué. Alimenta la diapositiva «Uso de IA» de la
presentación. Cada fase agrega su entrada al terminar.

| Fecha | Fase | Herramienta | Para qué se usó | Qué verificó o decidió la persona |
| --- | --- | --- | --- | --- |
| 2026-12-06 | 0 · Entorno y preguntas | Claude Code (modelo Claude Opus 5.5) | Ordenar los insumos, crear `.gitignore`, `.env` y `.env.example` (sin valores), `package.json` con dependencias y scripts, levantar Mockoon, probar los `curl` del LEEME y sondear los contadores del mock (30 llamadas a la DE y 16 a la pasarela), README inicial y borrador del correo de preguntas. | Nombre y visibilidad del repositorio en GitHub; revisión y envío del correo de preguntas. |
| 2026-12-06 | 1 · Data Extension y contrato de datos | Claude Code (modelo Claude Opus 5.5) con un subagente de investigación web | Diseñar la Data Extension `LEADS_HOGAR` y documentarla (`docs/data-extension.md`); verificar tipos, límites, retención y envío contra la ayuda oficial de Salesforce, los artículos de la Ley 1581 de 2012 y el Decreto 1377 de 2013, y los códigos DANE de las ciudades; escribir el contrato de datos compartido (`src/shared/`: validación, ciudades, marcas y armado de la fila) y 201 pruebas automáticas (reglas, esquema estricto e inyección); probar la fila contra la API simulada (inserción y actualización responden 200). | Revisar el diseño y los supuestos (lista de ciudades, retención de 180 días, Subscriber Key, responsable y política de cada marca, texto de autorización) antes de sustentarlos. |
| 2026-12-06 | 2 · Tokens de diseño y componente | Claude Code (modelo Claude Opus 5.5) y Google Chrome sin ventana manejado por la IA | Extraer colores, tipografías y radios de las hojas de estilo públicas de segurosbolivar.com y jelpit.com; escribir los tokens DTCG de las dos marcas (paleta + semánticos), el build con Style Dictionary (con revisión automática de tokens faltantes y contraste WCAG AA), el Web Component `<cotizador-hogar>` con todos sus estados, la demo con respuestas simuladas, `docs/agregar-marca.md` y 26 pruebas. Verificar en Chrome cada estado de las dos marcas, el móvil (320 y 390 px), el foco, el doble clic y la reutilización de la clave de idempotencia; probar el procedimiento con una tercera marca ficticia. | Revisar que las dos marcas se reconozcan (los tokens son aproximados hasta que llegue el Figma) y los textos de cada estado. |
| 2026-12-06 | 3 · Servidor propio y Data Extension | Claude Code (modelo Claude Opus 5.5) | Diseñar y escribir el servidor Express (`src/server/`): configuración validada, gestor de token, cliente de la Data Extension con reintentos, idempotencia y cola de pendientes cifrada en SQLite, CORS con lista blanca y logs sin datos personales; 91 pruebas automáticas contra un Marketing Cloud simulado con las mismas reglas del mock; recorrido real contra Mockoon (token vencido, 503, doble clic, Mockoon detenido → cola → entrega automática) y búsqueda de datos personales en los logs y en la base local (cero coincidencias). | Revisar los códigos de respuesta y los tiempos de la cola (de 10 s a 5 min entre rondas), y decidir cuánto tiempo se conservan los datos cifrados cuando se conecte el pago. |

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
