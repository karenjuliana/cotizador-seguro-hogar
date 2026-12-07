/**
 * Contraste de color según WCAG 2.2 (criterios 1.4.3 y 1.4.11).
 *
 * Lo usan el build de tokens y sus pruebas: si una marca (actual o nueva) define colores que no se leen
 * bien, el build falla y dice qué pareja revisar. Así la accesibilidad también "viene en los tokens".
 */

/** Mínimos de WCAG AA: texto normal 4,5:1; bordes de controles y anillo de foco 3:1. */
export const MINIMO_TEXTO = 4.5;
export const MINIMO_CONTROL = 3;

/**
 * Parejas [primer plano, fondo, mínimo] que el componente pinta una sobre otra.
 * Los nombres son los de la variable CSS sin el prefijo `--ch-`.
 */
export const PARES_CONTRASTE = Object.freeze([
  ['color-texto-principal', 'color-superficie-base', MINIMO_TEXTO],
  ['color-texto-secundario', 'color-superficie-base', MINIMO_TEXTO],
  ['color-texto-enlace', 'color-superficie-base', MINIMO_TEXTO],
  ['color-texto-principal', 'color-superficie-sutil', MINIMO_TEXTO],
  ['color-texto-secundario', 'color-superficie-sutil', MINIMO_TEXTO],
  ['color-texto-enlace', 'color-superficie-sutil', MINIMO_TEXTO],
  ['color-texto-principal', 'color-superficie-campo', MINIMO_TEXTO],
  ['color-accion-primario-texto', 'color-accion-primario', MINIMO_TEXTO],
  ['color-accion-primario-texto', 'color-accion-primario-hover', MINIMO_TEXTO],
  ['color-accion-secundario-texto', 'color-accion-secundario', MINIMO_TEXTO],
  ['color-accion-secundario-texto', 'color-accion-secundario-hover', MINIMO_TEXTO],
  ['color-encabezado-texto', 'color-encabezado-fondo', MINIMO_TEXTO],
  ['color-encabezado-marca', 'color-encabezado-fondo', MINIMO_TEXTO],
  ['color-estado-error', 'color-superficie-base', MINIMO_TEXTO],
  ['color-estado-error', 'color-estado-error-fondo', MINIMO_TEXTO],
  ['color-estado-exito', 'color-estado-exito-fondo', MINIMO_TEXTO],
  ['color-estado-aviso', 'color-estado-aviso-fondo', MINIMO_TEXTO],
  ['color-estado-info', 'color-estado-info-fondo', MINIMO_TEXTO],
  ['color-borde-campo', 'color-superficie-campo', MINIMO_CONTROL],
  ['color-borde-foco', 'color-superficie-base', MINIMO_CONTROL],
]);

/**
 * Convierte `#rgb`, `#rrggbb` o `#rrggbbaa` (alfa ignorado) a [r, g, b] de 0 a 255.
 * @param {string} hex
 * @returns {[number, number, number] | null}
 */
export function hexARgb(hex) {
  const limpio = String(hex).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(limpio)) {
    return /** @type {[number, number, number]} */ ([...limpio].map((c) => parseInt(c + c, 16)));
  }
  if (/^([0-9a-f]{6}|[0-9a-f]{8})$/i.test(limpio)) {
    return [0, 2, 4].map((i) => parseInt(limpio.slice(i, i + 2), 16));
  }
  return null;
}

/** Luminancia relativa de WCAG. @param {[number, number, number]} rgb */
function luminancia([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/**
 * Relación de contraste entre dos colores hexadecimales (de 1 a 21), o `null` si alguno no es hex.
 * @param {string} a
 * @param {string} b
 */
export function contraste(a, b) {
  const ra = hexARgb(a);
  const rb = hexARgb(b);
  if (!ra || !rb) return null;
  const [claro, oscuro] = [luminancia(ra), luminancia(rb)].sort((x, y) => y - x);
  return (claro + 0.05) / (oscuro + 0.05);
}

/**
 * Revisa todas las parejas con los valores ya resueltos de una marca.
 * @param {Map<string, string>} valores nombre de variable (sin `--ch-`) → valor resuelto
 * @returns {string[]} problemas encontrados (vacío si todo cumple)
 */
export function revisarContraste(valores) {
  const problemas = [];
  for (const [frente, fondo, minimo] of PARES_CONTRASTE) {
    const a = valores.get(frente);
    const b = valores.get(fondo);
    if (a === undefined || b === undefined) continue; // de eso avisa la revisión de tokens faltantes
    const relacion = contraste(a, b);
    if (relacion === null) {
      problemas.push(`no se pudo medir ${frente} (${a}) sobre ${fondo} (${b}): usa colores hexadecimales opacos`);
    } else if (relacion < minimo) {
      problemas.push(
        `${frente} (${a}) sobre ${fondo} (${b}) tiene ${relacion.toFixed(2)}:1; WCAG AA pide al menos ${minimo}:1`,
      );
    }
  }
  return problemas;
}
