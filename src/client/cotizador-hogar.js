/**
 * <cotizador-hogar> — formulario de cotización «Seguro de hogar» como Web Component nativo.
 *
 * Uso:
 *   <link rel="stylesheet" href="themes/jelpit.css">              ← tema de la marca (tokens → CSS)
 *   <script type="module" src="src/client/cotizador-hogar.js"></script>
 *   <cotizador-hogar marca="jelpit" endpoint="/api/cotizaciones"></cotizador-hogar>
 *
 * Atributos:
 *   marca          id de la marca (src/shared/marcas.js). Elige el tema y viaja como campo oculto.
 *   endpoint       URL del servidor propio (por defecto /api/cotizaciones).
 *   temas          opcional: carpeta de los temas (p. ej. "themes/"); el componente carga <marca>.css.
 *   tiempo-espera  opcional: milisegundos máximos por petición (por defecto 60000).
 *
 * Eventos (sin datos personales):
 *   cotizador-hogar:estado      { estado, idCotizacion } en cada cambio de estado.
 *   cotizador-hogar:redireccion { idCotizacion, urlPago } antes de ir al pago; cancelable.
 *
 * Funciona igual en una página HTML, WordPress, React o Astro: solo es un elemento del navegador.
 */
import { ESTILOS } from './estilos.js';
import { plantilla, contenidoResultado, icono, AYUDAS_DOCUMENTO, RESULTADOS } from './plantilla.js';
import { filtrarCampoDocumento, formatearCampoPesos } from './formato.js';
import {
  CAMPO_TRAMPA,
  ESTADOS,
  TIEMPO_ESPERA_POR_DEFECTO_MS,
  interpretarRespuesta,
  nuevaClaveIdempotencia,
  postJson,
  urlReintentoPago,
} from './servidor.js';
import { IDS_MARCA, obtenerMarca, textoAutorizacion } from '../shared/marcas.js';
import { CIUDADES } from '../shared/ciudades.js';
import {
  TIPOS_DOCUMENTO,
  VALOR_INMUEBLE_MAX,
  VALOR_INMUEBLE_MIN,
  documentoAdmiteLetras,
  validarCampo,
  validarCotizacion,
} from '../shared/validation.js';

/** Campos que la persona ve, en orden de pantalla (el foco va al primero con error). */
const CAMPOS_VISIBLES = Object.freeze([
  'nombres',
  'apellidos',
  'tipoDocumento',
  'numeroDocumento',
  'correo',
  'celular',
  'ciudad',
  'valorInmueble',
  'autorizacionDatos',
]);

const ESPERA_AVISO_MS = 3_000;
const RETRASO_REDIRECCION_MS = 1_500;
const EVENTO_ESTADO = 'cotizador-hogar:estado';
const EVENTO_REDIRECCION = 'cotizador-hogar:redireccion';

const TEXTOS = Object.freeze({
  boton: 'Cotizar y continuar al pago',
  enviando: 'Enviando tu cotización…',
  reintentar: 'Reintentar pago',
  generando: 'Generando tu enlace de pago…',
  conexion: 'No pudimos conectarnos con el servidor. Revisa tu conexión e inténtalo de nuevo: tus datos siguen aquí.',
  limite: 'Hiciste varios intentos seguidos. Espera un momento y vuelve a intentarlo.',
  solicitud: 'No pudimos preparar tu solicitud. Recarga la página e inténtalo de nuevo.',
});

/** Hoja de estilos compartida por todas las instancias (Constructable Stylesheets). */
let hojaCompartida = null;
function hojaDeEstilos() {
  if (hojaCompartida === null && 'replaceSync' in CSSStyleSheet.prototype) {
    hojaCompartida = new CSSStyleSheet();
    hojaCompartida.replaceSync(ESTILOS);
  }
  return hojaCompartida;
}

/** Lee utm_source, utm_medium y utm_campaign de la URL de la página. */
function utmDeLaUrl() {
  const p = new URLSearchParams(window.location.search);
  return {
    utmSource: p.get('utm_source') ?? '',
    utmMedium: p.get('utm_medium') ?? '',
    utmCampaign: p.get('utm_campaign') ?? '',
  };
}

export class CotizadorHogar extends HTMLElement {
  static observedAttributes = ['marca', 'temas'];

  #raiz;
  #renderizado = false;
  #estado = ESTADOS.VACIO;
  /** true mientras hay una petición en curso: ignora clics repetidos. */
  #ocupado = false;
  /** Clave de idempotencia del envío actual y "firma" de los datos a los que pertenece. */
  #clave = null;
  #firma = null;
  #idCotizacion = null;
  #tocados = new Set();
  #temporizadores = new Set();

  constructor() {
    super();
    this.#raiz = this.attachShadow({ mode: 'open' });
    const hoja = hojaDeEstilos();
    if (hoja) this.#raiz.adoptedStyleSheets = [hoja];
  }

  /** Marca actual (atributo `marca`; si falta, la primera de src/shared/marcas.js). */
  get marca() {
    return (this.getAttribute('marca') || IDS_MARCA[0]).trim().toLowerCase();
  }

  get endpoint() {
    return this.getAttribute('endpoint') || '/api/cotizaciones';
  }

  get tiempoEspera() {
    const ms = Number(this.getAttribute('tiempo-espera'));
    return Number.isFinite(ms) && ms > 0 ? ms : TIEMPO_ESPERA_POR_DEFECTO_MS;
  }

  /** Estado de pantalla actual (ver ESTADOS en servidor.js). */
  get estado() {
    return this.#estado;
  }

  connectedCallback() {
    if (!this.#renderizado) this.#renderizar();
  }

  disconnectedCallback() {
    this.#cancelarTemporizadores();
  }

  attributeChangedCallback(nombre, antes, ahora) {
    if (!this.#renderizado || antes === ahora) return;
    if (nombre === 'marca') this.#renderizar();
    if (nombre === 'temas') this.#asegurarTema();
  }

  /** Vuelve a dibujar el formulario vacío (útil en páginas de demostración). */
  reiniciar() {
    this.#renderizar();
  }

  // --- Dibujo ---------------------------------------------------------------------------------

  #renderizar() {
    this.#renderizado = true;
    this.#cancelarTemporizadores();
    this.#ocupado = false;
    this.#clave = this.#firma = this.#idCotizacion = null;
    this.#tocados.clear();

    const estilosEnLinea = hojaDeEstilos() ? '' : `<style>${ESTILOS}</style>`;
    const marca = obtenerMarca(this.marca);
    if (!marca) {
      this.#raiz.innerHTML = `${estilosEnLinea}<p class="aviso" data-tono="error" role="alert"></p>`;
      this.#raiz.querySelector('p').textContent =
        `Falta configurar la marca «${this.marca}». Revisa el atributo marca y src/shared/marcas.js.`;
      console.error(`<cotizador-hogar>: marca desconocida. Marcas válidas: ${IDS_MARCA.join(', ')}`);
      return;
    }

    this.#raiz.innerHTML =
      estilosEnLinea +
      plantilla({
        marca,
        textoLegal: textoAutorizacion(marca.id),
        tiposDocumento: TIPOS_DOCUMENTO,
        ciudades: CIUDADES,
        valorMinimo: VALOR_INMUEBLE_MIN,
        valorMaximo: VALOR_INMUEBLE_MAX,
        utm: utmDeLaUrl(),
      });

    const formulario = this.#nodo('formulario');
    formulario.addEventListener('submit', (e) => {
      e.preventDefault();
      this.#enviar();
    });
    formulario.addEventListener('input', (e) => this.#alEscribir(e.target));
    formulario.addEventListener('change', (e) => this.#alCambiar(e.target));
    formulario.addEventListener('focusout', (e) => this.#alSalir(e.target));
    this.#nodo('resultado').addEventListener('click', (e) => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('#reintentar')) this.#reintentarPago();
      else if (e.target.closest('#volver-a-cotizar')) this.#volverAlFormulario();
    });

    this.#asegurarTema();
    this.#cambiarEstado(ESTADOS.VACIO);
  }

  /** Si hay atributo `temas`, agrega a la página el CSS de la marca (una sola vez). */
  #asegurarTema() {
    const carpeta = this.getAttribute('temas');
    if (!carpeta || !obtenerMarca(this.marca)) return;
    const href = new URL(`${this.marca}.css`, new URL(carpeta, document.baseURI)).href;
    const yaEsta = [...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => l.href === href);
    if (yaEsta) return;
    const enlace = document.createElement('link');
    enlace.rel = 'stylesheet';
    enlace.href = href;
    document.head.append(enlace);
  }

  #nodo(id) {
    return this.#raiz.getElementById(id);
  }

  #control(campo) {
    return this.#nodo(`campo-${campo}`);
  }

  // --- Validación en vivo (las mismas reglas que el servidor: src/shared/validation.js) -------------

  #alEscribir(objetivo) {
    const campo = objetivo?.name;
    if (!CAMPOS_VISIBLES.includes(campo)) return;
    if (campo === 'valorInmueble') formatearCampoPesos(objetivo);
    // Solo deja escribir lo que admite el tipo: dígitos, o letras y números si es pasaporte.
    if (campo === 'numeroDocumento') filtrarCampoDocumento(objetivo, this.#documentoAdmiteLetras());
    this.#tocados.add(campo);
    // Si el campo ya mostraba un error, se vuelve a revisar mientras se corrige.
    if (objetivo.getAttribute('aria-invalid') === 'true') this.#validarUno(campo);
  }

  #alCambiar(objetivo) {
    const campo = objetivo?.name;
    if (!CAMPOS_VISIBLES.includes(campo) || objetivo.type === 'text' || objetivo.type === 'email') return;
    this.#tocados.add(campo);
    this.#validarUno(campo);
    if (campo === 'tipoDocumento') this.#ajustarNumeroDocumento();
  }

  /** ¿El tipo de documento elegido admite letras en el número? Solo el pasaporte. */
  #documentoAdmiteLetras() {
    return documentoAdmiteLetras(this.#nodo('formulario').elements.tipoDocumento.value);
  }

  /**
   * Al cambiar el tipo de documento: teclado, mayúsculas y ayuda del número según el tipo. Si ya había un número
   * escrito, se vuelve a revisar con la regla nueva; no se borra ni se cambia solo (p. ej., letras de un
   * pasaporte al pasar a cédula): se muestra el error para que la persona lo corrija.
   */
  #ajustarNumeroDocumento() {
    const conLetras = this.#documentoAdmiteLetras();
    const control = this.#control('numeroDocumento');
    control.setAttribute('inputmode', conLetras ? 'text' : 'numeric');
    control.setAttribute('autocapitalize', conLetras ? 'characters' : 'off');
    this.#nodo('ayuda-numeroDocumento').textContent = conLetras ? AYUDAS_DOCUMENTO.conLetras : AYUDAS_DOCUMENTO.numerico;
    if (control.value.trim() !== '') {
      this.#tocados.add('numeroDocumento');
      this.#validarUno('numeroDocumento');
    }
  }

  #alSalir(objetivo) {
    const campo = objetivo?.name;
    if (CAMPOS_VISIBLES.includes(campo) && this.#tocados.has(campo)) this.#validarUno(campo);
  }

  /** Datos tal como están en pantalla (la normalización la hace validation.js). */
  #leerDatos() {
    const f = this.#nodo('formulario').elements;
    return {
      nombres: f.nombres.value,
      apellidos: f.apellidos.value,
      tipoDocumento: f.tipoDocumento.value,
      numeroDocumento: f.numeroDocumento.value,
      correo: f.correo.value,
      celular: f.celular.value,
      ciudad: f.ciudad.value,
      valorInmueble: f.valorInmueble.value,
      autorizacionDatos: f.autorizacionDatos.checked,
      marca: f.marca.value,
      utmSource: f.utmSource.value,
      utmMedium: f.utmMedium.value,
      utmCampaign: f.utmCampaign.value,
    };
  }

  #validarUno(campo) {
    // Los demás datos van como contexto: la regla del número de documento depende del tipo.
    const datos = this.#leerDatos();
    const resultado = validarCampo(campo, datos[campo], datos);
    if (resultado.valido) this.#limpiarError(campo);
    else this.#mostrarError(campo, resultado.error.mensaje);
    return resultado.valido;
  }

  #mostrarError(campo, mensaje) {
    const control = this.#control(campo);
    const nodo = this.#nodo(`error-${campo}`);
    nodo.innerHTML = `${icono('alerta')}<span></span>`;
    nodo.querySelector('span').textContent = mensaje;
    nodo.hidden = false;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', [control.dataset.describedbyBase, nodo.id].filter(Boolean).join(' '));
  }

  #limpiarError(campo) {
    const control = this.#control(campo);
    const nodo = this.#nodo(`error-${campo}`);
    nodo.hidden = true;
    nodo.textContent = '';
    control.removeAttribute('aria-invalid');
    if (control.dataset.describedbyBase) control.setAttribute('aria-describedby', control.dataset.describedbyBase);
    else control.removeAttribute('aria-describedby');
  }

  /**
   * Muestra los errores por campo, anuncia cuántos hay y lleva el foco al primero.
   * @param {Record<string, string | { mensaje: string }>} errores
   */
  #mostrarErrores(errores) {
    const visibles = CAMPOS_VISIBLES.filter((c) => Object.hasOwn(errores, c));
    for (const campo of CAMPOS_VISIBLES) {
      if (visibles.includes(campo)) {
        const e = errores[campo];
        this.#mostrarError(campo, typeof e === 'string' ? e : e.mensaje);
      } else {
        this.#limpiarError(campo);
      }
    }
    this.#cambiarEstado(ESTADOS.ERROR);
    if (visibles.length === 0) {
      this.#mostrarAviso(TEXTOS.solicitud);
      return;
    }
    const n = visibles.length;
    this.#anunciar(n === 1 ? 'Revisa el campo con error para continuar.' : `Revisa los ${n} campos con error para continuar.`);
    this.#control(visibles[0]).focus();
  }

  // --- Envío ----------------------------------------------------------------------------------

  async #enviar() {
    if (this.#ocupado) return; // doble clic: el primer envío sigue en curso
    this.#ocultarAviso();
    for (const campo of CAMPOS_VISIBLES) this.#tocados.add(campo);

    const { valido, errores, datos } = validarCotizacion(this.#leerDatos());
    if (!valido) {
      this.#mostrarErrores(errores);
      return;
    }

    // Una clave de idempotencia por envío: si los datos no cambiaron (reintento tras un corte), se
    // reutiliza la misma y el servidor devuelve el mismo resultado sin duplicar nada.
    const firma = JSON.stringify(datos);
    if (firma !== this.#firma) {
      this.#firma = firma;
      this.#clave = nuevaClaveIdempotencia();
    }

    // El campo trampa viaja aparte de los datos validados: una persona lo deja vacío; si un bot lo llena,
    // el servidor descarta el envío.
    const cuerpo = { ...datos, [CAMPO_TRAMPA]: this.#nodo('formulario').elements[CAMPO_TRAMPA]?.value ?? '' };
    const boton = this.#nodo('enviar');
    this.#iniciarCarga(boton, TEXTOS.enviando);
    const respuesta = await postJson(this.endpoint, cuerpo, { clave: this.#clave, tiempoEspera: this.tiempoEspera });
    this.#terminarCarga(boton, TEXTOS.boton);
    this.#aplicar(interpretarRespuesta(respuesta));
  }

  async #reintentarPago() {
    if (this.#ocupado || !this.#idCotizacion) return;
    this.#ocultarAviso();
    const boton = this.#nodo('reintentar');
    this.#iniciarCarga(boton, TEXTOS.generando);
    const respuesta = await postJson(
      urlReintentoPago(this.endpoint, this.#idCotizacion),
      {},
      { clave: nuevaClaveIdempotencia(), tiempoEspera: this.tiempoEspera },
    );
    this.#terminarCarga(boton, TEXTOS.reintentar);
    this.#aplicar(interpretarRespuesta(respuesta));
  }

  /**
   * Estado de carga. El botón se deshabilita con aria-disabled (no con `disabled`) para que el foco no
   * se pierda y el lector de pantalla siga en él; los clics repetidos se ignoran con #ocupado.
   * Los campos quedan `inert` (no editables) hasta que llega la respuesta.
   */
  #iniciarCarga(boton, texto) {
    this.#ocupado = true;
    boton.setAttribute('aria-disabled', 'true');
    boton.querySelector('.giro').hidden = false;
    boton.querySelector('.texto-boton').textContent = texto;
    this.#nodo('campos').inert = true;
    this.#nodo('formulario').setAttribute('aria-busy', 'true');
    this.#cambiarEstado(ESTADOS.CARGANDO);
    this.#anunciar(texto);
    this.#programar('espera', () => {
      this.#nodo('espera').hidden = false;
      this.#anunciar(this.#nodo('espera').textContent);
    }, ESPERA_AVISO_MS);
  }

  #terminarCarga(boton, texto) {
    this.#ocupado = false;
    this.#cancelarTemporizadores('espera');
    this.#nodo('espera').hidden = true;
    if (boton.isConnected) {
      boton.removeAttribute('aria-disabled');
      boton.querySelector('.giro').hidden = true;
      boton.querySelector('.texto-boton').textContent = texto;
    }
    this.#nodo('campos').inert = false;
    this.#nodo('formulario').removeAttribute('aria-busy');
  }

  /** Lleva la pantalla al estado que indica la respuesta del servidor. */
  #aplicar(resultado) {
    switch (resultado.estado) {
      case ESTADOS.ERROR:
        if (this.#nodo('formulario').hidden) {
          this.#mostrarAviso(TEXTOS.solicitud);
          this.#cambiarEstado(ESTADOS.ERROR);
        } else {
          this.#mostrarErrores(resultado.errores ?? {});
        }
        return;
      case ESTADOS.ERROR_CONEXION:
        this.#mostrarAviso(TEXTOS[resultado.motivo] ?? TEXTOS.conexion);
        this.#cambiarEstado(ESTADOS.ERROR_CONEXION);
        return;
      default:
        if (resultado.idCotizacion) this.#idCotizacion = resultado.idCotizacion;
        this.#mostrarResultado(resultado);
    }
  }

  #mostrarResultado({ estado, urlPago }) {
    if (!Object.hasOwn(RESULTADOS, estado)) return;
    const panel = this.#nodo('resultado');
    this.#nodo('formulario').hidden = true;
    panel.dataset.tono = RESULTADOS[estado].tono;
    panel.innerHTML = contenidoResultado(estado, { idCotizacion: this.#idCotizacion, urlPago });
    panel.hidden = false;
    this.#cambiarEstado(estado);
    this.#nodo('titulo-resultado').focus();

    if (estado === ESTADOS.EXITO && urlPago) {
      const seguir = this.dispatchEvent(
        new CustomEvent(EVENTO_REDIRECCION, {
          detail: { idCotizacion: this.#idCotizacion, urlPago },
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
      if (seguir) this.#programar('redireccion', () => window.location.assign(urlPago), RETRASO_REDIRECCION_MS);
    }
  }

  /**
   * «Volver a cotizar» (cotización vencida): muestra otra vez el formulario con los datos que la persona
   * ya había escrito. La clave de idempotencia se descarta: con la anterior, el servidor devolvería la
   * misma cotización (ya vencida); con una nueva crea otra cotización, y la Data Extension actualiza la
   * misma fila (misma llave primaria), sin duplicar el lead.
   */
  #volverAlFormulario() {
    this.#cancelarTemporizadores();
    this.#clave = this.#firma = this.#idCotizacion = null;
    const panel = this.#nodo('resultado');
    panel.hidden = true;
    panel.replaceChildren();
    this.#ocultarAviso();
    this.#nodo('formulario').hidden = false;
    this.#cambiarEstado(ESTADOS.VACIO);
    this.#nodo('enviar').focus();
    this.#anunciar('Revisa tus datos y vuelve a cotizar.');
  }

  // --- Avisos, anuncios y estado ------------------------------------------------------------------

  #mostrarAviso(texto) {
    const aviso = this.#nodo('aviso');
    aviso.innerHTML = `${icono('error')}<span></span>`;
    aviso.querySelector('span').textContent = texto;
    aviso.hidden = false;
    this.#anunciar(texto);
  }

  #ocultarAviso() {
    this.#nodo('aviso').hidden = true;
  }

  /** Mensaje para lectores de pantalla (región aria-live). Se vacía antes para que se repita. */
  #anunciar(texto) {
    const region = this.#nodo('anuncio');
    region.textContent = '';
    this.#programar('anuncio', () => (region.textContent = texto), 50);
  }

  #cambiarEstado(estado) {
    this.#estado = estado;
    this.dataset.estado = estado;
    this.dispatchEvent(
      new CustomEvent(EVENTO_ESTADO, {
        detail: { estado, idCotizacion: this.#idCotizacion },
        bubbles: true,
        composed: true,
      }),
    );
  }

  // --- Temporizadores con nombre (se cancelan al re-dibujar o al quitar el componente) -------------

  #programar(nombre, accion, ms) {
    this.#cancelarTemporizadores(nombre);
    const t = { nombre, id: setTimeout(() => (this.#temporizadores.delete(t), accion()), ms) };
    this.#temporizadores.add(t);
  }

  #cancelarTemporizadores(nombre) {
    for (const t of this.#temporizadores) {
      if (nombre === undefined || t.nombre === nombre) {
        clearTimeout(t.id);
        this.#temporizadores.delete(t);
      }
    }
  }
}

if (!customElements.get('cotizador-hogar')) customElements.define('cotizador-hogar', CotizadorHogar);
