# Cotizador «Seguro de hogar»

Formulario de cotización reutilizable para varias marcas (Seguros Bolívar y Jelpit) que cambia de apariencia solo
con cambiar su archivo de tokens de diseño. Un servidor propio guarda cada lead en la Data Extension `LEADS_HOGAR`
de Salesforce Marketing Cloud y luego pide un enlace de pago a la pasarela y redirige a la persona. El mismo
formulario se entrega también como bloque de WordPress.

> **Estado:** en construcción (prueba técnica Builder UX). Este README se completa al final del proyecto.

## Requisitos

- Node.js **22.13 o superior** (se usa `node:sqlite`, incluido en Node).
- El archivo `builder-ux-mock.json` del paquete de la prueba (la API simulada). No está en este repositorio porque
  contiene credenciales de prueba.

## Puesta en marcha

```bash
npm install

# 1. Variables de entorno: copia la plantilla y completa los valores del paquete de la prueba
cp .env.example .env

# 2. API simulada de Marketing Cloud y de la pasarela (Mockoon, http://localhost:3001)
#    Copia builder-ux-mock.json del paquete en la carpeta api/ y ejecuta:
npm run mock
```

| Comando | Qué hace |
| --- | --- |
| `npm run mock` | Levanta la API simulada en `http://localhost:3001` (Ctrl + C la detiene; reiniciarla pone sus contadores en 1). |
| `npm start` | Levanta el servidor propio. |
| `npm test` | Corre las pruebas automáticas (`node --test`). |
| `npm run build:tokens` | Convierte los tokens de cada marca en variables CSS. |
| `npm run build:wp` | Prepara el plugin de WordPress con el componente y los temas. |

## Seguridad

- Las credenciales viven solo en `.env`, que nunca se sube al repositorio. `.env.example` lleva solo los nombres.
- El navegador habla únicamente con el servidor propio; nunca con Marketing Cloud ni con la pasarela.
- Los registros (logs) no contienen documento, celular, correo, tokens ni el cuerpo de las peticiones.

## Estructura

```
api/          openapi.yaml (especificación de la API simulada)
tokens/       tokens de diseño de cada marca
public/       páginas demo y temas CSS generados
src/client/   Web Component <cotizador-hogar>
src/shared/   validación y contrato de datos (cliente y servidor)
src/server/   servidor propio
test/         pruebas automáticas
docs/         documentación (Data Extension, fallos y seguridad, nueva marca, uso de IA)
scripts/      build de tokens y del plugin
wordpress/    plugin con el bloque «Cotizador Seguro de Hogar»
```
