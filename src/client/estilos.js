/**
 * Estilos del <cotizador-hogar> (viven dentro de su Shadow DOM, así el CSS del sitio no los rompe).
 *
 * Regla: aquí no hay colores, fuentes ni medidas "quemados". Todo sale de variables `--ch-…` que
 * define el tema de cada marca (public/themes/<marca>.css, generado desde tokens/<marca>.json).
 * Las variables CSS sí atraviesan el Shadow DOM, por eso el tema puede vivir en la página.
 *
 * Una prueba (test/client/) revisa que este archivo no tenga valores fijos, y el build de tokens
 * revisa que cada marca defina todas las variables que se usan aquí.
 */
export const ESTILOS = /* css */ `
:host {
  display: block;
  box-sizing: border-box;
  inline-size: 100%;
  max-inline-size: var(--ch-tamano-contenido-max);
  margin-inline: auto;
  color: var(--ch-color-texto-principal);
  font-family: var(--ch-fuente-familia-texto);
  font-size: var(--ch-fuente-tamano-md);
  font-weight: var(--ch-fuente-peso-regular);
  line-height: var(--ch-fuente-interlineado-texto);
}
:host([hidden]) { display: none; }
*, *::before, *::after { box-sizing: inherit; }
[hidden] { display: none !important; }

/* --- Tarjeta y encabezado --------------------------------------------------------------------- */
.tarjeta {
  overflow: hidden;
  background: var(--ch-color-superficie-base);
  border: var(--ch-borde-ancho-base) solid var(--ch-color-borde-base);
  border-radius: var(--ch-radio-tarjeta);
  box-shadow: var(--ch-sombra-tarjeta);
}
.encabezado {
  padding: var(--ch-espacio-lg);
  background: var(--ch-color-encabezado-fondo);
  color: var(--ch-color-encabezado-texto);
  border-block-end: var(--ch-borde-ancho-acento) solid var(--ch-color-encabezado-acento);
}
.marca {
  margin: 0 0 var(--ch-espacio-xxs);
  color: var(--ch-color-encabezado-marca);
  font-size: var(--ch-fuente-tamano-sm);
  font-weight: var(--ch-fuente-peso-negrita);
  text-transform: uppercase;
}
.titulo {
  margin: 0;
  font-family: var(--ch-fuente-familia-titulo);
  font-size: var(--ch-fuente-tamano-xl);
  font-weight: var(--ch-fuente-peso-titulo);
  line-height: var(--ch-fuente-interlineado-titulo);
}
.intro {
  margin: var(--ch-espacio-xs) 0 0;
  font-size: var(--ch-fuente-tamano-sm);
}
.cuerpo {
  display: grid;
  gap: var(--ch-espacio-md);
  padding: var(--ch-espacio-lg);
}

/* --- Formulario (móvil primero: una columna; dos cuando caben) --------------------------------- */
form, fieldset { display: grid; gap: var(--ch-espacio-md); }
fieldset { margin: 0; padding: 0; border: 0; min-inline-size: 0; }
.nota {
  margin: 0;
  color: var(--ch-color-texto-secundario);
  font-size: var(--ch-fuente-tamano-sm);
}
.rejilla {
  display: grid;
  gap: var(--ch-espacio-md);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--ch-tamano-columna-min)), 1fr));
}
.campo {
  display: flex;
  flex-direction: column;
  gap: var(--ch-espacio-xxs);
  min-inline-size: 0;
}
.etiqueta {
  font-size: var(--ch-fuente-tamano-sm);
  font-weight: var(--ch-fuente-peso-medio);
}
.ayuda {
  margin: 0;
  color: var(--ch-color-texto-secundario);
  font-size: var(--ch-fuente-tamano-xs);
}
.control {
  inline-size: 100%;
  min-block-size: var(--ch-tamano-control);
  padding: var(--ch-espacio-xs) var(--ch-espacio-sm);
  color: var(--ch-color-texto-principal);
  background: var(--ch-color-superficie-campo);
  border: var(--ch-borde-ancho-campo) solid var(--ch-color-borde-campo);
  border-radius: var(--ch-radio-campo);
  font: inherit;
  transition: border-color var(--ch-movimiento-rapido) ease-out;
}
.control:hover { border-color: var(--ch-color-borde-campo-hover); }
.control[aria-invalid="true"] {
  border-color: var(--ch-color-estado-error);
  box-shadow: inset 0 0 0 var(--ch-borde-ancho-campo) var(--ch-color-estado-error);
}
:focus-visible {
  outline: var(--ch-borde-ancho-foco) solid var(--ch-color-borde-foco);
  outline-offset: var(--ch-borde-ancho-base);
}

/* Lista desplegable con flecha propia (el SVG usa currentColor) */
.selector { position: relative; }
.selector .control {
  appearance: none;
  padding-inline-end: calc(var(--ch-espacio-sm) * 2 + var(--ch-tamano-icono));
}
.selector .flecha {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-end: var(--ch-espacio-sm);
  translate: 0 -50%;
  pointer-events: none;
}

/* Valor en pesos: el símbolo $ va por fuera del dato */
.con-prefijo { position: relative; }
.con-prefijo .prefijo {
  position: absolute;
  inset-block: 0;
  inset-inline-start: var(--ch-espacio-sm);
  display: flex;
  align-items: center;
  color: var(--ch-color-texto-secundario);
  pointer-events: none;
}
.con-prefijo .control { padding-inline-start: calc(var(--ch-espacio-sm) + var(--ch-espacio-md)); }

/* Mensaje de error de un campo: ícono + texto (no depende solo del color) */
.error-campo {
  display: flex;
  gap: var(--ch-espacio-xxs);
  align-items: flex-start;
  margin: 0;
  color: var(--ch-color-estado-error);
  font-size: var(--ch-fuente-tamano-xs);
  font-weight: var(--ch-fuente-peso-medio);
}

/* --- Autorización (Ley 1581) ------------------------------------------------------------------ */
.autorizacion {
  display: grid;
  gap: var(--ch-espacio-xs);
  padding: var(--ch-espacio-md);
  background: var(--ch-color-superficie-sutil);
  border-radius: var(--ch-radio-aviso);
}
.casilla {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--ch-espacio-sm);
  align-items: start;
  font-size: var(--ch-fuente-tamano-sm);
}
.casilla input {
  inline-size: var(--ch-tamano-casilla);
  block-size: var(--ch-tamano-casilla);
  margin: var(--ch-espacio-xxs) 0 0;
  accent-color: var(--ch-color-control-marcado);
  cursor: pointer;
}
.casilla input[aria-invalid="true"] {
  outline: var(--ch-borde-ancho-campo) solid var(--ch-color-estado-error);
  outline-offset: var(--ch-borde-ancho-base);
}
.politica {
  margin: 0;
  padding-inline-start: calc(var(--ch-tamano-casilla) + var(--ch-espacio-sm));
  font-size: var(--ch-fuente-tamano-sm);
}
a {
  color: var(--ch-color-texto-enlace);
  font-weight: var(--ch-fuente-peso-medio);
  text-underline-offset: var(--ch-espacio-xxs);
}

/* --- Botones --------------------------------------------------------------------------------- */
.boton {
  display: inline-flex;
  gap: var(--ch-espacio-xs);
  align-items: center;
  justify-content: center;
  min-block-size: var(--ch-tamano-control);
  padding: var(--ch-espacio-xs) var(--ch-espacio-lg);
  border: var(--ch-borde-ancho-base) solid transparent;
  border-radius: var(--ch-radio-boton);
  font: inherit;
  font-weight: var(--ch-fuente-peso-boton);
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  transition: background-color var(--ch-movimiento-rapido) ease-out;
}
.boton-primario {
  inline-size: 100%;
  background: var(--ch-color-accion-primario);
  color: var(--ch-color-accion-primario-texto);
}
.boton-primario:hover { background: var(--ch-color-accion-primario-hover); }
.boton-secundario {
  background: var(--ch-color-accion-secundario);
  color: var(--ch-color-accion-secundario-texto);
  border-color: var(--ch-color-accion-secundario-texto);
}
.boton-secundario:hover { background: var(--ch-color-accion-secundario-hover); }
.boton[aria-disabled="true"] { cursor: progress; }

/* Indicador de carga */
.giro {
  flex: none;
  inline-size: var(--ch-tamano-icono);
  block-size: var(--ch-tamano-icono);
  border: var(--ch-borde-ancho-foco) solid currentColor;
  border-inline-end-color: transparent;
  border-radius: 50%;
  animation: girar var(--ch-movimiento-giro) linear infinite;
}
@keyframes girar { to { transform: rotate(1turn); } }

/* --- Avisos (en línea) y resultado ------------------------------------------------------------ */
[data-tono="exito"] { --tono-texto: var(--ch-color-estado-exito); --tono-fondo: var(--ch-color-estado-exito-fondo); }
[data-tono="error"] { --tono-texto: var(--ch-color-estado-error); --tono-fondo: var(--ch-color-estado-error-fondo); }
[data-tono="aviso"] { --tono-texto: var(--ch-color-estado-aviso); --tono-fondo: var(--ch-color-estado-aviso-fondo); }
[data-tono="info"] { --tono-texto: var(--ch-color-estado-info); --tono-fondo: var(--ch-color-estado-info-fondo); }

.aviso {
  display: flex;
  gap: var(--ch-espacio-sm);
  align-items: flex-start;
  margin: 0;
  padding: var(--ch-espacio-sm) var(--ch-espacio-md);
  color: var(--tono-texto);
  background: var(--tono-fondo);
  border-inline-start: var(--ch-borde-ancho-acento) solid currentColor;
  border-radius: var(--ch-radio-aviso);
  font-size: var(--ch-fuente-tamano-sm);
  font-weight: var(--ch-fuente-peso-medio);
}
.icono {
  flex: none;
  inline-size: var(--ch-tamano-icono);
  block-size: var(--ch-tamano-icono);
}
.error-campo .icono { inline-size: var(--ch-fuente-tamano-md); block-size: var(--ch-fuente-tamano-md); }

.resultado {
  display: grid;
  gap: var(--ch-espacio-sm);
  justify-items: center;
  padding: var(--ch-espacio-md) 0;
  text-align: center;
}
.titulo-resultado:focus { outline: none; }
.resultado .simbolo {
  display: grid;
  place-items: center;
  inline-size: var(--ch-tamano-icono-resultado);
  block-size: var(--ch-tamano-icono-resultado);
  padding: var(--ch-espacio-sm);
  color: var(--tono-texto);
  background: var(--tono-fondo);
  border-radius: 50%;
}
.resultado .simbolo svg { inline-size: 100%; block-size: 100%; }
.titulo-resultado {
  margin: 0;
  font-family: var(--ch-fuente-familia-titulo);
  font-size: var(--ch-fuente-tamano-lg);
  font-weight: var(--ch-fuente-peso-titulo);
  line-height: var(--ch-fuente-interlineado-titulo);
}
.texto-resultado { margin: 0; color: var(--ch-color-texto-secundario); }
.referencia {
  margin: 0;
  padding: var(--ch-espacio-xs) var(--ch-espacio-sm);
  background: var(--ch-color-superficie-sutil);
  border-radius: var(--ch-radio-aviso);
  font-size: var(--ch-fuente-tamano-sm);
  overflow-wrap: anywhere;
}
.acciones {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ch-espacio-sm);
  justify-content: center;
}

/* --- Utilidades ------------------------------------------------------------------------------ */
/* excepción-inicio: patrón estándar «solo para lectores de pantalla» (oculto a la vista, no al oído) */
.solo-lectores {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
/* excepción-fin */

@media (prefers-reduced-motion: reduce) {
  * { transition: none !important; }
  .giro { animation-duration: calc(var(--ch-movimiento-giro) * 3); }
}
`;
