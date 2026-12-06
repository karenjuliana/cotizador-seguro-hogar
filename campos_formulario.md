# Campos del formulario de cotización «Seguro de hogar»

Estos son los datos que pide la cotización. Con ellos diseñas la Data Extension `LEADS_HOGAR`: tú decides nombres de campo, tipos, longitudes, llave primaria, campos adicionales (por ejemplo fechas o marca) y retención.

| Campo en pantalla | Tipo de dato esperado | Obligatorio | Validación |
| --- | --- | --- | --- |
| Nombres | Texto | Sí | Solo letras y espacios |
| Apellidos | Texto | Sí | Solo letras y espacios |
| Tipo de documento | Lista: CC, CE, PA | Sí | Uno de los valores de la lista |
| Número de documento | Texto numérico | Sí | Entre 6 y 12 dígitos |
| Correo electrónico | Correo | Sí | Formato de correo válido |
| Celular | Teléfono | Sí | 10 dígitos, empieza por 3 |
| Ciudad | Lista de ciudades | Sí | Una ciudad de la lista |
| Valor aproximado del inmueble | Número (COP) | Sí | Entre 50.000.000 y 3.000.000.000 |
| Autorización de tratamiento de datos | Casilla | Sí | Debe estar marcada para enviar |

## Datos que el formulario no muestra pero debes enviar

| Dato | Ejemplo |
| --- | --- |
| Marca desde la que se cotiza | `seguros-bolivar` o `jelpit` |
| Parámetros UTM de la URL | `utm_source`, `utm_medium`, `utm_campaign` |

## Para el enlace de pago

| Dato | Valor para la prueba |
| --- | --- |
| `amount` | 19900 (precio mensual ficticio en COP) |
| `currency` | `COP` |
| `reference` | Un identificador único del lead que tú defines |
