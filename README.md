# Cotizador «Seguro de hogar»

Formulario de cotización **reutilizable por marca** (Seguros Bolívar y Jelpit): cambia de apariencia con solo
cambiar su archivo de tokens de diseño. Un **servidor propio** valida cada envío, guarda el lead en la Data
Extension `LEADS_HOGAR` de Salesforce Marketing Cloud, pide un enlace de pago a la pasarela y redirige a la
persona. El mismo formulario se entrega también como **bloque de WordPress**.

> Prueba técnica Builder UX · Seguros Bolívar · entrega del 7 de diciembre de 2026. Marketing Cloud y la pasarela
> de pago están **simulados** con Mockoon, usando el archivo que viene en el paquete de la prueba.

**Video de la demo (4:40):** [verlo en Google Drive](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing). Flujo exitoso desde WordPress hasta el pago, token
vencido renovado solo, pago rechazado con su reintento y Marketing Cloud caído con la cola entregando el lead
cuando vuelve, con el log del servidor al lado.

**Documentación:** [Data Extension](docs/data-extension.md) · [Fallos y seguridad](docs/fallos-y-seguridad.md) ·
[Agregar una marca](docs/agregar-marca.md) · [Bloque de WordPress](wordpress/README.md) · [Capturas](docs/capturas/README.md) ·
[Uso de IA](docs/uso-ia.md)

## Contenido

1. [Qué resuelve](#1-qué-resuelve)
2. [Arquitectura](#2-arquitectura)
3. [Flujo y manejo de fallos](#3-flujo-y-manejo-de-fallos)
4. [Cómo correrlo](#4-cómo-correrlo)
5. [Cómo provocar cada fallo](#5-cómo-provocar-cada-fallo)
6. [API del servidor propio](#6-api-del-servidor-propio)
7. [Supuestos y hallazgos](#7-supuestos-y-hallazgos)
8. [Dónde se cumple cada requisito](#8-dónde-se-cumple-cada-requisito)
9. [Estructura del proyecto](#9-estructura-del-proyecto)

---

## 1. Qué resuelve

- **Un formulario, varias marcas.** Es un Web Component nativo, `<cotizador-hogar marca="jelpit">`, sin
  framework: funciona igual en una página HTML, en WordPress, en React o en Astro. Sus colores, tipografías,
  espacios y radios salen **solo** de variables CSS generadas desde `tokens/<marca>.json`. Agregar una marca es
  agregar un archivo de tokens y una entrada de configuración ([cómo](docs/agregar-marca.md)).
- **La misma validación en el navegador y en el servidor.** Las reglas viven en un solo archivo,
  [`src/shared/validation.js`](src/shared/validation.js), que importan los dos. En el servidor, con esquema
  estricto: un campo que no está en el contrato invalida la solicitud.
- **Ningún lead se pierde ni se duplica.** El guardado en Marketing Cloud es un *upsert* por llave primaria
  (`TipoDocumento` + `NumeroDocumento` + `Marca`); cada envío lleva una clave de idempotencia; y el lead se guarda
  cifrado en el servidor **antes** de llamar a Marketing Cloud, con una cola que lo reenvía si el servicio está caído.
- **El pago solo se pide si el lead quedó guardado.** Si la pasarela rechaza o no responde, la cotización sigue a
  salvo y la persona puede reintentar **solo el pago**, sin volver a llenar el formulario.
- **La persona siempre sabe qué pasó y qué hacer**: cada fallo tiene su propio mensaje y su siguiente paso.
- **Nada sensible sale del servidor.** El navegador nunca ve credenciales, tokens ni URL de Marketing Cloud, y los
  logs no llevan documento, celular, correo, tokens ni el cuerpo de las peticiones (lo comprueba una prueba automática).

<img src="docs/capturas/wordpress-pagina-dos-marcas.png" alt="El mismo formulario con las marcas Seguros Bolívar y Jelpit en una página de WordPress" width="380">

*El mismo componente con las dos marcas, dentro de una página de WordPress.* Cada estado (vacío, error, cargando,
éxito, pago rechazado y los demás fallos) en las dos marcas: [docs/capturas](docs/capturas/README.md).

---

## 2. Arquitectura

```mermaid
flowchart LR
  P(["Persona"])

  subgraph DIS["Diseño · se genera antes"]
    direction TB
    TK["tokens/&lt;marca&gt;.json<br/>(formato DTCG)"]
    CSS["public/themes/&lt;marca&gt;.css<br/>(variables CSS)"]
    TK -- "npm run build:tokens<br/>(Style Dictionary)" --> CSS
  end

  subgraph NAV["Navegador · sin llaves ni tokens"]
    direction TB
    DEMO["Página demo<br/>localhost:3000/?marca=…"]
    WP["Bloque de WordPress<br/>(Playground, :9400)"]
    WC["Web Component<br/>&lt;cotizador-hogar&gt;<br/>valida con validation.js"]
    DEMO --> WC
    WP --> WC
  end

  subgraph SRV["Servidor propio · Node + Express · 127.0.0.1:3000"]
    direction TB
    API["API /api/cotizaciones<br/>CORS · CSP · límite por IP<br/>valida con el mismo<br/>validation.js"]
    GT["Gestor de token<br/>renueva antes de vencer<br/>y ante un 401"]
    BD[("SQLite local<br/>idempotencia y<br/>cola cifrada")]
    ENV[/".env<br/>credenciales y<br/>llave de cifrado"/]
    ENV -.-> API
    API --- GT
    API --- BD
  end

  subgraph EXT["APIs externas · simuladas con Mockoon en :3001"]
    direction TB
    AUTH[("Marketing Cloud<br/>POST /v2/token")]
    DE[("Data Extension<br/>LEADS_HOGAR<br/>POST …/rowset (upsert)")]
    PAY[("Pasarela de pago<br/>POST /payment-links")]
    CK["Checkout<br/>(payment_url)"]
  end

  P --> DEMO
  P --> WP
  CSS -. "estilos de la marca" .-> WC
  WC <-- "1 · POST con<br/>Idempotency-Key<br/>5 · respuesta con el<br/>enlace verificado" --> API
  GT -- "2 · token OAuth" --> AUTH
  API -- "3 · guarda el lead" --> DE
  API -- "4 · pide el enlace" --> PAY
  WC -- "6 · redirige" --> CK

  classDef navegador fill:#e8f1fb,stroke:#3b6ea8,color:#10243e
  classDef servidor fill:#e9f6ec,stroke:#3a8a4f,color:#12301a
  classDef externo fill:#f4f1ea,stroke:#8a7a55,color:#2e2716
  classDef diseno fill:#f6eefa,stroke:#8a5aa8,color:#2b1638
  class DEMO,WP,WC navegador
  class API,GT,BD,ENV servidor
  class AUTH,DE,PAY,CK externo
  class TK,CSS diseno
  style DIS fill:#fcf9fd,stroke:#8a5aa8,color:#2b1638
  style NAV fill:#f7fafd,stroke:#3b6ea8,color:#10243e
  style SRV fill:#f6fbf7,stroke:#3a8a4f,color:#12301a
  style EXT fill:#fbfaf6,stroke:#8a7a55,color:#2e2716
```

| Pieza | Qué hace | Por qué así |
| --- | --- | --- |
| **Web Component** ([`src/client/`](src/client/)) | Dibuja el formulario y todos sus estados, valida, envía al servidor propio y redirige al pago. | Estándar del navegador, sin dependencias: el mismo archivo sirve en la página demo, en WordPress o en cualquier framework. Estilos encapsulados (Shadow DOM) que solo leen variables CSS de la marca. |
| **Tokens de diseño** ([`tokens/`](tokens/)) | Un JSON por marca (formato W3C DTCG): paleta y tokens semánticos. `npm run build:tokens` los convierte con Style Dictionary en `public/themes/<marca>.css` y revisa el contraste WCAG AA de 20 parejas de colores. | Cambiar el archivo cambia la marca; el componente no tiene ningún color, fuente ni medida escritos a mano. |
| **Servidor propio** ([`src/server/`](src/server/)) | Node + Express. Valida, pide y renueva el token, guarda en la Data Extension, pide el enlace de pago, lo verifica y responde con códigos propios. | Es el único que conoce las credenciales (en `.env`). Escucha solo en `127.0.0.1`. |
| **SQLite local** (`node:sqlite`, incluido en Node) | Idempotencia de cada envío y cola de pendientes. La fila se guarda cifrada (AES-256-GCM) y se borra al terminar. | No hay que instalar una base de datos. En `data/` (ignorada por git). |
| **Bloque de WordPress** ([`wordpress/`](wordpress/)) | Envuelve el mismo Web Component; la marca se elige en el editor. Se corre con WordPress Playground (sin PHP ni Docker). | Demuestra que el componente es reutilizable de verdad. |
| **Mockoon** (`:3001`) | Simula Marketing Cloud (token y Data Extension) y la pasarela, con fallos a propósito. | Es el archivo de la prueba: no está en el repositorio porque trae las credenciales de prueba. |

Imagen para la presentación: [`docs/diagramas/arquitectura.png`](docs/diagramas/arquitectura.png).

---

## 3. Flujo y manejo de fallos

**Parte 1 — guardar el lead en la Data Extension**

```mermaid
sequenceDiagram
  actor P as Persona
  participant WC as Formulario<br/>(Web Component)
  participant S as Servidor propio
  participant BD as SQLite local<br/>(idempotencia y cola)
  participant MC as Marketing Cloud<br/>(token y Data Extension)

  P->>WC: Llena el formulario y envía
  WC->>WC: Valida con validation.js
  break Hay datos inválidos
    WC-->>P: Mensaje en cada campo y foco en el primero (no se envía nada)
  end
  WC->>S: POST /api/cotizaciones + Idempotency-Key
  S->>S: Vuelve a validar (mismo archivo, esquema estricto)
  break Datos inválidos (alguien se saltó el formulario)
    S-->>WC: 400 ERROR_VALIDACION con el error de cada campo
  end
  break La clave ya llegó antes (doble clic o reenvío)
    S-->>WC: La misma respuesta, sin volver a llamar a Marketing Cloud
  end
  S->>BD: Guarda la fila cifrada ANTES de llamar a Marketing Cloud
  opt No hay token vigente (se renueva 60 s antes de vencer)
    S->>MC: POST /v2/token
  end
  S->>MC: POST …/key:LEADS_HOGAR/rowset (upsert de la fila completa)
  alt 401 Token expired
    S->>MC: Pide otro token y reintenta 1 vez
  else 503, red caída o tiempo agotado
    S->>MC: Reintenta a los 0,5 s, 1 s y 2 s (es upsert: no duplica)
  end
  alt 200 · lead guardado
    Note over S,MC: Sigue con el enlace de pago (parte 2)
  else 400 · rechazado (reintentar no lo arregla)
    S->>BD: Queda EN_REVISION + alerta en el log
    S-->>WC: 202 LEAD_EN_REVISION
    WC-->>P: «No pudimos registrar tu cotización. Ya avisamos al equipo.»
  else Sigue caído después de los reintentos
    S->>BD: Queda PENDIENTE en la cola
    S-->>WC: 202 LEAD_EN_COLA
    WC-->>P: «Recibimos tus datos. El registro está demorado, no tienes que volver a llenarlos.»
    loop La cola revisa cada 10 s y reintenta a los 10 s, 20 s, 40 s… (máx. 5 min)
      S->>MC: Reenvía la fila hasta que responde 200
    end
  end
```

**Parte 2 — pedir el enlace de pago y redirigir**

```mermaid
sequenceDiagram
  actor P as Persona
  participant WC as Formulario<br/>(Web Component)
  participant S as Servidor propio
  participant PG as Pasarela de pago
  participant MC as Data Extension<br/>LEADS_HOGAR

  Note over S,MC: Solo si el lead quedó guardado en la Data Extension
  S->>PG: POST /payment-links · 19900 COP · reference = IdCotizacion<br/>(Bearer: el mismo token de Marketing Cloud)
  Note over P,WC: A los 3 s: «Estamos generando tu enlace de pago… No cierres esta ventana.»
  alt 200 con payment_url (a veces tarda 8 s)
    S->>S: Verifica que el enlace sea de la pasarela (mismo origen) y de esta cotización
    S->>MC: Upsert de la fila completa con EstadoPago = ENLACE_GENERADO
    S-->>WC: 201 LEAD_GUARDADO + urlPago
    WC->>P: Redirige al checkout
  else 422 · pago rechazado
    S->>MC: EstadoPago = RECHAZADO
    S-->>WC: 201 LEAD_GUARDADO + pago RECHAZADO
    WC-->>P: «Tu cotización está guardada, pero el pago fue rechazado» + Reintentar pago
  else No responde ni al reintento (15 s, red caída o 5xx)
    S->>PG: 1 reintento con la misma reference
    S->>MC: EstadoPago = ERROR_PASARELA
    S-->>WC: 201 LEAD_GUARDADO + pago ERROR_PASARELA
    WC-->>P: «Tu cotización está guardada, pero la pasarela no responde» + Reintentar pago
  end
  opt La persona pulsa «Reintentar pago»
    WC->>S: POST /api/cotizaciones/:id/pago (no crea otro lead)
    alt Pasaron más de 24 h (los datos ya se borraron)
      S-->>WC: 410 COTIZACION_VENCIDA
      WC-->>P: «Esta cotización ya venció» + Volver a cotizar
    else Dentro de las 24 h
      S->>PG: La misma reference: se repite el bloque anterior
    end
  end
  Note over S,MC: Si la Data Extension falla al actualizar EstadoPago, la persona recibe igual su resultado<br/>y la cola reenvía la fila. Un enlace que no es de la pasarela nunca se usa para redirigir.
```

Imágenes para la presentación: [`docs/diagramas/secuencia-lead.png`](docs/diagramas/secuencia-lead.png) y
[`docs/diagramas/secuencia-pago.png`](docs/diagramas/secuencia-pago.png).

Los tres fallos que pide la prueba, en resumen:

| Fallo | Qué hace el sistema | Qué ve la persona |
| --- | --- | --- |
| **Token vencido** (`401 Token expired`) | Lo renueva antes de los 20 min (proactivo) y, si igual llega un `401`, pide otro y reintenta una vez (reactivo). | Nada: el envío termina bien. |
| **La Data Extension rechaza el registro** (`400`) | No reintenta (el dato no se arregla solo): el lead queda en revisión manual, cifrado, con una alerta en el log. No se pide el pago. | «No pudimos registrar tu cotización. Ya avisamos al equipo. Intenta más tarde o contáctanos.» |
| **La pasarela no responde** | Un reintento con la misma `reference`; si falla, `EstadoPago = ERROR_PASARELA`. El lead ya está guardado. | «Tu cotización está guardada, pero la pasarela de pago no responde» + **Reintentar pago**. |

La tabla completa (doble clic, Marketing Cloud caído, pago rechazado, enlace sospechoso, cotización vencida, bots,
límite por IP…), con la prueba automática que demuestra cada caso, está en
[docs/fallos-y-seguridad.md](docs/fallos-y-seguridad.md).

---

## 4. Cómo correrlo

### Requisitos

- **Node.js 22.13 o superior** (se desarrolló con Node 24). Lo exigen `node:sqlite` y Style Dictionary 5.
- El archivo **`builder-ux-mock.json` del paquete de la prueba** (la API simulada). No está en este repositorio
  porque contiene credenciales de prueba.
- No hace falta PHP, Docker ni una base de datos: SQLite viene con Node y WordPress corre con WordPress Playground.

### Paso 1 · Instalar

```bash
git clone https://github.com/karenjuliana/cotizador-seguro-hogar.git
cd cotizador-seguro-hogar
npm install
```

### Paso 2 · Levantar la API simulada (Mockoon)

Copia `builder-ux-mock.json` del paquete en la carpeta `api/` (la ruta que usa el LEEME del paquete) y, en una
terminal aparte:

```bash
npm run mock        # equivale a: npx @mockoon/cli start --data api/builder-ux-mock.json
```

Queda en `http://localhost:3001`. Ctrl + C la detiene. **Reiniciarla pone en 1 los contadores** con los que el mock
decide cuándo fallar (ver [sección 5](#5-cómo-provocar-cada-fallo)).

### Paso 3 · Crear el archivo `.env`

```bash
cp .env.example .env
```

y completa cada valor:

| Variable | Valor para correrlo en local | ¿Obligatoria? |
| --- | --- | --- |
| `MC_BASE_URL` | `http://localhost:3001` | Sí |
| `MC_CLIENT_ID` y `MC_CLIENT_SECRET` | Las credenciales de prueba del paquete (LEEME o `env.example` del paquete) | Sí |
| `MC_DE_KEY` | `LEADS_HOGAR` | Sí |
| `PAY_BASE_URL` | `http://localhost:3001` | Sí |
| `ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:9400,http://localhost:9400` (la página demo y WordPress Playground) | Sí |
| `OUTBOX_ENCRYPTION_KEY` | Una llave nueva: `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` | Sí |
| `PORT` | `3000` si se deja vacío | No |
| `MC_TIMEOUT_MS` | `10000` si se deja vacío | No |
| `PAY_TIMEOUT_MS` | `15000` si se deja vacío (más que los 8 s que tarda el mock a propósito) | No |
| `PAYMENT_AMOUNT` y `PAYMENT_CURRENCY` | `19900` y `COP` si se dejan vacíos | No |

Atajo: el `env.example` del paquete ya trae las cinco primeras con sus valores; puedes copiarlo como `.env` y
agregar `ALLOWED_ORIGINS` y `OUTBOX_ENCRYPTION_KEY`. Si falta una variable o tiene un formato inválido, el
servidor no arranca y dice cuál es, sin imprimir su valor. El archivo `.env` nunca se sube al repositorio.

### Paso 4 · Levantar el servidor propio

```bash
npm start
```

Cuando el log muestre `servidor.iniciado`, abre <http://localhost:3000>. Los logs son líneas JSON: cada evento
dice qué pasó (`lead.guardado`, `token.renovado`, `pago.enlace_generado`…) y se identifica por `idCotizacion`,
nunca por datos de la persona.

### Paso 5 · Ver cada marca

| Dirección | Qué muestra |
| --- | --- |
| <http://localhost:3000/?marca=seguros-bolivar> | Seguros Bolívar |
| <http://localhost:3000/?marca=jelpit> | Jelpit |
| <http://localhost:3000/comparar.html> | Las dos marcas lado a lado |
| `…/?marca=jelpit&utm_source=google&utm_medium=cpc&utm_campaign=hogar` | Los UTM de la dirección viajan en campos ocultos hasta la Data Extension |

Datos de ejemplo que pasan la validación: Ana María Pérez Gómez · CC 1010101010 · `ana.perez@example.com` ·
celular 3001234567 · Bogotá D.C. · $350.000.000 · marcar la autorización.

En el panel «Controles de la demo», el selector «Respuesta del servidor» permite ver cada estado del formulario
con respuestas **simuladas** (sin gastar llamadas del mock); «Servidor real» es el flujo de verdad. El panel
también muestra, sin datos personales, lo que pasa por dentro: estados, número de cotización y clave de idempotencia.

**Solo el componente, sin Mockoon ni `.env`:** `node scripts/servidor-demo.js` abre <http://localhost:8080> con
todas las respuestas simuladas. Sirve para revisar el diseño de las dos marcas y de cada estado.

### Paso 6 · WordPress (opcional)

Con Mockoon y el servidor propio corriendo, en una tercera terminal:

```bash
npm run build:wp -- --playground
```

Copia el componente al plugin y abre WordPress 7.1 en <http://127.0.0.1:9400/cotizador/> (las dos marcas), con la
sesión de administrador iniciada. La primera vez tarda cerca de un minuto (descarga WordPress). El detalle, la
seguridad del bloque y cómo instalarlo en un WordPress real están en [wordpress/README.md](wordpress/README.md).

### Pruebas automáticas

```bash
npm test
```

Corre 465 pruebas con `node --test`, sin Mockoon ni `.env` (usan un Marketing Cloud simulado con las mismas reglas
del mock): validación e inyección (también el pasaporte con letras), armado de la fila de la Data Extension, token, reintentos, idempotencia, cola,
pago, endurecimiento HTTP, **logs sin datos personales**, el componente (ningún color ni medida escritos a mano,
contraste WCAG AA de cada marca, cada respuesta del servidor lleva a su estado), el plugin de WordPress y el tema
de su sitio de demostración.

---

## 5. Cómo provocar cada fallo

El mock falla según **cuántas veces se ha llamado a cada ruta** desde que arrancó, no según los datos. Cada envío
exitoso hace 2 llamadas a la Data Extension (crear el lead y actualizar `EstadoPago`) y 1 a la pasarela. Con
Mockoon y el servidor recién reiniciados, enviando el formulario desde el navegador:

| Para ver… | Haz esto | Qué ve la persona | Qué muestra el log |
| --- | --- | --- | --- |
| Flujo exitoso | Envíos 1 y 2 | Éxito y redirección al checkout | `lead.guardado` → `pago.enlace_generado` → `pago.estado_actualizado` |
| **Token vencido** | Envío 3 | Nada raro: termina en el checkout | `token.invalidado` → `token.renovado` |
| Pasarela lenta (8 s) | Envío 3 | A los 3 s, «Estamos generando tu enlace de pago…» y luego el checkout | `pago.intento` de ~8000 ms |
| **Pago rechazado** (`422`) | Envío 4 y luego **Reintentar pago** | «Tu cotización está guardada, pero el pago fue rechazado»; el reintento llega al checkout | `pago.rechazado` y luego `pago.enlace_generado` |
| **Pasarela no responde** | Detén el servidor y arráncalo con `PAY_BASE_URL=http://localhost:3999 npm start` (un puerto sin nada) | «…la pasarela de pago no responde» + Reintentar pago | `pago.reintento` → `pago.error_pasarela` |
| **Marketing Cloud caído** | Detén Mockoon, envía, vuelve a levantarlo y espera unos 10 s | «Recibimos tus datos. El registro está demorado…» | `lead.en_cola` → `cola.entregado` |
| Datos inválidos | Escribe un celular que empiece por 2 o `<script>` en el nombre | Un mensaje en cada campo; no se envía | — |
| **La DE rechaza el registro** (`400`) | No ocurre con datos reales: ni el formulario ni el servidor envían una fila sin `Correo` o `AutorizacionDatos`. Se demuestra con su prueba: `node --test --test-name-pattern="LEAD_EN_REVISION sin reintentar" test/server/api.test.js` | — | `lead.en_revision` con `alerta: true` |

La secuencia completa (qué llamada cae en cada fallo y por qué) está en
[docs/fallos-y-seguridad.md §2](docs/fallos-y-seguridad.md#2-cómo-provocar-cada-fallo-con-la-api-simulada).

**Doble clic o reenvío**, desde la terminal (dos envíos con la misma clave de idempotencia):

```bash
CLAVE=$(node -e "console.log(crypto.randomUUID())")
for i in 1 2; do
  curl -s -i http://localhost:3000/api/cotizaciones \
    -H 'Content-Type: application/json' -H "Idempotency-Key: $CLAVE" \
    -d '{"nombres":"Ana María","apellidos":"Pérez Gómez","tipoDocumento":"CC","numeroDocumento":"1010101010","correo":"ana.perez@example.com","celular":"3001234567","ciudad":"Bogotá D.C.","valorInmueble":350000000,"autorizacionDatos":true,"marca":"jelpit"}' \
    | grep -iE '^HTTP|^idempotent-replayed|codigo'
  echo
done
```

Las dos respuestas son iguales (mismo `idCotizacion` y mismo enlace); la segunda trae `Idempotent-Replayed: true`
y no llama otra vez a Marketing Cloud ni a la pasarela. Ojo: estos envíos también cuentan en los contadores del
mock; reinicia Mockoon si después vas a seguir la tabla de arriba.

**Inyección**: el mismo comando con `"nombres":"<script>alert(1)</script>"` o con un campo de más
(`"EstadoPago":"PAGADO"`) responde `400 ERROR_VALIDACION` con el error de cada campo, sin llamar a Marketing Cloud.

---

## 6. API del servidor propio

El navegador solo llama a estas dos rutas. Las dos exigen `Content-Type: application/json`.

**`POST /api/cotizaciones`** — crea la cotización. Cabecera `Idempotency-Key` (un UUID por envío) y, en el cuerpo,
los campos de [`campos_formulario.md`](campos_formulario.md): `nombres`, `apellidos`, `tipoDocumento`,
`numeroDocumento`, `correo`, `celular`, `ciudad`, `valorInmueble` (entero), `autorizacionDatos` (`true`), `marca`
y, opcionales, `utmSource`, `utmMedium`, `utmCampaign`.

**`POST /api/cotizaciones/:idCotizacion/pago`** — reintenta **solo** el pago de una cotización ya guardada, con la
misma `reference`. Cuerpo `{}`. Si el enlace ya existía, lo devuelve sin llamar otra vez a la pasarela.

| Respuesta | Cuándo |
| --- | --- |
| `201` (`200` al reintentar el pago) `LEAD_GUARDADO` + `idCotizacion` + `pago.estado`: `ENLACE_GENERADO` (con `urlPago`), `RECHAZADO` o `ERROR_PASARELA` | El lead quedó en la Data Extension |
| `202 LEAD_EN_COLA` | Marketing Cloud no respondió: el lead está en la cola de pendientes |
| `202 LEAD_EN_REVISION` | La Data Extension rechazó la fila: revisión manual |
| `400 ERROR_VALIDACION` | Datos inválidos o campos que no están en el contrato (un error por campo) |
| `400 SOLICITUD_INVALIDA` | Falta `Idempotency-Key`, cuerpo con datos en el reintento de pago o campo trampa lleno |
| `409 CONFLICTO_IDEMPOTENCIA` | La misma clave llega con otros datos |
| `409 LEAD_EN_COLA` / `409 LEAD_EN_REVISION` | Reintento de pago de un lead que aún no está guardado |
| `404 NO_ENCONTRADO` · `410 COTIZACION_VENCIDA` | Reintento de pago de una cotización que no existe · o de más de 24 h (sus datos ya se borraron) |
| `403` · `413` · `415` · `429` | Origen fuera de `ALLOWED_ORIGINS` · cuerpo de más de 10 KB · no es JSON · más de 30 peticiones en 10 min desde la misma IP |

El navegador nunca recibe el error crudo de Marketing Cloud o de la pasarela: el componente decide qué mostrar por
`codigo` y `pago.estado`. El contrato completo está en la cabecera de [`src/client/servidor.js`](src/client/servidor.js).

---

## 7. Supuestos y hallazgos

Lo que faltaba en el paquete, las trampas que se encontraron al leerlo y cómo se resolvió cada una.

### Lo que faltaba en el paquete

| Qué faltaba | Qué se hizo mientras tanto | Pregunta para la empresa |
| --- | --- | --- |
| **El Figma** (el LEEME dice que el enlace venía en el correo, pero no llegó) | Tokens construidos desde la identidad pública de cada marca: colores de sus sitios oficiales y tipografías libres equivalentes a las propietarias (Roboto y Roboto Condensed). Están marcados como **aproximados**. Los estados siguen patrones de formularios accesibles. Sin logos: el nombre de la marca va en texto. **Si llega el Figma, basta con reemplazar los archivos de `tokens/`** ([cómo](docs/agregar-marca.md#si-llega-el-figma)). | ¿Nos comparten el enlace? |
| **Lista de ciudades** | 56 ciudades (las 32 capitales y las principales de sus áreas metropolitanas), con su código DANE verificado contra la DIVIPOLA ([`ciudades.js`](src/shared/ciudades.js)). | ¿Hay una lista oficial? |
| **Una regla para el pasaporte** (el paquete pide «6 a 12 dígitos» para todos los tipos de documento, pero los pasaportes reales llevan letras) | **Decisión:** el pasaporte acepta 6 a 12 letras o números; la cédula y la cédula de extranjería, solo dígitos. El formulario solo deja escribir lo que admite el tipo elegido. Detalle en [Trampas de datos](#trampas-de-datos). | ¿Confirman el formato del pasaporte? |
| **Credenciales de la pasarela** | El paquete solo trae las de Marketing Cloud, y el mock acepta ese mismo token en la pasarela: se usa ese. Si llegan credenciales propias, solo cambia el gestor de token que recibe el cliente de pago. | ¿Usa el mismo token o tiene credenciales propias? |
| **Subscriber Key y retención** | Subscriber Key = tipo + número de documento (estable; el correo cambia). Retención de 180 días por registro. | ¿Hay un estándar interno de Subscriber Key y una política de retención para leads? |
| **Política de datos de cada marca** | Se enlaza la política que publica cada sitio oficial (Jelpit la ofrece Banco Davivienda S.A.) y se guarda una versión interna del texto aceptado. | ¿Cuál es la URL y la versión vigentes, y qué sociedad es la responsable en cada cotizador? |
| **Un estado para «la cotización quedó guardada, pero el pago falló»** | Se diseñaron con los mismos tokens: pago rechazado, pasarela no responde, registro demorado, en revisión y cotización vencida. | — |
| — | Las credenciales de prueba vienen dentro del mock, del LEEME y de `env.example`: esos archivos **no** se suben al repositorio. `.env.example` lleva solo los nombres de las variables. | — |

### Trampas del mock que cambiaron el diseño

- **Nombres de campo obligatorios:** la API responde `400` si en `values` faltan `Correo` o `AutorizacionDatos`.
  La Data Extension usa exactamente esos nombres.
- **Cada actualización debe llevar la fila completa:** por eso actualizar `EstadoPago` reenvía toda la fila (es un
  *upsert* por llave primaria, así que no duplica).
- **Los fallos dependen de un contador por ruta, y toda llamada cuenta, también las que fallan:** un reintento
  consume el número siguiente (la llamada 5 da `401` y su reintento, la 6, da `200`). Con eso se diseñaron los
  reintentos y la secuencia de la demostración. El orden de prioridad entre reglas está en
  [docs/fallos-y-seguridad.md §3](docs/fallos-y-seguridad.md#3-comportamiento-del-mock).
- **El token «vence» por contador, no por tiempo:** no basta con renovarlo antes de los 20 minutos; hay que
  reaccionar al `401 Token expired`. El servidor hace las dos cosas.
- **La pasarela tarda 8 s a propósito:** un tiempo máximo corto la daría por caída sin estarlo. Se espera hasta
  15 s y la interfaz avisa a los 3 s que está esperando.
- **El mock solo revisa la primera fila del arreglo:** el servidor envía una fila por llamada, así cada lead tiene su
  propia respuesta y su propio reintento.
- **Con el mock en marcha, todo reintento termina bien:** para ver la cola de pendientes hay que detener Mockoon. Y
  bajar `PAY_TIMEOUT_MS` no sirve para mostrar «pasarela no responde» (el reintento cae en una llamada normal): se
  apunta la pasarela a un puerto vacío.

### Trampas de datos

- **`ValorInmueble` llega hasta 3.000.000.000**, pero el tipo `Number` de Marketing Cloud es un entero de 32 bits
  (máximo 2.147.483.647). El campo es **`Decimal(18,0)`**. (La ayuda de Salesforce da 2.147.483.648 como máximo:
  es una errata.)
- **La regla del número de documento no sirve para el pasaporte.** El paquete pide «6 a 12 dígitos» para los tres
  tipos (CC, CE y PA), pero los pasaportes combinan letras y números: el estándar de la OACI para pasaportes de
  lectura mecánica (Doc 9303) usa A–Z y 0–9. Con la regla al pie de la letra, una persona extranjera no podría
  cotizar y ese lead se perdería. **Decisión:** el pasaporte acepta **6 a 12 letras o números** y la cédula y la
  cédula de extranjería siguen con **6 a 12 dígitos**.
  - **Validación:** la misma regla está en el formulario y en el servidor (`src/shared/validation.js`). Si el tipo
    falta o no es válido, se aplica la regla más estricta (solo dígitos). Solo se aceptan letras A–Z, sin tildes,
    ñ ni símbolos, así que la protección contra inyección no cambia.
  - **En pantalla:** con cédula, el campo solo deja escribir dígitos y muestra el teclado numérico. Con
    pasaporte, deja letras y números, los pasa a mayúsculas y cambia la ayuda. Si alguien escribe un pasaporte
    con letras y luego cambia a cédula, el número no se borra: se marca el error para que lo corrija.
  - **En la Data Extension:** el pasaporte se guarda en mayúsculas, así `ab123456` y `AB123456` son la misma llave
    primaria y no se duplica el lead. El `SubscriberKey` queda, por ejemplo, `PAAB123456`.
- **`NumeroDocumento` es `Text`**, no número: no pierde ceros a la izquierda y admite las letras del pasaporte. Por
  eso la decisión anterior no obligó a cambiar la Data Extension.
- **Fechas:** Marketing Cloud guarda los campos `Date` sin zona horaria y genera sus propias fechas en hora central
  de EE. UU. (UTC−6). El servidor envía todas las fechas en esa misma hora para que `FechaCreacion` (la pone
  Marketing Cloud) y `FechaActualizacion` (la pone el servidor) no queden con 6 horas de diferencia.
- **Retención:** solo se puede activar al crear la Data Extension, y con «registros individuales» cada fila se
  cuenta desde su creación.

El razonamiento completo de la Data Extension (campos, llave primaria, retención y autorización según la Ley 1581
de 2012) está en [docs/data-extension.md](docs/data-extension.md), con sus fuentes oficiales.

---

## 8. Dónde se cumple cada requisito

| Requisito de la prueba | Dónde se cumple |
| --- | --- |
| Formulario «Seguro de hogar» como componente reutilizable | [`src/client/cotizador-hogar.js`](src/client/cotizador-hogar.js): el mismo componente en la página demo y en WordPress |
| Estilos desde tokens; cambiar el archivo cambia la marca (Seguros Bolívar y Jelpit) | [`tokens/`](tokens/) → `public/themes/` · [docs/agregar-marca.md](docs/agregar-marca.md) |
| Data Extension: nombre, External Key, sendable y relación con el Subscriber Key | [docs/data-extension.md §1](docs/data-extension.md#1-nombre-external-key-y-envío) |
| Tipo, longitud, obligatorio y valor por defecto de cada campo | [docs/data-extension.md §2](docs/data-extension.md#2-campos) · [`src/shared/data-extension.js`](src/shared/data-extension.js) |
| Llave primaria y qué pasa si la misma persona cotiza dos veces | [docs/data-extension.md §3](docs/data-extension.md#3-llave-primaria-y-registros-repetidos) · upsert en [`src/server/cliente-de.js`](src/server/cliente-de.js) |
| Política de retención | [docs/data-extension.md §4](docs/data-extension.md#4-política-de-retención) |
| Registro de la autorización (Ley 1581 de 2012) | [docs/data-extension.md §5](docs/data-extension.md#5-autorización-de-tratamiento-de-datos-ley-1581-de-2012) · casilla desmarcada en el formulario |
| Validar en el cliente **y** en el servidor | [`src/shared/validation.js`](src/shared/validation.js), un solo archivo para los dos · [`test/shared/validation.test.js`](test/shared/validation.test.js) |
| Obtener el token y guardar el registro en Marketing Cloud | [`src/server/token.js`](src/server/token.js) · [`src/server/cliente-de.js`](src/server/cliente-de.js) · [video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) |
| Si se guardó, pedir el enlace de pago y redirigir | [`src/server/cliente-pago.js`](src/server/cliente-pago.js) · [`src/server/cotizaciones.js`](src/server/cotizaciones.js) · [video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) |
| Token vencido, registro rechazado y pasarela que no responde: la persona sabe qué pasó y qué hacer | [Sección 3](#3-flujo-y-manejo-de-fallos) · [docs/fallos-y-seguridad.md §1](docs/fallos-y-seguridad.md#1-tabla-de-fallos) · [video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) (token vencido, pago rechazado, Marketing Cloud caído) · [capturas](docs/capturas/README.md) (los demás fallos) |
| Ningún lead se pierde ni se duplica | Upsert + `Idempotency-Key` + cola cifrada ([`almacen.js`](src/server/almacen.js), [`cola.js`](src/server/cola.js)) · [`test/server/api.test.js`](test/server/api.test.js) · [video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) (la cola entrega el lead cuando Marketing Cloud vuelve) |
| Nada de llaves ni tokens en el front | [Arquitectura](#2-arquitectura): el componente solo llama a `/api`; CSP con `connect-src 'self'` |
| Nada de cédula, teléfono ni correo en los logs | [`src/server/logger.js`](src/server/logger.js) · prueba que busca los datos de prueba en todos los logs |
| Validación contra inyección | Listas blancas por campo y esquema estricto · [docs/fallos-y-seguridad.md §4.3](docs/fallos-y-seguridad.md#43-validación-e-inyección) |
| Llaves en variables de entorno, nunca en el repositorio | `.env` ignorado por git · [`.env.example`](.env.example) sin valores · [`src/server/config.js`](src/server/config.js) |
| *(Plus)* Bloque de WordPress | [`wordpress/`](wordpress/README.md) · [video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) (todo el flujo se hace desde WordPress) |
| Contar qué IA se usó y para qué | [docs/uso-ia.md](docs/uso-ia.md) |
| Identificar lo que falta y preguntar | [Sección 7](#7-supuestos-y-hallazgos) |

---

## 9. Estructura del proyecto

```
api/openapi.yaml          especificación de la API simulada (el mock builder-ux-mock.json va aquí, sin versionar)
campos_formulario.md      reglas de cada campo del formulario (del paquete de la prueba)
tokens/<marca>.json       tokens de diseño de cada marca (fuente de verdad visual)
public/                   página demo (index.html), comparador de marcas y checkout simulado
  themes/<marca>.css      variables CSS generadas desde tokens/ con npm run build:tokens
src/client/               Web Component <cotizador-hogar>: plantilla, estilos, formato y comunicación con el servidor
src/shared/               lo que comparten navegador y servidor: validation.js, ciudades.js, marcas.js, data-extension.js
src/server/               servidor propio: config, logger, token, cliente de la DE, cliente de pago, almacén, cola, app
test/                     pruebas con node --test (shared/, server/, client/, wordpress/)
docs/                     data-extension.md, fallos-y-seguridad.md, agregar-marca.md, uso-ia.md,
                          diagramas/ (imágenes de los diagramas) y capturas/
scripts/                  build-tokens.js, contraste.js (WCAG), build-wp.js y servidor-demo.js (demo sin servidor)
wordpress/                plugin cotizador-hogar/ (bloque), tema cotizador-demo/ y blueprint.json (sitio de demostración en Playground)
data/                     base SQLite local y registros (se crea al correr; ignorada por git)
```

| Comando | Qué hace |
| --- | --- |
| `npm run mock` | Levanta la API simulada en `http://localhost:3001` |
| `npm start` | Levanta el servidor propio en `http://localhost:3000` (lee `.env`) |
| `npm test` | Corre las pruebas automáticas |
| `npm run build:tokens` | Convierte los tokens de cada marca en `public/themes/<marca>.css` y revisa el contraste |
| `npm run build:wp` | Copia el componente y los temas al plugin de WordPress (`-- --playground` además lo abre) |
| `node scripts/servidor-demo.js` | Página demo con respuestas simuladas en `http://localhost:8080`, sin Mockoon ni `.env` |

Las imágenes de [`docs/diagramas/`](docs/diagramas/) se exportaron de los bloques Mermaid de este README (Mermaid
11): si cambia un diagrama, se edita aquí y se vuelve a exportar, por ejemplo pegando el bloque en
<https://mermaid.live> → *Actions* → *PNG*.
