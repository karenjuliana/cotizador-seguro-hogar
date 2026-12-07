# Capturas

El mismo componente `<cotizador-hogar>` con las dos marcas, en cada estado que puede ver la persona. Todas usan
datos inventados (Ana María Pérez Gómez · `ana.perez@example.com`).

**Cómo se tomaron:**

- **Estados del formulario** (`seguros-bolivar-*`, `jelpit-*`, `pasaporte-con-letras`, `dos-marcas-lado-a-lado`): en
  la página demo, con Chrome a doble resolución. Para mostrar cada estado sin depender de los contadores de la API
  simulada, la demo **simula la respuesta del servidor** con el mismo contrato del servidor real
  ([`public/demo/simulador.js`](../../public/demo/simulador.js)). El componente, sus textos y sus estilos son los
  mismos que en producción: solo cambia quién responde.
- **WordPress** (`wordpress-*`): el flujo **real**, con el servidor propio y Mockoon, en WordPress Playground.

Para reproducirlas: `node scripts/servidor-demo.js` y abrir `http://localhost:8080/?marca=<marca>&escenario=<escenario>`
(el panel «Controles de la demo» tiene la lista de escenarios). El flujo real con sus fallos se ve en el
[video](https://drive.google.com/file/d/1qK0L9OKnLrhSLtq6deEEfMJfONWSWiwk/view?usp=sharing) (4:40).

---

## 1. Los cinco estados principales

| Estado | Seguros Bolívar | Jelpit |
| --- | --- | --- |
| **Vacío.** Casilla de autorización desmarcada por defecto, ayuda en los campos con formato. | <img src="seguros-bolivar-1-vacio.png" width="300" alt="Formulario vacío, Seguros Bolívar"> | <img src="jelpit-1-vacio.png" width="300" alt="Formulario vacío, Jelpit"> |
| **Error de validación.** `<script>alert(1)</script>` en el nombre, correo incompleto, celular que empieza por 2 y autorización sin marcar: un mensaje en cada campo y no se envía nada. | <img src="seguros-bolivar-2-error.png" width="300" alt="Errores de validación, Seguros Bolívar"> | <img src="jelpit-2-error.png" width="300" alt="Errores de validación, Jelpit"> |
| **Cargando.** Botón con indicador, campos bloqueados y, a los 3 s, el aviso «Estamos generando tu enlace de pago…» (la pasarela simulada tarda 8 s). | <img src="seguros-bolivar-3-cargando.png" width="300" alt="Cargando con aviso de espera, Seguros Bolívar"> | <img src="jelpit-3-cargando.png" width="300" alt="Cargando con aviso de espera, Jelpit"> |
| **Éxito.** Número de cotización y redirección al pago (a los 1,5 s; el botón «Ir al pago ahora» la adelanta). | <img src="seguros-bolivar-4-exito.png" width="300" alt="Éxito, Seguros Bolívar"> | <img src="jelpit-4-exito.png" width="300" alt="Éxito, Jelpit"> |
| **Pago rechazado (`422`).** La cotización ya está guardada: se reintenta **solo el pago**, sin volver a llenar el formulario. | <img src="seguros-bolivar-5-pago-rechazado.png" width="300" alt="Pago rechazado, Seguros Bolívar"> | <img src="jelpit-5-pago-rechazado.png" width="300" alt="Pago rechazado, Jelpit"> |

## 2. Los demás fallos

| Estado | Seguros Bolívar | Jelpit |
| --- | --- | --- |
| **La pasarela no responde** (tiempo agotado o red caída, tras un reintento). | <img src="seguros-bolivar-pasarela-no-responde.png" width="300" alt="Pasarela no responde, Seguros Bolívar"> | <img src="jelpit-pasarela-no-responde.png" width="300" alt="Pasarela no responde, Jelpit"> |
| **Marketing Cloud caído:** el lead queda cifrado en la cola de pendientes y se entrega solo cuando el servicio vuelve. | <img src="seguros-bolivar-registro-demorado.png" width="300" alt="Registro demorado, Seguros Bolívar"> | <img src="jelpit-registro-demorado.png" width="300" alt="Registro demorado, Jelpit"> |
| **Marketing Cloud rechaza el registro (`400`):** no se reintenta; el lead queda en revisión manual con una alerta. | <img src="seguros-bolivar-en-revision.png" width="300" alt="Registro en revisión, Seguros Bolívar"> | <img src="jelpit-en-revision.png" width="300" alt="Registro en revisión, Jelpit"> |
| **Cotización vencida (`410`):** se reintentó el pago después de 24 h, cuando los datos cifrados ya se borraron. | <img src="seguros-bolivar-cotizacion-vencida.png" width="300" alt="Cotización vencida, Seguros Bolívar"> | <img src="jelpit-cotizacion-vencida.png" width="300" alt="Cotización vencida, Jelpit"> |
| **Sin conexión con el servidor:** los datos siguen en el formulario y reenviar usa la misma clave de idempotencia. | <img src="seguros-bolivar-sin-conexion.png" width="300" alt="Sin conexión, Seguros Bolívar"> | <img src="jelpit-sin-conexion.png" width="300" alt="Sin conexión, Jelpit"> |

La tabla completa de fallos, con lo que hace el sistema en cada uno y la prueba automática que lo demuestra, está en
[docs/fallos-y-seguridad.md](../fallos-y-seguridad.md#1-tabla-de-fallos).

## 3. Reutilización, pasaporte y celular

| | |
| --- | --- |
| <img src="dos-marcas-lado-a-lado.png" width="460" alt="Las dos marcas lado a lado"> | **El mismo componente con dos archivos de tokens** (`comparar.html`): colores, tipografía, radios y textos legales cambian; el código es el mismo. |
| <img src="pasaporte-con-letras.png" width="300" alt="Pasaporte con letras"> | **Pasaporte con letras.** Se escribió `ab123456`: con «Pasaporte» el campo acepta letras y números y los pasa a mayúsculas (`AB123456`); con cédula solo deja escribir dígitos. La ayuda cambia según el tipo. |
| <img src="seguros-bolivar-movil.png" width="200" alt="Seguros Bolívar en un celular"> <img src="jelpit-movil.png" width="200" alt="Jelpit en un celular"> | **Celular (390 px):** una sola columna. |

## 4. WordPress (flujo real)

| | |
| --- | --- |
| <img src="wordpress-pagina-dos-marcas.png" width="300" alt="Página de WordPress con las dos marcas"> | Una página de WordPress con el bloque «Cotizador Seguro de Hogar» dos veces, una por marca. |
| <img src="wordpress-editor-seguros-bolivar.png" width="300" alt="Editor de WordPress, Seguros Bolívar"> <img src="wordpress-editor-jelpit.png" width="300" alt="Editor de WordPress, Jelpit"> | El bloque en el editor: la marca se elige en el panel lateral y la vista previa cambia en vivo. |
| <img src="wordpress-exito-seguros-bolivar.png" width="300" alt="Éxito en WordPress, Seguros Bolívar"> <img src="wordpress-exito-jelpit.png" width="300" alt="Éxito en WordPress, Jelpit"> | Envío real desde WordPress: el lead se guardó en Marketing Cloud (simulado) y se generó el enlace de pago. |

Cómo correr WordPress y el bloque: [wordpress/README.md](../../wordpress/README.md).
