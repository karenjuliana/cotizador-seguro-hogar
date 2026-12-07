# Manejo de fallos y seguridad

Este documento explica qué hace el cotizador cuando algo sale mal y cómo protege los datos. Se apoya en tres reglas:

1. **Ningún lead se pierde ni se duplica.** Antes de llamar a Marketing Cloud, el lead se guarda cifrado en el
   servidor. Cada guardado en la Data Extension es un *upsert* por llave primaria, y cada envío lleva su clave de
   idempotencia.
2. **La persona siempre sabe qué pasó y qué hacer**: nunca ve un error técnico ni tiene que volver a llenar el
   formulario por un fallo que no es suyo.
3. **Nada sensible sale del servidor**: el navegador no ve llaves ni tokens, y los logs no llevan datos personales.

Cada fila de las tablas indica la prueba automática que la demuestra (`npm test`, carpeta `test/`). El flujo
completo con sus fallos está dibujado en los diagramas de secuencia del
[README](../README.md#3-flujo-y-manejo-de-fallos) (imágenes en [`diagramas/`](diagramas/)).

---

## 1. Tabla de fallos

### Los fallos que pide la prueba

| Situación | Qué hace el sistema | Qué ve la persona | Prueba |
| --- | --- | --- | --- |
| **Datos inválidos** | El formulario valida con `src/shared/validation.js`. El servidor vuelve a validar con **el mismo archivo** y un esquema estricto (rechaza campos desconocidos) → `400 ERROR_VALIDACION` con un error por campo, sin llamar a Marketing Cloud. | Un mensaje en cada campo (p. ej. «Escribe 10 dígitos que empiecen por 3.»), el foco en el primero con error y el anuncio «Revisa los 3 campos con error para continuar.» | `api.test.js` › validación en el servidor · `validation.test.js` |
| **Token vencido** (`401 Token expired`) | Renovación **proactiva**: el token se reutiliza hasta 60 s antes de vencer. Renovación **reactiva**: ante un `401`, se descarta el token, se pide otro y se reintenta **una** vez. Si varias peticiones lo necesitan a la vez, se pide uno solo. | Nada: el formulario sigue cargando y termina bien. | `api.test.js` › token vencido · `token.test.js` · `cliente-de.test.js` |
| **Data Extension no disponible** (`503`, red caída o tiempo agotado) | 3 reintentos (a los 0,5 s, 1 s y 2 s). Reintentar es seguro porque el guardado es un *upsert*: no duplica. Si sigue fallando, el lead queda **cifrado en la cola de pendientes** (`202 LEAD_EN_COLA`) y se reenvía solo a los 10 s, 20 s, 40 s… (máximo 5 min entre rondas). Desde la ronda 10, cada fallo se registra como alerta. | **«Recibimos tus datos»**: «El registro de tu cotización está demorado, pero no tienes que volver a llenarlos: se completará automáticamente.» | `api.test.js` › fallos de Marketing Cloud |
| **La Data Extension rechaza el registro** (`400`) | No reintenta (el dato no se arregla solo). El lead queda `EN_REVISION`, con sus datos cifrados para la revisión manual y una **alerta** en el log (`alerta: true`). No se pide enlace de pago. | **«No pudimos registrar tu cotización»**: «Ya avisamos al equipo. Intenta más tarde o contáctanos.» | `api.test.js` › 400 → revisión |
| **Pasarela lenta** (el mock tarda 8 s) | Espera hasta `PAY_TIMEOUT_MS` (15 s por defecto, más que los 8 s del mock). | A los 3 s: «Estamos generando tu enlace de pago; puede tardar unos segundos. No cierres esta ventana.» Luego, el checkout. | `api.test.js` › demora dentro del tiempo máximo |
| **Pasarela rechaza** (`422`) | El lead ya está guardado. Se actualiza `EstadoPago = RECHAZADO` en la DE (enviando la fila completa) y se conservan los datos cifrados para reintentar solo el pago. | **«Tu cotización está guardada, pero el pago fue rechazado»**: «Puedes intentar el pago de nuevo sin volver a llenar tus datos.» + botón **Reintentar pago**. | `api.test.js` › 422 y reintento |
| **Pasarela no responde** (tiempo agotado, red caída o `5xx`) | Un reintento con la **misma** `reference` (crear un enlace no cobra nada). Si vuelve a fallar: `EstadoPago = ERROR_PASARELA`. | **«Tu cotización está guardada, pero la pasarela de pago no responde»**: «Tus datos ya quedaron registrados. Intenta el pago de nuevo en unos segundos.» + **Reintentar pago**. | `api.test.js` › pasarela caída · tiempo agotado |
| **Doble clic o reenvío** | Idempotencia: la misma `Idempotency-Key` recibe la **misma respuesta** sin volver a llamar a Marketing Cloud ni a la pasarela (cabecera `Idempotent-Replayed: true`). Si llegan varias a la vez, las demás esperan a la primera. | Nada. | `api.test.js` › idempotencia (5 envíos simultáneos → 1 lead y 1 enlace) |

### Otros casos cubiertos

| Situación | Qué hace el sistema | Qué ve la persona | Prueba |
| --- | --- | --- | --- |
| La misma persona cotiza dos veces | *Upsert* por la llave primaria `TipoDocumento` + `NumeroDocumento` + `Marca`: se actualiza la misma fila, no se crea otra. | El flujo normal. | `api.test.js` · `docs/data-extension.md` §3 |
| La DE falla justo al actualizar `EstadoPago` | La persona recibe su enlace igual (no espera a Marketing Cloud para pagar). La cola reenvía la fila después. | Va al pago normalmente. | `api.test.js` |
| La pasarela devuelve un enlace de **otro sitio** | El enlace solo se acepta si tiene el mismo origen (esquema, host y puerto) que `PAY_BASE_URL` y la `reference` de la cotización. Si no, `ERROR_PASARELA` + alerta: **nunca** se redirige ahí. | Igual que «pasarela no responde». | `api.test.js` · `cliente-pago.test.js` |
| Doble clic en «Reintentar pago» | Un solo trabajo de pago por cotización: una llamada a la pasarela, el mismo resultado para ambos clics. | Nada. | `api.test.js` |
| Se reintenta el pago **después de 24 h** | Los datos cifrados ya se borraron (minimización de datos) → `410 COTIZACION_VENCIDA`. | **«Esta cotización ya venció»**: «Por tu seguridad, guardamos tus datos para el pago solo durante 24 horas. Vuelve a cotizar para generar un nuevo enlace de pago: tus datos siguen en el formulario.» + **Volver a cotizar** (con una clave de idempotencia nueva; la DE actualiza la misma fila). | `api.test.js` › 410 · `componente.test.js` |
| Se reintenta el pago de un lead que sigue en la cola o en revisión | `409 LEAD_EN_COLA` / `409 LEAD_EN_REVISION`, sin llamar a la pasarela (no se cobra algo que aún no está registrado). | «Registro demorado» o «No pudimos registrar tu cotización». | `api.test.js` |
| La misma clave de idempotencia llega con **otros** datos | `409 CONFLICTO_IDEMPOTENCIA`: no pisa la cotización anterior. (Desde el formulario no ocurre: si cambian los datos, cambia la clave.) | — | `api.test.js` |
| El servidor se cae en medio de un envío | El lead ya estaba guardado (cifrado) antes de llamar a Marketing Cloud. Al arrancar, la cola lo retoma. Si la persona reenvía, la misma clave devuelve la misma respuesta. | Puede ver el aviso de conexión; al reintentar, nada se duplica. | `almacen.test.js` · `api.test.js` |
| Sin conexión o el servidor no responde | El componente espera hasta 60 s y no borra nada. Reenviar usa la misma clave. | «No pudimos conectarnos con el servidor. Revisa tu conexión e inténtalo de nuevo: tus datos siguen aquí.» | `componente.test.js` |
| Muchas peticiones desde la misma IP | `429 DEMASIADAS_SOLICITUDES` con `Retry-After`; no llega a Marketing Cloud. | «Hiciste varios intentos seguidos. Espera un momento y vuelve a intentarlo.» | `seguridad.test.js` |
| Un bot llena el campo trampa | `400 SOLICITUD_INVALIDA`, sin llamar a Marketing Cloud; queda en el log como `bot.campo_trampa` (sin lo que escribió). | «No pudimos preparar tu solicitud. Recarga la página e inténtalo de nuevo.» | `seguridad.test.js` |
| Otro sitio intenta usar la API | `403 ORIGEN_NO_PERMITIDO`; el log registra el origen (para agregarlo a `ALLOWED_ORIGINS` si es legítimo). | El navegador bloquea la respuesta. | `api.test.js` › CORS |
| Cuerpo de más de 10 KB, que no es JSON o con JSON roto | `413` / `415` / `400`, sin repetir el cuerpo en la respuesta ni en el log. | El aviso de «recarga la página» o de conexión. | `api.test.js` · `seguridad.test.js` |
| Credenciales de Marketing Cloud incorrectas | El servidor lo detecta al arrancar (pide un token de prueba) y lo registra. Los leads quedan en la cola hasta corregir el `.env`: no se pierden. | «Registro demorado». | `token.test.js` · `cliente-de.test.js` |

> Al navegador solo llegan códigos propios (`LEAD_GUARDADO`, `LEAD_EN_COLA`…), el número de cotización y el enlace
> de pago ya verificado: **nunca** el error crudo de Marketing Cloud o de la pasarela.

---

## 2. Cómo provocar cada fallo con la API simulada

La API simulada (Mockoon) falla según **cuántas veces se ha llamado a cada ruta** desde que arrancó, no según los
datos. Con Mockoon recién iniciado (`npm run mock`) y el servidor en marcha (`npm start`):

| Envío desde el formulario | Qué pasa por dentro | Qué se ve |
| --- | --- | --- |
| 1 y 2 | Todo responde bien. | Éxito → checkout. |
| 3 | DE: llamada 5 → `401 Token expired` (se renueva y se reintenta). Pasarela: llamada 3 → tarda 8 s. DE (`EstadoPago`): llamada 7 → `503` (reintento a los 0,5 s). | Aviso de espera a los 3 s; éxito a los ~8,6 s. |
| 4 | Pasarela: llamada 4 → `422`. DE: llamada 10 → `401` (se renueva). | «Pago rechazado» + Reintentar pago. |
| Reintentar pago | Pasarela: llamada 5 → bien. | Checkout. |
| 5 | Pasarela: llamada 6 → tarda 8 s. | Éxito a los ~8 s. |

Cada envío exitoso hace **2 llamadas** a la Data Extension (crear el lead + actualizar `EstadoPago`), más 1 por cada
`401` o `503`, y **1 llamada** a la pasarela, más 1 si se reintenta. Si se omite el «Reintentar pago», todo se corre
un número.

| Para ver… | Haz esto |
| --- | --- |
| **Marketing Cloud caído** → cola de pendientes | Detén Mockoon, envía el formulario («Recibimos tus datos»), vuelve a levantar Mockoon y espera unos 10 s: el log muestra `cola.entregado`. |
| **Pasarela no responde** | Arranca el servidor con la pasarela apuntando a un puerto sin nada: `PAY_BASE_URL=http://localhost:3999 npm start` (la variable de la terminal tiene prioridad sobre el `.env`). |
| **Tiempo agotado y reintento** | `PAY_TIMEOUT_MS=5000 npm start`: la llamada lenta se da por caída y se reintenta con la misma `reference`. Ojo: el reintento usa el número siguiente del mock, así que con la 3.ª llamada el reintento cae en la 4.ª y termina en «pago rechazado». Bajar el tiempo **no** sirve para mostrar «pasarela no responde». |
| **Registro rechazado** (`400`) | El formulario y el servidor nunca envían una fila sin `Correo` o `AutorizacionDatos`, así que no ocurre con datos reales. Está cubierto con pruebas automáticas. |
| **Cotización vencida** | Requiere esperar 24 h. En la página demo: escenario «Pago rechazado y, al reintentar, cotización vencida (410)» (`/?escenario=cotizacion-vencida`). |
| **Límite por IP** | 31 peticiones a la API en menos de 10 minutos. Reiniciar el servidor pone el contador en cero. |

---

## 3. Comportamiento del mock

Reglas de `builder-ux-mock.json` comprobadas en la práctica con Mockoon CLI 9.11 (el archivo viene en el paquete de
la prueba y no está en este repositorio porque trae las credenciales de prueba):

- `POST /v2/token` → `200` con `access_token` y `expires_in: 1200` si las credenciales coinciden; si no, `401`.
- `POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset` (contador propio de la ruta):
  - sin `Authorization: Bearer …` → `401`;
  - llamada 5, 10, 15, 20, 25… → `401 Token expired`;
  - falta `keys`, `values.Correo` o `values.AutorizacionDatos` → `400`;
  - llamada 7, 17, 27… → `503`;
  - el resto → `200` (*upsert*).
- `POST /payment-links` (contador propio de la ruta):
  - sin `Bearer` → `401`; falta `amount` o `reference` → `400`;
  - llamadas que terminan en 4 u 8 (4, 8, 14, 18…) → `422` rechazado (la 12 responde `200`);
  - llamadas que terminan en 3, 6 o 9 (3, 6, 9, 13, 16…) → `200` con **8 s** de demora;
  - el resto → `200` con `payment_url`.
- `GET /checkout/:id` → JSON del checkout simulado.

Lo que no es evidente y afecta el diseño:

- **Toda llamada a la ruta cuenta, también las que fallan** (sin token, `400`, `401`): un reintento consume el número
  siguiente. Por ejemplo, la 5 da `401` y su reintento (la 6) da `200`; la 7 da `503` y su reintento (la 8) da `200`.
- **Orden de prioridad en la Data Extension:** sin `Bearer` (`401`) > múltiplo de 5 (`401 Token expired`) > falta un
  dato (`400`) > terminación 7 (`503`) > `200`. Ej.: la llamada 25 sin `Correo` da `401`, no `400`; la 27 sin
  `Correo` da `400`, no `503`.
- **El token no se valida de verdad:** su «vencimiento» depende del contador, no del tiempo. Por eso no basta con
  renovarlo antes de los 20 minutos: hay que reaccionar al `401`.
- **La pasarela usa el mismo token de Marketing Cloud** (el paquete no trae credenciales propias para ella).
- **Con el mock en marcha, todo reintento termina bien:** para ver la cola de pendientes hay que detener Mockoon.
- El mock **solo revisa la primera fila** del arreglo que recibe: el servidor envía una fila por llamada, así cada
  lead tiene su propia respuesta y su propio reintento.
- Reiniciar Mockoon pone los contadores en 1.

---

## 4. Seguridad

### 4.1 Llaves y secretos

- Las credenciales de Marketing Cloud y la llave de cifrado viven **solo en `.env`**, que `git` ignora. El repositorio
  trae `.env.example` con los nombres de las variables, sin valores.
- Si falta una variable o tiene un formato inválido, el servidor no arranca y dice cuál es, **sin imprimir su
  valor**. Las credenciales quedan como propiedades ocultas del objeto de configuración: no aparecen aunque alguien lo
  imprima por error.
- El archivo de la API simulada, el material de la prueba y la base local (`data/`) también están en `.gitignore`.
- **Revisión hecha:** se buscaron los valores reales de `.env` (ID de cliente, secreto y llave de cifrado) en todos los
  archivos que se suben y en **todo el historial de git**: 0 coincidencias.

### 4.2 El navegador solo habla con el servidor propio

- El componente llama únicamente a `/api/cotizaciones`. El servidor pide el token, guarda en la Data Extension y pide
  el enlace de pago: el navegador **nunca** ve el token, las credenciales ni las URL de Marketing Cloud.
- **CORS con lista blanca** (`ALLOWED_ORIGINS`): solo la página propia y los orígenes configurados (WordPress
  Playground) pueden leer las respuestas. Sin cookies (`credentials: 'omit'`).
- El servidor escucha solo en `127.0.0.1`: nada queda expuesto a la red local.

### 4.3 Validación e inyección

- **Las mismas reglas en el navegador y en el servidor** (`src/shared/validation.js`), con **listas blancas**: cada
  campo acepta solo los caracteres que necesita (nombres: letras y espacios; documento: 6 a 12 dígitos, o 6 a 12
  letras A–Z y números si es pasaporte; celular: 10 dígitos que empiezan por 3; ciudad y tipo de documento: de una
  lista). Por eso se rechazan `<script>`,
  `' OR 1=1 --`, AMPscript (`%%=…=%%`), objetos tipo NoSQL (`{"$gt": ""}`), saltos de línea y caracteres de control.
- **Esquema estricto:** un campo que no está en el contrato (p. ej. `EstadoPago`) invalida la solicitud. El navegador
  no puede fijar `IdCotizacion`, `FechaAutorizacion` ni `EstadoPago`: los pone el servidor.
- Los mensajes de error **nunca repiten el valor recibido**.
- Defensa en profundidad: la plantilla del componente escapa todo texto dinámico, la base local usa consultas
  preparadas y solo se redirige a enlaces `http(s)` verificados por el servidor.

### 4.4 Endurecimiento HTTP

| Medida | Qué hace | Por qué |
| --- | --- | --- |
| **CSP** (Content Security Policy, con helmet) | `default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'` | Sin `'unsafe-inline'` ni `'unsafe-eval'`: aunque alguien lograra inyectar HTML, su `<script>` no se ejecuta. Solo se permiten las fuentes de Google que importan los temas de marca. `connect-src 'self'` impide que la página envíe datos a otro servidor. |
| Otras cabeceras de helmet | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Opener-Policy` y `Cross-Origin-Resource-Policy: same-origin`, `Strict-Transport-Security` | El navegador no adivina tipos de archivo. La URL (con sus UTM) no viaja a la pasarela. Otro sitio no puede meter el formulario en un *iframe* para engañar clics. HSTS obliga a HTTPS cuando se sirve por HTTPS. |
| **Límite por IP** | 30 peticiones a la API cada 10 minutos por IP (crear y reintentar el pago cuentan juntas; los *preflight* no). Responde `429` con `Retry-After`. | Una persona real envía 1 o 2. El límite frena a quien quiera inundar Marketing Cloud y la pasarela desde un equipo. Cambiar `X-Forwarded-For` no sirve para saltárselo. |
| **`Content-Type: application/json` obligatorio** | Cualquier otro tipo → `415`. | Un formulario HTML de otro sitio solo puede enviar peticiones «simples» (texto plano, formulario), que el navegador manda sin pedir permiso. Exigir JSON obliga a pedir ese permiso (*preflight* CORS), y ahí la lista blanca lo frena. |
| **Límite de tamaño** | Cuerpo de más de 10 KB → `413`. | El formulario pesa ~1 KB; se cortan cuerpos abusivos antes de procesarlos. |
| **Campo trampa (honeypot)** | Campo invisible para las personas (no se ve, no se enfoca con el teclado y el lector de pantalla no lo anuncia). Si llega lleno → `400`, sin llamar a Marketing Cloud. | Frena bots que llenan todos los campos. Responde con un error visible y no con un éxito falso: si alguna vez una persona real cayera en él, sabría que su cotización no se registró. Un lead nunca se pierde en silencio. |
| **API sin caché** | `Cache-Control: no-store` en todas las respuestas de la API. | Llevan el número de cotización y el enlace de pago. |
| Sin `X-Powered-By` | No se anuncia la tecnología del servidor. | Menos pistas para un atacante. |
| Enlace de pago verificado | Solo se redirige a un `payment_url` del mismo origen que `PAY_BASE_URL` y con la `reference` de la cotización. | Evita redirecciones a sitios falsos (*open redirect*). |

### 4.5 Datos personales (Ley 1581 de 2012)

- **Logs sin datos personales**, ni siquiera enmascarados: nada de nombres, documento, correo, celular, tokens, cuerpo
  de las peticiones, enlace de pago ni IP. Cada evento se identifica por `idCotizacion` y lleva solo evento, ruta,
  código, intento, motivo y duración. Hay dos capas: el código solo registra esos campos, y el logger **elimina** de
  la línea cualquier campo con nombre sensible que llegue por error. Una prueba automática busca la cédula, el
  correo, el celular, los nombres y los tokens de prueba en todos los logs, y no debe encontrarlos.
- **Cifrado en reposo:** mientras un lead espera para entregarse o para reintentar el pago, la fila se guarda con
  AES-256-GCM (cifra y detecta alteraciones), atada a su `idCotizacion`. La llave sale de `OUTBOX_ENCRYPTION_KEY`.
- **Datos mínimos:** con el enlace generado, el servidor borra la fila cifrada. Un pago rechazado que nadie reintenta
  se purga a las 24 h, y los registros de idempotencia (sin datos personales) a los 30 días. La retención en
  Marketing Cloud está en `docs/data-extension.md` §4.
- **Idempotencia sin datos:** para saber si un reenvío trae los mismos datos se compara una huella con llave (HMAC),
  no los datos.

### 4.6 Dependencias

`npm audit --omit=dev` (lo que corre en el servidor): **0 vulnerabilidades**. Las 9 alertas de `npm audit` vienen
solo de herramientas de desarrollo que nunca llegan al servidor: `@mockoon/cli` (a través de `faker`) y
`style-dictionary` (a través de `glob` y `minimatch`). El «arreglo» automático (`npm audit fix --force`) degradaría
Mockoon a la versión 1.5 y lo rompería, así que no se aplica.

### 4.7 Qué cambiaría en producción

- **HTTPS** en todo, con HSTS (ya enviado) y `upgrade-insecure-requests` en la CSP.
- **Gestor de secretos** (p. ej. un *vault* del proveedor de nube) en lugar de `.env`, con rotación de credenciales y
  de la llave de cifrado.
- **Límite por IP con un almacén compartido** (p. ej. Redis) si hay varias instancias, y `trust proxy` bien
  configurado detrás de un balanceador. Para ataques de mayor escala, WAF o CAPTCHA invisible.
- **Monitoreo y alertas** sobre los eventos con `alerta: true` (lead en revisión, enlace de pago sospechoso, cola que
  no se vacía).
- Pedir a la pasarela soporte de `Idempotency-Key` propio y credenciales separadas de Marketing Cloud.
- Usar el `rest_instance_url` que devuelve el token de Marketing Cloud en lugar de una URL fija.

---

## 5. Cómo comprobarlo

```bash
npm test                         # todas las pruebas (fallos, idempotencia, cola, logs, inyección y endurecimiento)
node --test test/server/seguridad.test.js   # solo el endurecimiento HTTP
npm audit --omit=dev             # dependencias de producción

# Con Mockoon y el servidor en marcha:
curl -sI http://localhost:3000/ | grep -iE "content-security|nosniff|referrer|x-frame"
curl -s -X POST http://localhost:3000/api/cotizaciones -H 'Content-Type: text/plain' -d '{}'   # → 415
```
