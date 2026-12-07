/**
 * Contrato de datos del cotizador «Seguro de hogar»: reglas de validación y normalización.
 *
 * Un solo archivo para el formulario (navegador) y el servidor (Node), sin dependencias, para que ambos
 * validen exactamente igual. Las reglas son las de `campos_formulario.md` del paquete de la prueba; las
 * longitudes máximas salen del diseño de la Data Extension (`docs/data-extension.md`).
 *
 * Seguridad:
 * - Esquema estricto: cualquier campo que no esté en `CAMPOS` invalida la solicitud completa.
 * - Listas blancas: cada campo solo acepta los caracteres que necesita; así se rechazan `<script>`,
 *   `' OR 1=1 --`, AMPscript (`%%=…=%%`), saltos de línea y caracteres de control.
 * - Los mensajes de error nunca incluyen el valor recibido (ni datos personales ni código inyectado).
 * - Nunca se lee nada heredado del prototipo: solo propiedades propias (`Object.hasOwn`).
 */

import { IDS_MARCA } from './marcas.js';
import { buscarCiudad } from './ciudades.js';

export const TIPOS_DOCUMENTO = Object.freeze(['CC', 'CE', 'PA']);
/**
 * Tipos cuyo número admite letras. El paquete pide «6 a 12 dígitos» para todos, pero los pasaportes reales
 * combinan letras y números (el estándar de la OACI para pasaportes de lectura mecánica, Doc 9303, usa A–Z y
 * 0–9). Decisión: el pasaporte acepta letras y números; la cédula y la cédula de extranjería, solo dígitos.
 */
export const TIPOS_DOCUMENTO_CON_LETRAS = Object.freeze(['PA']);
export const VALOR_INMUEBLE_MIN = 50_000_000;
export const VALOR_INMUEBLE_MAX = 3_000_000_000;

/** Códigos de error estables (para pruebas y para que el componente decida cómo mostrarlos). */
export const CODIGOS_ERROR = Object.freeze({
  /** Falta el dato o está vacío (en la autorización: la casilla no está marcada). */
  REQUERIDO: 'REQUERIDO',
  /** El tipo de dato JSON no es el esperado (p. ej. un objeto donde va un texto). */
  TIPO: 'TIPO',
  /** El valor tiene caracteres o forma no permitidos. */
  FORMATO: 'FORMATO',
  /** El texto supera la longitud del campo en la Data Extension. */
  LONGITUD: 'LONGITUD',
  /** El número está fuera del rango permitido. */
  RANGO: 'RANGO',
  /** El valor no está en la lista permitida (tipo de documento, ciudad, marca). */
  NO_PERMITIDO: 'NO_PERMITIDO',
  /** La solicitud trae campos que el contrato no conoce. */
  CAMPOS_DESCONOCIDOS: 'CAMPOS_DESCONOCIDOS',
});

/** Clave de `errores` para problemas de la solicitud completa (no de un campo). */
export const ERROR_SOLICITUD = '_solicitud';

/**
 * Campos del contrato. `oculto` = no se muestra en pantalla (lo llena el componente).
 * `max` = longitud máxima del texto ya normalizado (igual a la longitud del campo en la Data Extension).
 */
export const CAMPOS = Object.freeze({
  nombres: Object.freeze({ etiqueta: 'Nombres', obligatorio: true, oculto: false, max: 100 }),
  apellidos: Object.freeze({ etiqueta: 'Apellidos', obligatorio: true, oculto: false, max: 100 }),
  tipoDocumento: Object.freeze({ etiqueta: 'Tipo de documento', obligatorio: true, oculto: false, max: 2 }),
  numeroDocumento: Object.freeze({ etiqueta: 'Número de documento', obligatorio: true, oculto: false, max: 12 }),
  correo: Object.freeze({ etiqueta: 'Correo electrónico', obligatorio: true, oculto: false, max: 254 }),
  celular: Object.freeze({ etiqueta: 'Celular', obligatorio: true, oculto: false, max: 10 }),
  ciudad: Object.freeze({ etiqueta: 'Ciudad', obligatorio: true, oculto: false, max: 60 }),
  valorInmueble: Object.freeze({ etiqueta: 'Valor aproximado del inmueble', obligatorio: true, oculto: false }),
  autorizacionDatos: Object.freeze({
    etiqueta: 'Autorización de tratamiento de datos',
    obligatorio: true,
    oculto: false,
  }),
  marca: Object.freeze({ etiqueta: 'Marca', obligatorio: true, oculto: true, max: 30 }),
  utmSource: Object.freeze({ etiqueta: 'utm_source', obligatorio: false, oculto: true, max: 100 }),
  utmMedium: Object.freeze({ etiqueta: 'utm_medium', obligatorio: false, oculto: true, max: 100 }),
  utmCampaign: Object.freeze({ etiqueta: 'utm_campaign', obligatorio: false, oculto: true, max: 100 }),
});

/** Nombres de los campos en el orden del formulario. */
export const NOMBRES_CAMPOS = Object.freeze(Object.keys(CAMPOS));

/** Campos UTM: si llegan con un formato no seguro se descartan (quedan vacíos) en vez de rechazar el lead. */
export const CAMPOS_UTM = Object.freeze(['utmSource', 'utmMedium', 'utmCampaign']);

// --- Patrones (listas blancas) ----------------------------------------------------------------------

/** Solo letras (cualquier alfabeto, con tildes y ñ) separadas por un espacio. */
const PATRON_NOMBRE = /^\p{L}+(?: \p{L}+)*$/u;
const PATRON_DOCUMENTO = /^\d{6,12}$/;
/**
 * Pasaporte: 6 a 12 letras (A–Z, sin tildes ni ñ) o números. Se revisa ANTES de pasar a mayúsculas, para que
 * una letra de otro alfabeto no se convierta en letras válidas («ß».toUpperCase() es «SS»).
 */
const PATRON_PASAPORTE = /^[A-Za-z0-9]{6,12}$/;
const PATRON_CELULAR = /^3\d{9}$/;
/**
 * Correo práctico: parte local con letras, números y `. _ + -` (sin puntos al inicio, al final ni
 * seguidos); dominio con etiquetas de letras, números y guiones, y terminación de 2 a 63 letras.
 * Excluye a propósito `%`, `'`, `<`, `>`, comillas y espacios: casi nadie los usa y abren la puerta a
 * inyección (AMPscript usa `%%`).
 */
const PATRON_CORREO =
  /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LONGITUD_MAXIMA_PARTE_LOCAL = 64;
/** UTM: letras, números, espacio, punto, guion y guion bajo. */
const PATRON_UTM = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;
/** Valor en pesos escrito con puntos de miles (formato colombiano): 250.000.000 */
const PATRON_MILES_CON_PUNTO = /^\d{1,3}(?:\.\d{3})+$/;

// --- Mensajes (en español, sin repetir el valor recibido) -------------------------------------------

const MENSAJES = Object.freeze({
  nombres: {
    REQUERIDO: 'Escribe tus nombres.',
    FORMATO: 'Usa solo letras y espacios.',
    LONGITUD: 'Usa máximo 100 caracteres.',
  },
  apellidos: {
    REQUERIDO: 'Escribe tus apellidos.',
    FORMATO: 'Usa solo letras y espacios.',
    LONGITUD: 'Usa máximo 100 caracteres.',
  },
  tipoDocumento: {
    REQUERIDO: 'Elige el tipo de documento.',
    NO_PERMITIDO: 'Elige un tipo de documento de la lista.',
  },
  numeroDocumento: {
    REQUERIDO: 'Escribe tu número de documento.',
    FORMATO: 'Escribe entre 6 y 12 dígitos, sin letras.',
    FORMATO_PASAPORTE: 'Escribe entre 6 y 12 letras o números, sin espacios ni símbolos.',
  },
  correo: {
    REQUERIDO: 'Escribe tu correo electrónico.',
    FORMATO: 'Revisa tu correo: debe tener la forma nombre@dominio.com.',
    LONGITUD: 'El correo es demasiado largo.',
  },
  celular: {
    REQUERIDO: 'Escribe tu número de celular.',
    FORMATO: 'Escribe 10 dígitos que empiecen por 3.',
  },
  ciudad: {
    REQUERIDO: 'Elige tu ciudad.',
    NO_PERMITIDO: 'Elige una ciudad de la lista.',
  },
  valorInmueble: {
    REQUERIDO: 'Escribe el valor aproximado del inmueble.',
    FORMATO: 'Escribe el valor en pesos, solo números y sin decimales.',
    RANGO: 'El valor debe estar entre $50.000.000 y $3.000.000.000.',
  },
  autorizacionDatos: {
    REQUERIDO: 'Para continuar, autoriza el tratamiento de tus datos personales.',
    TIPO: 'Para continuar, autoriza el tratamiento de tus datos personales.',
  },
  marca: {
    REQUERIDO: 'No pudimos identificar la marca del formulario. Recarga la página.',
    NO_PERMITIDO: 'No pudimos identificar la marca del formulario. Recarga la página.',
  },
});

const MENSAJE_TIPO = 'El dato no tiene un formato válido.';

// --- Utilidades -------------------------------------------------------------------------------------

/**
 * @typedef {{ codigo: string, mensaje: string }} ErrorCampo
 * @typedef {{ valido: true, valor: unknown, descartado?: boolean } | { valido: false, error: ErrorCampo }} ResultadoCampo
 */

/**
 * @param {string} campo
 * @param {string} codigo código estable de `CODIGOS_ERROR`
 * @param {string} [claveMensaje] variante del mensaje para el mismo código (p. ej. `FORMATO_PASAPORTE`)
 * @returns {ResultadoCampo}
 */
function error(campo, codigo, claveMensaje = codigo) {
  const mensaje = MENSAJES[campo]?.[claveMensaje] ?? (codigo === 'TIPO' ? MENSAJE_TIPO : 'Revisa este dato.');
  return { valido: false, error: { codigo, mensaje } };
}

/** @returns {ResultadoCampo} */
function ok(valor) {
  return { valido: true, valor };
}

function estaVacio(valor) {
  return valor === undefined || valor === null || (typeof valor === 'string' && valor.trim() === '');
}

/** Texto en forma NFC (tildes compuestas), sin espacios al inicio o al final y con espacios simples. */
function limpiarTexto(texto) {
  return texto.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * Valida un texto obligatorio: vacío → REQUERIDO, no texto → TIPO, largo → LONGITUD.
 * Devuelve el texto limpio o un error.
 */
function textoObligatorio(campo, valor) {
  if (estaVacio(valor)) return error(campo, 'REQUERIDO');
  if (typeof valor !== 'string') return error(campo, 'TIPO');
  return ok(limpiarTexto(valor));
}

// --- Reglas por campo -------------------------------------------------------------------------------

/**
 * Cada regla recibe el valor y, como contexto, los demás datos del formulario (solo `numeroDocumento` lo usa:
 * su regla depende del tipo de documento).
 * @type {Record<string, (valor: unknown, contexto?: Record<string, unknown>) => ResultadoCampo>}
 */
const REGLAS = {
  nombres: (valor) => nombreOApellido('nombres', valor),
  apellidos: (valor) => nombreOApellido('apellidos', valor),

  tipoDocumento(valor) {
    const r = textoObligatorio('tipoDocumento', valor);
    if (!r.valido) return r;
    const tipo = r.valor.toUpperCase();
    return TIPOS_DOCUMENTO.includes(tipo) ? ok(tipo) : error('tipoDocumento', 'NO_PERMITIDO');
  },

  /**
   * La regla depende del tipo de documento (`contexto.tipoDocumento`): con pasaporte, letras y números
   * (se guardan en mayúsculas); con cualquier otro tipo, o si el tipo falta o no es válido, solo dígitos.
   */
  numeroDocumento(valor, contexto) {
    const r = textoObligatorio('numeroDocumento', valor);
    if (!r.valido) return r;
    // Se aceptan puntos y espacios como separadores (1.010.101.010) y se guardan sin ellos.
    const numero = r.valor.replace(/[\s.]/gu, '');
    if (documentoAdmiteLetras(contexto?.tipoDocumento)) {
      return PATRON_PASAPORTE.test(numero)
        ? ok(numero.toUpperCase())
        : error('numeroDocumento', 'FORMATO', 'FORMATO_PASAPORTE');
    }
    return PATRON_DOCUMENTO.test(numero) ? ok(numero) : error('numeroDocumento', 'FORMATO');
  },

  correo(valor) {
    const r = textoObligatorio('correo', valor);
    if (!r.valido) return r;
    const correo = r.valor.toLowerCase();
    if (correo.length > CAMPOS.correo.max) return error('correo', 'LONGITUD');
    const parteLocal = correo.slice(0, correo.indexOf('@'));
    if (!PATRON_CORREO.test(correo) || parteLocal.length > LONGITUD_MAXIMA_PARTE_LOCAL) {
      return error('correo', 'FORMATO');
    }
    return ok(correo);
  },

  celular(valor) {
    const r = textoObligatorio('celular', valor);
    if (!r.valido) return r;
    // Se aceptan espacios, guiones, puntos, paréntesis y el indicativo +57; se guardan los 10 dígitos.
    const celular = r.valor.replace(/[\s().-]/gu, '').replace(/^\+57/u, '');
    return PATRON_CELULAR.test(celular) ? ok(celular) : error('celular', 'FORMATO');
  },

  ciudad(valor) {
    const r = textoObligatorio('ciudad', valor);
    if (!r.valido) return r;
    const ciudad = buscarCiudad(r.valor);
    return ciudad ? ok(ciudad.nombre) : error('ciudad', 'NO_PERMITIDO');
  },

  valorInmueble(valor) {
    if (estaVacio(valor)) return error('valorInmueble', 'REQUERIDO');
    let numero;
    if (typeof valor === 'number') {
      numero = valor;
    } else if (typeof valor === 'string') {
      // Acepta lo que muestra el campo con formato de pesos: «$ 250.000.000» → 250000000.
      let texto = valor.trim().replace(/^\$/u, '').replace(/\s/gu, '');
      if (PATRON_MILES_CON_PUNTO.test(texto)) texto = texto.replaceAll('.', '');
      if (!/^\d+$/u.test(texto)) return error('valorInmueble', 'FORMATO');
      texto = texto.replace(/^0+(?=\d)/u, '');
      // Más de 10 dígitos ya supera el máximo (3.000.000.000); se evita convertir textos enormes.
      if (texto.length > 10) return error('valorInmueble', 'RANGO');
      numero = Number(texto);
    } else {
      return error('valorInmueble', 'TIPO');
    }
    if (!Number.isFinite(numero) || !Number.isInteger(numero)) return error('valorInmueble', 'FORMATO');
    if (numero < VALOR_INMUEBLE_MIN || numero > VALOR_INMUEBLE_MAX) return error('valorInmueble', 'RANGO');
    return ok(numero);
  },

  autorizacionDatos(valor) {
    // Solo el booleano `true` cuenta como autorización: ni "true", ni "on", ni 1.
    if (valor === true) return ok(true);
    if (valor === undefined || valor === null || valor === false) return error('autorizacionDatos', 'REQUERIDO');
    return error('autorizacionDatos', 'TIPO');
  },

  marca(valor) {
    const r = textoObligatorio('marca', valor);
    if (!r.valido) return r;
    const marca = r.valor.toLowerCase();
    return IDS_MARCA.includes(marca) ? ok(marca) : error('marca', 'NO_PERMITIDO');
  },

  utmSource: (valor) => utm('utmSource', valor),
  utmMedium: (valor) => utm('utmMedium', valor),
  utmCampaign: (valor) => utm('utmCampaign', valor),
};

function nombreOApellido(campo, valor) {
  const r = textoObligatorio(campo, valor);
  if (!r.valido) return r;
  if (r.valor.length > CAMPOS[campo].max) return error(campo, 'LONGITUD');
  return PATRON_NOMBRE.test(r.valor) ? ok(r.valor) : error(campo, 'FORMATO');
}

/**
 * UTM opcional. Ausente → ''. Si no es texto, es una solicitud manipulada → TIPO.
 * Si es texto con caracteres no permitidos o demasiado largo → se descarta (queda '') y se marca
 * `descartado`: la persona no escribió ese dato y no debe perder su cotización por él.
 */
function utm(campo, valor) {
  if (estaVacio(valor)) return ok('');
  if (typeof valor !== 'string') return error(campo, 'TIPO');
  const texto = limpiarTexto(valor);
  if (texto.length > CAMPOS[campo].max || !PATRON_UTM.test(texto)) return { valido: true, valor: '', descartado: true };
  return ok(texto);
}

// --- API pública ------------------------------------------------------------------------------------

/**
 * ¿El número de este tipo de documento admite letras? Solo el pasaporte. Acepta el valor tal como viene del
 * formulario («pa», « PA »); con un tipo vacío o desconocido responde `false` (la regla más estricta).
 * @param {unknown} tipoDocumento
 */
export function documentoAdmiteLetras(tipoDocumento) {
  return typeof tipoDocumento === 'string' && TIPOS_DOCUMENTO_CON_LETRAS.includes(tipoDocumento.trim().toUpperCase());
}

/**
 * Valida y normaliza un solo campo (útil en el formulario, por ejemplo al salir de un campo).
 * @param {string} campo nombre del campo del contrato (ver `CAMPOS`)
 * @param {unknown} valor
 * @param {Record<string, unknown>} [contexto] los demás datos del formulario; `numeroDocumento` necesita
 *   `contexto.tipoDocumento` (sin él se valida como documento numérico)
 * @returns {{ valido: true, valor: unknown, descartado?: boolean } | { valido: false, error: ErrorCampo }}
 * @throws {RangeError} si el campo no existe en el contrato (error de programación)
 */
export function validarCampo(campo, valor, contexto = {}) {
  if (typeof campo !== 'string' || !Object.hasOwn(REGLAS, campo)) {
    throw new RangeError('validarCampo: campo desconocido');
  }
  return REGLAS[campo](valor, contexto);
}

/**
 * @typedef {object} DatosCotizacion
 * @property {string} nombres
 * @property {string} apellidos
 * @property {'CC'|'CE'|'PA'} tipoDocumento
 * @property {string} numeroDocumento texto: solo dígitos (conserva ceros a la izquierda); con pasaporte,
 *   letras y números en mayúsculas
 * @property {string} correo en minúsculas
 * @property {string} celular 10 dígitos que empiezan por 3
 * @property {string} ciudad nombre oficial de la lista
 * @property {number} valorInmueble entero en pesos
 * @property {true} autorizacionDatos
 * @property {string} marca id de la marca
 * @property {string} utmSource '' si no vino o se descartó
 * @property {string} utmMedium
 * @property {string} utmCampaign
 */

/**
 * Valida una cotización completa con esquema estricto.
 *
 * @param {unknown} entrada objeto con los campos de `CAMPOS` (p. ej. el cuerpo JSON de la petición)
 * @returns {{
 *   valido: boolean,
 *   errores: Record<string, ErrorCampo>,
 *   datos: DatosCotizacion | null,
 *   descartados: string[]
 * }}
 *   - `errores`: un error por campo; los de la solicitud completa van en `errores._solicitud`.
 *   - `datos`: los datos normalizados, solo si todo es válido (si no, `null`).
 *   - `descartados`: nombres de los UTM que se descartaron por formato (sin sus valores).
 */
export function validarCotizacion(entrada) {
  /** @type {Record<string, ErrorCampo>} */
  const errores = {};
  /** @type {string[]} */
  const descartados = [];

  if (!esObjetoPlano(entrada)) {
    errores[ERROR_SOLICITUD] = { codigo: 'TIPO', mensaje: 'La solicitud debe ser un objeto con los datos del formulario.' };
    return { valido: false, errores, datos: null, descartados };
  }

  const desconocidos = Object.keys(entrada).filter((clave) => !Object.hasOwn(CAMPOS, clave));
  if (desconocidos.length > 0) {
    errores[ERROR_SOLICITUD] = {
      codigo: 'CAMPOS_DESCONOCIDOS',
      mensaje: 'La solicitud incluye campos no permitidos.',
    };
  }

  /** @type {Record<string, unknown>} */
  const datos = {};
  for (const campo of NOMBRES_CAMPOS) {
    const valor = Object.hasOwn(entrada, campo) ? entrada[campo] : undefined;
    // `datos` lleva los campos ya validados: `tipoDocumento` va antes que `numeroDocumento` en `CAMPOS`, así
    // que el número se valida con el tipo ya normalizado (si el tipo no es válido, como documento numérico).
    const resultado = REGLAS[campo](valor, datos);
    if (resultado.valido) {
      datos[campo] = resultado.valor;
      if (resultado.descartado) descartados.push(campo);
    } else {
      errores[campo] = resultado.error;
    }
  }

  const valido = Object.keys(errores).length === 0;
  return { valido, errores, datos: valido ? /** @type {DatosCotizacion} */ (datos) : null, descartados };
}

/** Objeto literal ({} o JSON.parse): ni null, ni arreglo, ni instancia de clase. */
function esObjetoPlano(valor) {
  if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) return false;
  const prototipo = Object.getPrototypeOf(valor);
  return prototipo === Object.prototype || prototipo === null;
}
