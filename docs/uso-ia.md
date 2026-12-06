# Uso de inteligencia artificial

Registro de qué herramienta de IA se usó, en qué fase y para qué. Alimenta la diapositiva «Uso de IA» de la
presentación. Cada fase agrega su entrada al terminar.

| Fecha | Fase | Herramienta | Para qué se usó | Qué verificó o decidió la persona |
| --- | --- | --- | --- | --- |
| 2026-12-06 | 0 · Entorno y preguntas | Claude Code (modelo Claude Opus 5.5) | Ordenar los insumos, crear `.gitignore`, `.env` y `.env.example` (sin valores), `package.json` con dependencias y scripts, levantar Mockoon, probar los `curl` del LEEME y sondear los contadores del mock (30 llamadas a la DE y 16 a la pasarela), README inicial y borrador del correo de preguntas. | Nombre y visibilidad del repositorio en GitHub; revisión y envío del correo de preguntas. |

## Hallazgos de la Fase 0 que la IA ayudó a detectar

- El mock cuenta **todas** las llamadas, también las fallidas, y tiene un orden de prioridad entre reglas.
  Esto define cómo se diseñan los reintentos del servidor.
- El plan pedía Node 18, pero `node:sqlite` y Style Dictionary 5 exigen Node 22: se fijó `>=22.13` en `package.json`.
- `npm audit` muestra alertas solo en herramientas de desarrollo (Mockoon y Style Dictionary); la corrección
  automática rompería Mockoon, así que se documentó en vez de aplicarla.
