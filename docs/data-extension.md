# Data Extension `LEADS_HOGAR`

Diseño de la Data Extension (DE) de Salesforce Marketing Cloud (SFMC) donde se guarda cada lead del cotizador
«Seguro de hogar». El documento responde los cinco puntos del reto:

1. [Nombre, External Key y envío (sendable)](#1-nombre-external-key-y-envío)
2. [Campos: tipo, longitud, obligatorio y valor por defecto](#2-campos)
3. [Llave primaria y qué pasa si la misma persona cotiza dos veces](#3-llave-primaria-y-registros-repetidos)
4. [Política de retención](#4-política-de-retención)
5. [Registro de la autorización de datos (Ley 1581 de 2012)](#5-autorización-de-tratamiento-de-datos-ley-1581-de-2012)

Además: [mapeo pantalla → Data Extension](#6-mapeo-pantalla--contrato--data-extension),
[cómo se usa en el código](#7-cómo-se-usa-en-el-código), [cómo se crea en SFMC](#8-cómo-se-crea-en-sfmc),
[supuestos](#9-supuestos-y-preguntas-abiertas) y [fuentes](#fuentes).

> El diseño está también en código, para que documento y sistema no se separen:
> [`src/shared/data-extension.js`](../src/shared/data-extension.js) define los campos y arma cada fila, y
> [`src/shared/validation.js`](../src/shared/validation.js) tiene las reglas que aplican **igual** el formulario
> y el servidor. Las pruebas están en [`test/shared/`](../test/shared/).

---

## 1. Nombre, External Key y envío

| Propiedad | Valor |
| --- | --- |
| Nombre | `LEADS_HOGAR` |
| External Key | `LEADS_HOGAR` (es la llave que usa la API: `POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset`) |
| Tipo | Data Extension estándar, creada desde cero (sin plantilla) |
| Carpeta sugerida | `Data Extensions › Leads › Seguro de Hogar` |
| Descripción | Leads del cotizador «Seguro de hogar» (todas las marcas). Una fila por persona y marca. |
| **Sendable** | **Sí** |
| **Relación de envío** | Campo `SubscriberKey` → *Subscribers* por **Subscriber Key** |
| Llave primaria | `TipoDocumento` + `NumeroDocumento` + `Marca` ([punto 3](#3-llave-primaria-y-registros-repetidos)) |
| Retención | Registros individuales a los 180 días ([punto 4](#4-política-de-retención)) |

**¿Por qué sendable?** El valor del lead está en el seguimiento: confirmar la cotización, recordar el pago
pendiente o retomar a quien no pagó. Con la DE *sendable* se le puede enviar directamente desde Email Studio o
Journey Builder, sin copiar los datos a otra tabla.

**¿Por qué el campo `SubscriberKey` (= tipo + número de documento, p. ej. `CC1010101010`)?**

- **Es estable.** El correo cambia (y a veces lo comparte una familia); el documento no. Usar el correo como
  Subscriber Key crea contactos duplicados cuando la persona lo cambia.
- **Lleva el tipo de documento** porque `CC 123456` y `CE 123456` pueden ser dos personas distintas.
- **No incluye la marca**: la persona es la misma en Seguros Bolívar y en Jelpit, y así SFMC la ve como un solo
  contacto. La separación por marca la da la columna `Marca` (ver punto 3).
- **Es un solo campo**, como pide la relación de envío; por eso se calcula en el servidor en lugar de usar
  directamente los campos de la llave primaria. Es `Text(50)`: SFMC solo permite relacionar con el Subscriber
  Key campos de tipo Text, EmailAddress o Phone.
- Si la empresa ya tiene un estándar de Subscriber Key (por ejemplo, un ID de CRM), cambia solo cómo se calcula
  este valor (`construirSubscriberKey` en el código); la estructura de la DE sigue igual.

> **Al enviar:** cada marca debe enviar solo a sus filas (filtrando por `Marca`, con un filtro o una consulta)
> para usar la autorización que la persona le dio a esa marca.

---

## 2. Campos

21 campos: 9 del formulario, 1 oculto (marca), 3 de campaña (UTM) y 8 que calcula el servidor o SFMC.
Las longitudes de texto son las mismas que aplica la validación, así que SFMC nunca recibe un valor que tenga
que cortar o rechazar.

| # | Campo | Tipo SFMC | Longitud | Obligatorio | Por defecto | De dónde sale | Validación / nota |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `TipoDocumento` | Text | 2 | Sí · **PK** | — | Formulario | `CC`, `CE` o `PA` |
| 2 | `NumeroDocumento` | Text | 12 | Sí · **PK** | — | Formulario | `CC` y `CE`: 6 a 12 dígitos. `PA` (pasaporte): 6 a 12 letras o números, en mayúsculas. **Text**, no número: conserva ceros a la izquierda y admite las letras del pasaporte |
| 3 | `Marca` | Text | 30 | Sí · **PK** | — | Atributo `marca` del componente | `seguros-bolivar` o `jelpit` |
| 4 | `SubscriberKey` | Text | 50 | Sí | — | Servidor: `TipoDocumento` + `NumeroDocumento` | Relación de envío con el Subscriber Key |
| 5 | `IdCotizacion` | Text | 36 | Sí | — | Servidor: UUID nuevo por cotización | Es la `reference` del enlace de pago |
| 6 | `Nombres` | Text | 100 | Sí | — | Formulario | Solo letras (con tildes y ñ) y espacios |
| 7 | `Apellidos` | Text | 100 | Sí | — | Formulario | Solo letras (con tildes y ñ) y espacios |
| 8 | `Correo` | EmailAddress | 254 | Sí | — | Formulario | Formato de correo; se guarda en minúsculas. **Nombre exigido por la API** |
| 9 | `Celular` | Phone | 10 (Phone admite hasta 15 dígitos) | Sí | — | Formulario | 10 dígitos que empiezan por 3 (sin indicativo) |
| 10 | `Ciudad` | Text | 60 | Sí | — | Formulario (lista) | Una ciudad de la lista; se guarda el nombre oficial |
| 11 | `ValorInmueble` | **Decimal** | 18, 0 | Sí | — | Formulario | Entero en pesos, de 50.000.000 a 3.000.000.000 |
| 12 | `AutorizacionDatos` | Boolean | — | Sí | `False` | Formulario (casilla) | Debe ser `true`. **Nombre exigido por la API** |
| 13 | `FechaAutorizacion` | Date | — | Sí | — | Servidor: hora en que recibió el envío | Prueba de la autorización |
| 14 | `VersionPoliticaDatos` | Text | 20 | Sí | — | Servidor: configuración de la marca | Versión del texto y la política aceptados |
| 15 | `CanalAutorizacion` | Text | 50 | Sí | `web-cotizador-hogar` | Servidor | Dónde se dio la autorización |
| 16 | `EstadoPago` | Text | 20 | No | `PENDIENTE` | Servidor | `PENDIENTE`, `ENLACE_GENERADO`, `RECHAZADO`, `ERROR_PASARELA` |
| 17 | `UtmSource` | Text | 100 | No | vacío | URL de la página | Letras, números, espacio, `.`, `_`, `-` |
| 18 | `UtmMedium` | Text | 100 | No | vacío | URL de la página | Ídem |
| 19 | `UtmCampaign` | Text | 100 | No | vacío | URL de la página | Ídem |
| 20 | `FechaCreacion` | Date | — | Sí | Fecha actual del sistema | SFMC, al insertar | **No se envía**: así el upsert nunca la cambia |
| 21 | `FechaActualizacion` | Date | — | Sí | — | Servidor, en cada upsert | Última vez que cambió la fila |

### Decisiones de tipo que conviene destacar

- **`ValorInmueble` es `Decimal(18,0)`, no `Number`.** El tipo `Number` de SFMC es un entero de 32 bits: su
  máximo es **2.147.483.647** (la ayuda de SFMC escribe 2.147.483.648, una errata), y el formulario acepta hasta
  **3.000.000.000**. Con `Number`, un inmueble de 2.500 millones fallaría al guardarse. `Decimal` sigue siendo
  numérico (se puede filtrar y segmentar por rango); SFMC admite hasta 38 dígitos de precisión y 17 de escala, y
  **no deja cambiar la longitud después de crear el campo**, por eso se dejan 18 dígitos de holgura. Los valores
  son enteros en pesos, así que la escala es 0; si la cuenta exigiera decimales, `Decimal(18,2)` funciona igual.
- **`NumeroDocumento` es `Text`.** Es un identificador, no una cantidad: un número perdería los ceros a la
  izquierda y no admitiría las letras de los pasaportes (ver [punto 9](#9-supuestos-y-preguntas-abiertas)).
- **`Celular` es `Phone`**: SFMC acepta hasta 15 dígitos y quita cualquier carácter que no sea dígito. Se guarda
  en formato nacional de 10 dígitos; si se usa MobileConnect para SMS, hay que agregar el indicativo `57` al
  enviar.
- **Fechas en la hora de SFMC.** SFMC guarda los campos Date sin zona horaria y genera sus fechas (como el valor
  por defecto de `FechaCreacion`) en hora central de EE. UU. **sin horario de verano, es decir, UTC−6 todo el
  año**. Para que todas las fechas de la fila sean comparables, el servidor envía las suyas en esa misma hora
  (`2026-12-06T09:00:00` = 10:00 en Colombia, que es UTC−5). `FechaAutorizacion` usa la hora del servidor, no la
  del navegador, porque la del navegador se puede manipular.
- **Datos mínimos.** No se guardan IP, navegador ni datos sensibles (Ley 1581, art. 5): solo lo que necesitan la
  cotización, el pago y la prueba de la autorización.

### Ejemplo de la fila que se envía

`POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset` (con `Authorization: Bearer …`). Datos ficticios:

```json
[
  {
    "keys": { "TipoDocumento": "CC", "NumeroDocumento": "1010101010", "Marca": "seguros-bolivar" },
    "values": {
      "SubscriberKey": "CC1010101010",
      "IdCotizacion": "3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9a0b3c",
      "Nombres": "Ana María",
      "Apellidos": "Pérez Gómez",
      "Correo": "ana@correo.com",
      "Celular": "3001234567",
      "Ciudad": "Medellín",
      "ValorInmueble": 250000000,
      "AutorizacionDatos": true,
      "FechaAutorizacion": "2026-12-06T09:00:00",
      "VersionPoliticaDatos": "2026-12-v1",
      "CanalAutorizacion": "web-cotizador-hogar",
      "EstadoPago": "PENDIENTE",
      "UtmSource": "facebook",
      "UtmMedium": "cpc",
      "UtmCampaign": "hogar-diciembre",
      "FechaActualizacion": "2026-12-06T09:00:00"
    }
  }
]
```

**Siempre se envía la fila completa**, también cuando solo cambia `EstadoPago`: la API rechaza (`400`) cualquier
fila sin `Correo` o `AutorizacionDatos`. Esta fila se probó contra la API simulada: la inserción y la
actualización del estado del pago responden `200`.

---

## 3. Llave primaria y registros repetidos

**Llave primaria: `TipoDocumento` + `NumeroDocumento` + `Marca`.** Una fila por persona y por marca.

| Alternativa | Por qué no |
| --- | --- |
| `IdCotizacion` | Cada cotización sería una fila nueva: la misma persona aparecería varias veces (justo lo que se quiere evitar). |
| `Correo` | La persona lo cambia y una familia puede compartirlo: se mezclarían personas o se duplicaría una. |
| Solo el documento (sin `Marca`) | Una cotización en Jelpit sobrescribiría el lead y la autorización que la persona le dio a Seguros Bolívar. |

La llave cumple las reglas de SFMC: los campos de la llave son obligatorios (no pueden quedar vacíos), los de
texto tienen longitud definida, son 3 campos (el máximo que SFMC recomienda) y suman como máximo 44 caracteres
(el límite es 850). **SFMC no deja cambiar la llave primaria después de crear la DE**, por eso se decide antes.

**Cómo se guarda: upsert.** La ruta `rowset` inserta la fila si la llave no existe y la **actualiza** si ya
existe. Por eso la misma persona nunca queda duplicada, y reintentar un envío (por un `503`, un token vencido o un
doble clic) es seguro: termina en la misma fila.

### Ejemplo: la misma persona cotiza dos veces

1. **6 de diciembre, 10:00.** Ana (CC 1010101010) cotiza en Seguros Bolívar una casa de $250.000.000 con
   `ana@correo.com`. No existe la llave → **se inserta** la fila.
2. **7 de diciembre, 18:30.** Ana vuelve a cotizar en Seguros Bolívar, ahora con `ana.perez@trabajo.com` y por
   $300.000.000. La llave `CC` + `1010101010` + `seguros-bolivar` ya existe → **se actualiza** la misma fila.

| Campo | Después del envío 1 | Después del envío 2 |
| --- | --- | --- |
| `TipoDocumento` + `NumeroDocumento` + `Marca` | `CC` · `1010101010` · `seguros-bolivar` | igual (es la llave) |
| `IdCotizacion` | `3f2b8c1e-…` | `9a1b2c3d-…` (cotización nueva) |
| `Correo` | `ana@correo.com` | `ana.perez@trabajo.com` |
| `ValorInmueble` | 250000000 | 300000000 |
| `FechaAutorizacion` | 6 de diciembre | 7 de diciembre (volvió a marcar la casilla) |
| `EstadoPago` | `ENLACE_GENERADO` | `PENDIENTE` al guardar y, enseguida, el resultado del nuevo pago |
| `FechaCreacion` | 6 de diciembre | **6 de diciembre** (no cambia: no se envía) |
| `FechaActualizacion` | 6 de diciembre | 7 de diciembre |
| Filas de Ana en la DE | **1** | **1** |

3. **Si Ana cotiza después en Jelpit**, la llave cambia (`Marca = jelpit`) → **se inserta otra fila**. Es correcto:
   son dos leads de dos marcas, cada uno con su propia autorización. Las dos filas comparten el mismo
   `SubscriberKey`, así que en SFMC siguen siendo un solo contacto.

**Qué se pierde y cómo se resolvería.** La DE guarda la **última** cotización de cada persona por marca, no el
historial. Si el negocio necesita el historial, se agrega una segunda DE `COTIZACIONES_HOGAR` con llave
`IdCotizacion` (una fila por cotización, solo inserciones), relacionada con esta por `SubscriberKey`.

---

## 4. Política de retención

**Configuración en SFMC** (*Data Retention Policy*, **al crear la DE**: SFMC solo deja modificar la retención
de una DE que la tenía activada desde su creación; no se puede agregar después):

| Opción | Valor | Por qué |
| --- | --- | --- |
| Retención | Activada | Los datos personales no se guardan indefinidamente. |
| Qué se borra | **Registros individuales** (*Individual Records*) | Cada lead se borra cuando cumple su plazo; la DE y los leads recientes se conservan. Las otras opciones (*All Records*, *All Records and Data Extension*) borrarían todos los leads a la vez, también los de ayer. |
| Periodo | **180 días** | Cubre la vigencia de la cotización y el ciclo de seguimiento comercial. Es un supuesto ajustable a la política de la empresa. |
| *Reset period on import* | Desmarcada | Sirve para alargar el plazo tras una nueva importación; aquí los leads llegan por API, no por importación. |

**Desde cuándo se cuenta.** Con registros individuales, SFMC borra cada fila según su **fecha de creación**
(la misma que guarda `FechaCreacion`). La documentación no indica que una actualización (upsert) reinicie ese
plazo, así que se cuentan 180 días **desde el primer contacto** de la persona con esa marca. Si el negocio
prefiere contar desde la última cotización, la retención nativa se reemplaza por una automatización (Automation
Studio) que borre las filas con `FechaActualizacion` de hace más de 180 días.

**Justificación legal.** La Ley 1581 de 2012 (art. 4, literal b: principio de finalidad) y el Decreto 1377 de 2013
(art. 11, hoy art. 2.2.2.25.2.8 del Decreto 1074 de 2015) permiten tratar los datos personales solo «durante el
tiempo que sea razonable y necesario» para la finalidad informada, y piden suprimirlos una vez cumplida. La
finalidad aquí es cotizar, cobrar y hacer seguimiento a esa cotización: cuando el lead deja de tener esa
utilidad, se borra.

**Otros casos:**

- **Si la persona compra**, sus datos pasan a los sistemas de clientes de la aseguradora con otra base legal (el
  contrato); el lead de esta DE se borra igual al cumplir su plazo.
- **Si la persona pide suprimir sus datos o revoca la autorización**, no se espera el plazo: se borra su fila (o se
  pone `AutorizacionDatos = false` mientras se tramita) y se da de baja en *All Subscribers* para que no reciba
  más envíos.
- **Copias en el servidor propio:** el servidor solo guarda datos personales (cifrados) mientras los necesita:
  mientras el lead está pendiente de entregarse a SFMC y mientras su pago no termina (para que la persona pueda
  reintentar el pago sin volver a llenar el formulario). Los borra al generarse el enlace de pago y, si nadie
  reintenta un pago rechazado, como máximo 24 horas después.

---

## 5. Autorización de tratamiento de datos (Ley 1581 de 2012)

### Cómo se captura

1. **Casilla desmarcada por defecto.** La persona la marca ella misma: es una autorización **previa, expresa e
   informada** (Ley 1581, art. 4, literal c) que se pide en el momento de recoger los datos (Decreto 1377,
   art. 5). Marcar la casilla es una «conducta inequívoca» (Decreto 1377, art. 7); por eso no puede venir
   marcada: «en ningún caso el silencio podrá asimilarse a una conducta inequívoca».
2. **Texto con la finalidad**, junto a la casilla (Ley 1581, art. 12: deber de informar el tratamiento, su
   finalidad y los derechos de la persona; la identificación y los datos de contacto del responsable están en la
   política enlazada). Para Seguros Bolívar:

   > Autorizo a Seguros Bolívar a tratar mis datos personales para elaborar esta cotización de seguro de hogar,
   > gestionar su pago y contactarme sobre ella por correo, llamada, SMS o WhatsApp, según su
   > [política de tratamiento de datos personales](https://d9b6rardqz97a.cloudfront.net/wp-content/uploads/2024/02/16112906/240213_transv_5335_15Feb24.pdf).
   > Sé que puedo conocer, actualizar, rectificar y suprimir mis datos, y revocar esta autorización, en
   > cualquier momento.

   El texto nombra al **responsable real** de cada marca: el pie de página de jelpit.com indica que Jelpit es un
   «servicio ofrecido por Banco Davivienda S.A.» y enlaza la política de Davivienda, así que en Jelpit el texto
   dice «Autorizo a Banco Davivienda S.A. (Jelpit)…». El texto, el responsable y el enlace de cada marca están en
   [`src/shared/marcas.js`](../src/shared/marcas.js) (`textoAutorizacion`, `responsable` y `politicaDatos`).
3. **Sin la casilla no se envía.** El formulario no deja enviar, y el servidor vuelve a validar: solo acepta el
   booleano `true` (ni `"true"`, ni `"on"`, ni `1`). Si alguien llama a la API saltándose el formulario sin
   autorización, el lead no se guarda.
4. **No se piden datos sensibles** (salud, origen étnico, biometría, etc.), así que no aplica la autorización
   especial del art. 6.

### Cómo se prueba

La ley exige obtener la autorización «por cualquier medio que pueda ser objeto de consulta posterior» (Ley 1581,
art. 9), conservar copia de ella (art. 17, literal b; Decreto 1377, art. 8) y conservar prueba de que se informó
la finalidad (art. 12, parágrafo). Cada fila guarda:

| Campo | Qué prueba |
| --- | --- |
| `AutorizacionDatos = true` | **Que** aceptó. |
| `FechaAutorizacion` | **Cuándo**: hora del servidor al recibir el envío (no la del navegador, que se puede manipular). |
| `VersionPoliticaDatos` | **Sobre qué texto**: cada versión identifica el texto de la casilla y la política enlazada. Las versiones viven en el repositorio, así que el historial de git muestra el texto exacto de cada una. |
| `CanalAutorizacion` | **Dónde**: el formulario web del cotizador. |
| `Marca` | **Ante quién**: el responsable del tratamiento. |
| `SubscriberKey` | **Quién**: la persona (tipo y número de documento). |
| `IdCotizacion` | **Qué envío**: une la fila con los registros del servidor, que se identifican solo por este ID, sin datos personales. |

**Reglas de mantenimiento:**

- Si cambia el texto de la casilla o la política, se sube `version` en `src/shared/marcas.js`. Las filas viejas
  siguen apuntando a la versión que aceptaron.
- Cada nueva cotización exige volver a marcar la casilla, y `FechaAutorizacion` queda con la autorización más
  reciente.
- **Revocación:** se actualiza la fila con `AutorizacionDatos = false` (la `FechaActualizacion` deja constancia de
  cuándo) o se borra la fila si pide supresión (Ley 1581, art. 8, literal e; Decreto 1377, art. 9).

**Normas consultadas:** Ley 1581 de 2012 (arts. 4, 5, 6, 8, 9, 12 y 17) y Decreto 1377 de 2013, hoy compilado en
el Decreto Único Reglamentario 1074 de 2015 (Libro 2, Parte 2, Título 2, Capítulo 25):

| Decreto 1377 de 2013 | Decreto 1074 de 2015 | Tema |
| --- | --- | --- |
| art. 5 | art. 2.2.2.25.2.2 | Autorización previa, a más tardar al recoger los datos |
| art. 7 | art. 2.2.2.25.2.4 | Modo de obtenerla (escrito, oral o conducta inequívoca) |
| art. 8 | art. 2.2.2.25.2.5 | Prueba de la autorización |
| art. 9 | art. 2.2.2.25.2.6 | Revocatoria y supresión |
| art. 11 | art. 2.2.2.25.2.8 | Limitaciones temporales (retención) |

---

## 6. Mapeo pantalla → contrato → Data Extension

El formulario envía al servidor un JSON con los nombres de la columna «Contrato». La validación es la misma en el
cliente y en el servidor ([`validation.js`](../src/shared/validation.js)) y el servidor además rechaza cualquier
campo que no esté en esta tabla.

| En pantalla | Contrato (JSON) | Campo DE | Validación | Normalización |
| --- | --- | --- | --- | --- |
| Nombres | `nombres` | `Nombres` | Obligatorio · solo letras y espacios · máx. 100 | Espacios simples, tildes en forma compuesta (NFC) |
| Apellidos | `apellidos` | `Apellidos` | Obligatorio · solo letras y espacios · máx. 100 | Ídem |
| Tipo de documento | `tipoDocumento` | `TipoDocumento` | Obligatorio · `CC`, `CE` o `PA` | Mayúsculas |
| Número de documento | `numeroDocumento` | `NumeroDocumento` | Obligatorio · `CC` y `CE`: 6 a 12 dígitos · `PA`: 6 a 12 letras (A–Z) o números. El formulario solo deja escribir lo que admite el tipo elegido | Quita puntos y espacios (`1.010.101.010` → `1010101010`); el pasaporte pasa a mayúsculas (`ab123456` → `AB123456`) |
| Correo electrónico | `correo` | `Correo` | Obligatorio · formato de correo · máx. 254 | Minúsculas, sin espacios |
| Celular | `celular` | `Celular` | Obligatorio · 10 dígitos que empiezan por 3 | Quita espacios, guiones, paréntesis y `+57` |
| Ciudad | `ciudad` | `Ciudad` | Obligatorio · una ciudad de la lista | Nombre oficial (acepta sin tildes o el código DANE) |
| Valor aproximado del inmueble | `valorInmueble` | `ValorInmueble` | Obligatorio · entero entre 50.000.000 y 3.000.000.000 | Número (`"$ 250.000.000"` → `250000000`) |
| Autorización de tratamiento de datos | `autorizacionDatos` | `AutorizacionDatos` | Obligatorio · debe ser `true` | — |
| *(oculto)* Marca | `marca` | `Marca` | Obligatorio · una marca configurada | Minúsculas |
| *(oculto)* `utm_source` de la URL | `utmSource` | `UtmSource` | Opcional · letras, números, espacio, `.`, `_`, `-` · máx. 100 | Si no cumple, **se descarta** (queda vacío) y el lead sigue |
| *(oculto)* `utm_medium` | `utmMedium` | `UtmMedium` | Ídem | Ídem |
| *(oculto)* `utm_campaign` | `utmCampaign` | `UtmCampaign` | Ídem | Ídem |
| — | — | `SubscriberKey`, `IdCotizacion`, `FechaAutorizacion`, `VersionPoliticaDatos`, `CanalAutorizacion`, `EstadoPago`, `FechaActualizacion` | Los calcula el servidor; si el navegador los envía, la solicitud se rechaza | — |
| — | — | `FechaCreacion` | La pone SFMC al insertar | — |

**Por qué los UTM se descartan en vez de rechazarse:** la persona no los escribe; vienen del enlace de la campaña.
Si un enlace trae un valor extraño (o malicioso), se descarta ese dato y el lead se guarda igual: perder un
cliente por un parámetro de campaña sería peor.

**Protección contra inyección.** Cada campo acepta solo los caracteres que necesita (lista blanca), así que se
rechazan `<script>`, `' OR 1=1 --`, AMPscript (`%%=…=%%`, `%%[ … ]%%`), saltos de línea, caracteres de control y
objetos (`{"$gt": ""}`). Los mensajes de error nunca repiten lo que escribió la persona. Las pruebas cubren
estos casos ([`test/shared/validation.test.js`](../test/shared/validation.test.js)).

---

## 7. Cómo se usa en el código

```js
import { validarCotizacion } from './src/shared/validation.js';
import { construirFila, conEstadoPago, ESTADOS_PAGO } from './src/shared/data-extension.js';

// 1. Validar (en el navegador al enviar, y otra vez en el servidor)
const { valido, errores, datos } = validarCotizacion(cuerpo);
// errores = { correo: { codigo: 'FORMATO', mensaje: 'Revisa tu correo: …' }, … }

// 2. Armar la fila (solo en el servidor: el ID y la fecha los pone él)
const fila = construirFila({ datos, idCotizacion: crypto.randomUUID(), fechaAutorizacion: new Date() });
// POST /hub/v1/dataevents/key:LEADS_HOGAR/rowset  con el cuerpo [fila]

// 3. Actualizar el estado del pago, reenviando la fila completa
const filaPagada = conEstadoPago(fila, ESTADOS_PAGO.ENLACE_GENERADO, new Date());
```

`construirFila` vuelve a validar los datos antes de armar la fila, así que nunca se arma una fila inválida. Si
falla, el error nombra el campo, nunca su valor (puede terminar en un log).

---

## 8. Cómo se crea en SFMC

En Contact Builder (o Email Studio) › *Data Extensions* › *Create* › *Standard Data Extension*:

1. **Propiedades:** nombre y External Key `LEADS_HOGAR`, descripción, carpeta `Leads › Seguro de Hogar`, y
   marcar **Is Sendable**.
2. **Retención:** activarla ahora (después no se puede agregar): *Individual Records*, 180 días,
   *Reset period on import* desmarcada.
3. **Campos:** los 21 de la [tabla](#2-campos), con su tipo, longitud, valor por defecto y la casilla de
   obligatorio. Marcar como llave primaria `TipoDocumento`, `NumeroDocumento` y `Marca` (no se puede cambiar
   después).
4. **Relación de envío** (*Send Relationship*): `SubscriberKey` *relates to Subscribers on* **Subscriber Key**.
5. Crear el paquete de API (*Installed Package*) con permiso de escritura sobre Data Extensions; su
   `client_id` y `client_secret` van en las variables de entorno del servidor, nunca en el código.

---

## 9. Supuestos y preguntas abiertas

| Tema | Supuesto mientras la empresa responde |
| --- | --- |
| Lista de ciudades | No viene en el paquete. Se usan las 32 capitales y las principales ciudades de sus áreas metropolitanas, con su código DANE, verificado contra la DIVIPOLA publicada en datos.gov.co ([`ciudades.js`](../src/shared/ciudades.js)). |
| Pasaporte | **Decidido.** La regla del paquete dice «6 a 12 dígitos» para todos los tipos, pero los pasaportes reales combinan letras y números (el estándar de la OACI para pasaportes de lectura mecánica, Doc 9303, usa A–Z y 0–9); con esa regla, una persona extranjera no podría cotizar. El pasaporte acepta **6 a 12 letras o números** (se guardan en mayúsculas, para que `ab123456` y `AB123456` sean la misma llave primaria); la cédula y la cédula de extranjería siguen con 6 a 12 dígitos. Como `NumeroDocumento` ya era `Text(12)`, la DE no cambia. **Pregunta:** ¿confirman el formato del pasaporte? |
| Subscriber Key | Tipo + número de documento. Si hay un estándar interno (ID de CRM), se cambia solo el cálculo. |
| Política de datos | Se enlaza la política que publica cada sitio oficial: la de Seguros Bolívar (enero de 2024, cubre a Compañía de Seguros Bolívar S.A., Seguros Comerciales Bolívar S.A. y Capitalizadora Bolívar S.A.) y, para Jelpit, la de Banco Davivienda S.A. La versión `2026-12-v1` es interna. **Pregunta:** ¿qué sociedad es la responsable en cada cotizador y cuál es la versión vigente del texto de autorización? |
| Retención | 180 días desde el primer contacto, ajustable a la política de la empresa. |
| Mensajes comerciales | La autorización cubre la cotización y su seguimiento. Si se quieren enviar ofertas de otros productos, lo recomendable es una **segunda casilla opcional** (principio de libertad), para no condicionar la cotización a aceptar publicidad. |
| Unidades de negocio | Si cada marca vive en su propia *Business Unit* de SFMC, el diseño sirve igual: la llave ya incluye `Marca`. |

---

## Fuentes

Consultadas el 6 de diciembre de 2026.

- Salesforce Help — [Tipos de dato de una Data Extension](https://help.salesforce.com/s/articleView?id=mktg.mc_es_data_extension_data_types.htm&type=5)
  (Text, Number, Decimal, Date, Boolean, EmailAddress, Phone y hora central de EE. UU.).
- Salesforce Help — [Crear una Data Extension](https://help.salesforce.com/s/articleView?id=mktg.mc_es_create_data_extension.htm&type=5)
  (Is Sendable, llave primaria, retención de registros individuales según su fecha de creación).
- Salesforce Help — [Propiedades de una Data Extension](https://help.salesforce.com/s/articleView?id=mktg.mc_es_de_properties.htm&type=5)
  (tipos que se pueden relacionar con el Subscriber Key).
- Salesforce Help — [Políticas de una Data Extension](https://help.salesforce.com/s/articleView?id=mktg.mc_es_manage_de_policies.htm&type=5)
  (opciones de retención; se activa al crear la DE).
- Salesforce Help — [Mensajes de error de una Data Extension](https://help.salesforce.com/s/articleView?id=mktg.mc_es_data_extension_error_messages.htm&type=5)
  (la llave primaria no puede ser nula; un Text sin longitud no puede ser llave).
- Salesforce Developers — [Upsert de filas por llave (`rowset`)](https://developer.salesforce.com/docs/marketing/marketing-cloud/guide/postDataExtensionRowsetByKey.html).
- [Ley 1581 de 2012](http://www.secretariasenado.gov.co/senado/basedoc/ley_1581_2012.html) (Secretaría del Senado).
- [Decreto 1377 de 2013](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=53646) y
  [Decreto 1074 de 2015](https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i=76608) (Función Pública).
- [DIVIPOLA — códigos de municipios](https://www.datos.gov.co/resource/gdxc-w37w.json) (datos.gov.co).
