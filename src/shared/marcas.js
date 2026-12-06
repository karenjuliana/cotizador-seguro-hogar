/**
 * Marcas que pueden usar el cotizador. Lo comparten el formulario (navegador) y el servidor.
 *
 * - `id` es el valor del atributo `marca` del componente, el nombre del archivo de tokens
 *   (`tokens/<id>.json`) y el valor que se guarda en el campo `Marca` de la Data Extension.
 * - `responsable` es quien responde por el tratamiento de los datos (Ley 1581 de 2012); se nombra en el
 *   texto de autorización.
 * - `politicaDatos` identifica la política de tratamiento de datos y el texto de autorización que ve
 *   la persona. Si cambia el texto o la política, se sube `version`: así cada fila de la Data Extension
 *   prueba sobre qué texto exacto se dio la autorización (campo `VersionPoliticaDatos`).
 *
 * Supuesto: las URL son las que enlaza el pie de página del sitio oficial de cada marca (consultadas el
 * 6 de diciembre de 2026); `responsable` sale de esas páginas y `version` es interna de este proyecto.
 * Se reemplazan por los datos oficiales cuando la empresa los confirme.
 *
 * Sin dependencias: funciona igual en el navegador y en Node.
 */

/** @typedef {{ url: string, version: string }} PoliticaDatos */
/** @typedef {{ id: string, nombre: string, responsable: string, politicaDatos: PoliticaDatos }} Marca */

/** @type {Readonly<Record<string, Readonly<Marca>>>} */
export const MARCAS = Object.freeze({
  'seguros-bolivar': Object.freeze({
    id: 'seguros-bolivar',
    nombre: 'Seguros Bolívar',
    // Su política (enero de 2024) cubre a Compañía de Seguros Bolívar S.A., Seguros Comerciales Bolívar S.A.
    // y Capitalizadora Bolívar S.A.: falta confirmar qué sociedad emite el seguro de hogar.
    responsable: 'Seguros Bolívar',
    politicaDatos: Object.freeze({
      url: 'https://d9b6rardqz97a.cloudfront.net/wp-content/uploads/2024/02/16112906/240213_transv_5335_15Feb24.pdf',
      version: '2026-12-v1',
    }),
  }),
  jelpit: Object.freeze({
    id: 'jelpit',
    nombre: 'Jelpit',
    // El pie de jelpit.com dice: «Servicio ofrecido por Banco Davivienda S.A. y operado por Servicios
    // Bolívar S.A.», y enlaza la política de datos de Davivienda.
    responsable: 'Banco Davivienda S.A.',
    politicaDatos: Object.freeze({
      url: 'https://www.davivienda.com/wps/wcm/connect/empresas/d6598033-af7d-4c3d-b0b4-a8b3d3f7757e/DAV+Politica+Tratamiento+Datos+Personales.pdf?MOD=AJPERES&CVID=oX3ab-M',
      version: '2026-12-v1',
    }),
  }),
});

/** Identificadores válidos de marca, en el orden en que están declaradas. */
export const IDS_MARCA = Object.freeze(Object.keys(MARCAS));

/**
 * Devuelve la configuración de una marca, o `null` si no existe.
 * Usa `Object.hasOwn` para que nombres como `__proto__` o `constructor` nunca cuenten como marca.
 * @param {unknown} id
 * @returns {Readonly<Marca> | null}
 */
export function obtenerMarca(id) {
  return typeof id === 'string' && Object.hasOwn(MARCAS, id) ? MARCAS[id] : null;
}

/**
 * Texto de la casilla de autorización (Ley 1581 de 2012) para una marca.
 * Informa quién trata los datos, para qué (finalidad) y los derechos de la persona; el enlace a la
 * política lo agrega el componente con `politicaDatos.url`. Cambiar este texto exige subir la versión.
 * @param {string} id
 * @returns {string}
 */
export function textoAutorizacion(id) {
  const marca = obtenerMarca(id);
  if (!marca) throw new RangeError('textoAutorizacion: marca desconocida');
  const quien = marca.responsable === marca.nombre ? marca.nombre : `${marca.responsable} (${marca.nombre})`;
  return (
    `Autorizo a ${quien} a tratar mis datos personales para elaborar esta cotización de ` +
    'seguro de hogar, gestionar su pago y contactarme sobre ella por correo, llamada, SMS o WhatsApp, ' +
    'según su política de tratamiento de datos personales. Sé que puedo conocer, actualizar, ' +
    'rectificar y suprimir mis datos, y revocar esta autorización, en cualquier momento.'
  );
}
