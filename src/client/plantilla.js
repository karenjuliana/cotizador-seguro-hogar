/**
 * HTML del <cotizador-hogar>. Todo texto dinámico pasa por `escapar()` (nada de HTML sin escapar).
 * Los íconos son SVG con `currentColor`: toman el color del tema, sin colores propios.
 */
import { formatearPesos } from './formato.js';
import { CAMPO_TRAMPA } from './servidor.js';

/** @param {unknown} texto */
export function escapar(texto) {
  return String(texto)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const svg = (contenido, clase = 'icono') =>
  `<svg class="${clase}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${contenido}</svg>`;

export const ICONOS = Object.freeze({
  exito: '<circle cx="12" cy="12" r="10"/><path d="m8 12.5 2.5 2.5L16 9.5"/>',
  error: '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>',
  alerta: '<path d="M12 3 2 20h20L12 3Z"/><path d="M12 10v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  reloj: '<circle cx="12" cy="12" r="10"/><path d="M12 7v5l3 2"/>',
  flecha: '<path d="m6 9 6 6 6-6"/>',
});

export const icono = (nombre, clase) => svg(ICONOS[nombre], clase);

const ETIQUETAS_DOCUMENTO = Object.freeze({
  CC: 'Cédula de ciudadanía',
  CE: 'Cédula de extranjería',
  PA: 'Pasaporte',
});

/** Ayuda bajo «Número de documento»: cambia con el tipo (el pasaporte admite letras). */
export const AYUDAS_DOCUMENTO = Object.freeze({
  numerico: 'Entre 6 y 12 dígitos.',
  conLetras: 'Entre 6 y 12 letras o números.',
});

/**
 * Un campo con su etiqueta, ayuda opcional y espacio para el error.
 * `aria-describedby` apunta a la ayuda; el componente le suma el error cuando lo hay.
 */
function campo(nombre, etiqueta, control, ayuda) {
  const idAyuda = ayuda ? `ayuda-${nombre}` : '';
  return `
        <div class="campo">
          <label class="etiqueta" for="campo-${nombre}">${escapar(etiqueta)}</label>
          ${control(`id="campo-${nombre}" name="${nombre}" class="control" required data-describedby-base="${idAyuda}"${idAyuda ? ` aria-describedby="${idAyuda}"` : ''}`)}
          ${ayuda ? `<p class="ayuda" id="${idAyuda}">${escapar(ayuda)}</p>` : ''}
          <p class="error-campo" id="error-${nombre}" hidden></p>
        </div>`;
}

const texto = (atributos) => (base) => `<input type="text" ${base} ${atributos}>`;

const lista = (opciones, textoVacio, atributos = '') => (base) => `
          <div class="selector">
            <select ${base} ${atributos}>
              <option value="">${escapar(textoVacio)}</option>
              ${opciones.map(([valor, rotulo]) => `<option value="${escapar(valor)}">${escapar(rotulo)}</option>`).join('')}
            </select>
            ${icono('flecha', 'icono flecha')}
          </div>`;

/**
 * @param {object} p
 * @param {{ id: string, nombre: string, politicaDatos: { url: string } }} p.marca
 * @param {string} p.textoLegal texto de la autorización (src/shared/marcas.js)
 * @param {readonly string[]} p.tiposDocumento
 * @param {readonly { nombre: string }[]} p.ciudades
 * @param {number} p.valorMinimo
 * @param {number} p.valorMaximo
 * @param {{ utmSource: string, utmMedium: string, utmCampaign: string }} p.utm
 */
export function plantilla({ marca, textoLegal, tiposDocumento, ciudades, valorMinimo, valorMaximo, utm }) {
  const politica = /^https?:\/\//i.test(marca.politicaDatos?.url ?? '') ? marca.politicaDatos.url : '#';
  return `
<section class="tarjeta" part="tarjeta" aria-labelledby="titulo">
  <header class="encabezado" part="encabezado">
    <p class="marca">${escapar(marca.nombre)}</p>
    <h2 class="titulo" id="titulo">Cotiza tu seguro de hogar</h2>
    <p class="intro">Déjanos tus datos y continúa al pago en un solo paso.</p>
  </header>
  <div class="cuerpo">
    <form id="formulario" novalidate>
      <fieldset id="campos">
        <legend class="solo-lectores">Datos para tu cotización</legend>
        <p class="nota">Todos los campos son obligatorios.</p>
        <div class="rejilla">
          ${campo('nombres', 'Nombres', texto('autocomplete="given-name" maxlength="100"'))}
          ${campo('apellidos', 'Apellidos', texto('autocomplete="family-name" maxlength="100"'))}
          ${campo(
            'tipoDocumento',
            'Tipo de documento',
            lista(tiposDocumento.map((t) => [t, ETIQUETAS_DOCUMENTO[t] ?? t]), 'Elige una opción'),
          )}
          ${campo(
            'numeroDocumento',
            'Número de documento',
            // Arranca en modo numérico; con pasaporte, el componente cambia inputmode, autocapitalize y la ayuda.
            texto('inputmode="numeric" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="16"'),
            AYUDAS_DOCUMENTO.numerico,
          )}
          ${campo(
            'correo',
            'Correo electrónico',
            (base) => `<input type="email" ${base} autocomplete="email" inputmode="email" spellcheck="false" autocapitalize="none" maxlength="254">`,
          )}
          ${campo(
            'celular',
            'Celular',
            (base) => `<input type="tel" ${base} autocomplete="tel-national" inputmode="tel" maxlength="16">`,
            '10 dígitos; empieza por 3.',
          )}
          ${campo('ciudad', 'Ciudad', lista(ciudades.map((c) => [c.nombre, c.nombre]), 'Elige tu ciudad', 'autocomplete="address-level2"'))}
          ${campo(
            'valorInmueble',
            'Valor aproximado del inmueble',
            (base) => `
          <div class="con-prefijo">
            <span class="prefijo" aria-hidden="true">$</span>
            <input type="text" ${base} inputmode="numeric" autocomplete="off" maxlength="13">
          </div>`,
            `En pesos, entre ${formatearPesos(valorMinimo)} y ${formatearPesos(valorMaximo)}.`,
          )}
        </div>

        <div class="autorizacion">
          <div class="casilla">
            <input type="checkbox" id="campo-autorizacionDatos" name="autorizacionDatos" required data-describedby-base="">
            <label for="campo-autorizacionDatos">${escapar(textoLegal)}</label>
          </div>
          <p class="politica">
            <a href="${escapar(politica)}" target="_blank" rel="noopener noreferrer">Consulta la política de tratamiento de datos de ${escapar(marca.nombre)}<span class="solo-lectores"> (se abre en una pestaña nueva)</span></a>
          </p>
          <p class="error-campo" id="error-autorizacionDatos" hidden></p>
        </div>

        <input type="hidden" name="marca" value="${escapar(marca.id)}">
        <input type="hidden" name="utmSource" value="${escapar(utm.utmSource)}">
        <input type="hidden" name="utmMedium" value="${escapar(utm.utmMedium)}">
        <input type="hidden" name="utmCampaign" value="${escapar(utm.utmCampaign)}">

        <!-- Campo trampa contra bots: invisible, fuera del orden del teclado y oculto al lector de pantalla.
             Una persona lo deja vacío; un bot que llena todo, no (el servidor descarta ese envío). -->
        <div class="solo-lectores" aria-hidden="true">
          <label for="campo-${CAMPO_TRAMPA}">No escribas nada en este campo</label>
          <input type="text" id="campo-${CAMPO_TRAMPA}" name="${CAMPO_TRAMPA}" value="" tabindex="-1" autocomplete="off">
        </div>
      </fieldset>

      <button type="submit" class="boton boton-primario" id="enviar" part="boton">
        <span class="giro" aria-hidden="true" hidden></span>
        <span class="texto-boton">Cotizar y continuar al pago</span>
      </button>
    </form>

    <div class="resultado" id="resultado" hidden></div>
    <p class="aviso" id="espera" data-tono="info" hidden>${icono('info')}<span>Estamos generando tu enlace de pago; puede tardar unos segundos. No cierres esta ventana.</span></p>
    <p class="aviso" id="aviso" data-tono="error" hidden></p>
    <p class="solo-lectores" id="anuncio" role="status" aria-live="polite"></p>
  </div>
</section>`;
}

/** Contenido de cada estado final: tono de color, ícono, título, texto y acción. */
export const RESULTADOS = Object.freeze({
  exito: {
    tono: 'exito',
    icono: 'exito',
    titulo: '¡Tu cotización está lista!',
    texto: 'Te estamos llevando a la pasarela de pago para que completes tu compra.',
    accion: 'ir-al-pago',
  },
  'pago-rechazado': {
    tono: 'error',
    icono: 'error',
    titulo: 'Tu cotización está guardada, pero el pago fue rechazado',
    texto: 'Puedes intentar el pago de nuevo sin volver a llenar tus datos.',
    accion: 'reintentar-pago',
  },
  'pasarela-no-responde': {
    tono: 'aviso',
    icono: 'alerta',
    titulo: 'Tu cotización está guardada, pero la pasarela de pago no responde',
    texto: 'Tus datos ya quedaron registrados. Intenta el pago de nuevo en unos segundos.',
    accion: 'reintentar-pago',
  },
  'registro-demorado': {
    tono: 'info',
    icono: 'reloj',
    titulo: 'Recibimos tus datos',
    texto: 'El registro de tu cotización está demorado, pero no tienes que volver a llenarlos: se completará automáticamente.',
    accion: null,
  },
  'en-revision': {
    tono: 'error',
    icono: 'alerta',
    titulo: 'No pudimos registrar tu cotización',
    texto: 'Ya avisamos al equipo. Intenta más tarde o contáctanos.',
    accion: null,
  },
  'cotizacion-vencida': {
    tono: 'aviso',
    icono: 'reloj',
    titulo: 'Esta cotización ya venció',
    texto:
      'Por tu seguridad, guardamos tus datos para el pago solo durante 24 horas. Vuelve a cotizar para generar ' +
      'un nuevo enlace de pago: tus datos siguen en el formulario.',
    accion: 'volver-a-cotizar',
  },
});

/**
 * @param {keyof typeof RESULTADOS} estado
 * @param {{ idCotizacion?: string | null, urlPago?: string }} datos
 */
export function contenidoResultado(estado, { idCotizacion, urlPago }) {
  const r = RESULTADOS[estado];
  const acciones = {
    'ir-al-pago': urlPago
      ? `<a class="boton boton-secundario" href="${escapar(urlPago)}">Ir al pago ahora</a>`
      : '',
    'reintentar-pago': idCotizacion
      ? `<button type="button" class="boton boton-primario" id="reintentar" part="boton">
           <span class="giro" aria-hidden="true" hidden></span><span class="texto-boton">Reintentar pago</span>
         </button>`
      : '',
    'volver-a-cotizar': `<button type="button" class="boton boton-primario" id="volver-a-cotizar" part="boton">Volver a cotizar</button>`,
  };
  return `
      <div class="simbolo">${icono(r.icono, '')}</div>
      <h3 class="titulo-resultado" id="titulo-resultado" tabindex="-1">${escapar(r.titulo)}</h3>
      <p class="texto-resultado">${escapar(r.texto)}</p>
      ${idCotizacion ? `<p class="referencia">Número de cotización: <strong>${escapar(idCotizacion)}</strong></p>` : ''}
      ${r.accion && acciones[r.accion] ? `<div class="acciones">${acciones[r.accion]}</div>` : ''}`;
}
