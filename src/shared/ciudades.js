/**
 * Ciudades que acepta el campo «Ciudad» del cotizador. Lo comparten el formulario y el servidor.
 *
 * Supuesto: el paquete de la prueba no trae la lista oficial. Mientras la empresa no la envíe, se usan
 * las 32 capitales (31 de departamento más Bogotá D.C.) y las principales ciudades de sus áreas
 * metropolitanas. `codigo` es el código de municipio de la DIVIPOLA del DANE: sirve para cruzar con
 * otras fuentes y permite usar el código como valor de la lista desplegable. Los 56 códigos se verificaron
 * contra la DIVIPOLA publicada en datos.gov.co (6 de diciembre de 2026).
 *
 * Sin dependencias: funciona igual en el navegador y en Node.
 */

/** @typedef {{ codigo: string, nombre: string, departamento: string, alias?: readonly string[] }} Ciudad */

/** @type {Ciudad[]} */
const DATOS = [
  // Capitales de departamento y Bogotá D.C. (código = departamento + 001)
  { codigo: '11001', nombre: 'Bogotá D.C.', departamento: 'Bogotá D.C.', alias: ['Bogotá'] },
  { codigo: '05001', nombre: 'Medellín', departamento: 'Antioquia' },
  { codigo: '08001', nombre: 'Barranquilla', departamento: 'Atlántico' },
  { codigo: '13001', nombre: 'Cartagena de Indias', departamento: 'Bolívar', alias: ['Cartagena'] },
  { codigo: '15001', nombre: 'Tunja', departamento: 'Boyacá' },
  { codigo: '17001', nombre: 'Manizales', departamento: 'Caldas' },
  { codigo: '18001', nombre: 'Florencia', departamento: 'Caquetá' },
  { codigo: '19001', nombre: 'Popayán', departamento: 'Cauca' },
  { codigo: '20001', nombre: 'Valledupar', departamento: 'Cesar' },
  { codigo: '23001', nombre: 'Montería', departamento: 'Córdoba' },
  { codigo: '27001', nombre: 'Quibdó', departamento: 'Chocó' },
  { codigo: '41001', nombre: 'Neiva', departamento: 'Huila' },
  { codigo: '44001', nombre: 'Riohacha', departamento: 'La Guajira' },
  { codigo: '47001', nombre: 'Santa Marta', departamento: 'Magdalena' },
  { codigo: '50001', nombre: 'Villavicencio', departamento: 'Meta' },
  { codigo: '52001', nombre: 'Pasto', departamento: 'Nariño' },
  { codigo: '54001', nombre: 'Cúcuta', departamento: 'Norte de Santander', alias: ['San José de Cúcuta'] },
  { codigo: '63001', nombre: 'Armenia', departamento: 'Quindío' },
  { codigo: '66001', nombre: 'Pereira', departamento: 'Risaralda' },
  { codigo: '68001', nombre: 'Bucaramanga', departamento: 'Santander' },
  { codigo: '70001', nombre: 'Sincelejo', departamento: 'Sucre' },
  { codigo: '73001', nombre: 'Ibagué', departamento: 'Tolima' },
  { codigo: '76001', nombre: 'Cali', departamento: 'Valle del Cauca', alias: ['Santiago de Cali'] },
  { codigo: '81001', nombre: 'Arauca', departamento: 'Arauca' },
  { codigo: '85001', nombre: 'Yopal', departamento: 'Casanare' },
  { codigo: '86001', nombre: 'Mocoa', departamento: 'Putumayo' },
  { codigo: '88001', nombre: 'San Andrés', departamento: 'San Andrés y Providencia' },
  { codigo: '91001', nombre: 'Leticia', departamento: 'Amazonas' },
  { codigo: '94001', nombre: 'Inírida', departamento: 'Guainía' },
  { codigo: '95001', nombre: 'San José del Guaviare', departamento: 'Guaviare' },
  { codigo: '97001', nombre: 'Mitú', departamento: 'Vaupés' },
  { codigo: '99001', nombre: 'Puerto Carreño', departamento: 'Vichada' },
  // Otras ciudades principales (áreas metropolitanas y ciudades intermedias)
  { codigo: '25754', nombre: 'Soacha', departamento: 'Cundinamarca' },
  { codigo: '25175', nombre: 'Chía', departamento: 'Cundinamarca' },
  { codigo: '25899', nombre: 'Zipaquirá', departamento: 'Cundinamarca' },
  { codigo: '25269', nombre: 'Facatativá', departamento: 'Cundinamarca' },
  { codigo: '25290', nombre: 'Fusagasugá', departamento: 'Cundinamarca' },
  { codigo: '25307', nombre: 'Girardot', departamento: 'Cundinamarca' },
  { codigo: '05088', nombre: 'Bello', departamento: 'Antioquia' },
  { codigo: '05360', nombre: 'Itagüí', departamento: 'Antioquia' },
  { codigo: '05266', nombre: 'Envigado', departamento: 'Antioquia' },
  { codigo: '05631', nombre: 'Sabaneta', departamento: 'Antioquia' },
  { codigo: '05615', nombre: 'Rionegro', departamento: 'Antioquia' },
  { codigo: '08758', nombre: 'Soledad', departamento: 'Atlántico' },
  { codigo: '76520', nombre: 'Palmira', departamento: 'Valle del Cauca' },
  { codigo: '76109', nombre: 'Buenaventura', departamento: 'Valle del Cauca' },
  { codigo: '76834', nombre: 'Tuluá', departamento: 'Valle del Cauca' },
  { codigo: '76147', nombre: 'Cartago', departamento: 'Valle del Cauca' },
  { codigo: '76364', nombre: 'Jamundí', departamento: 'Valle del Cauca' },
  { codigo: '68276', nombre: 'Floridablanca', departamento: 'Santander' },
  { codigo: '68307', nombre: 'Girón', departamento: 'Santander' },
  { codigo: '68547', nombre: 'Piedecuesta', departamento: 'Santander' },
  { codigo: '68081', nombre: 'Barrancabermeja', departamento: 'Santander' },
  { codigo: '66170', nombre: 'Dosquebradas', departamento: 'Risaralda' },
  { codigo: '15759', nombre: 'Sogamoso', departamento: 'Boyacá' },
  { codigo: '15238', nombre: 'Duitama', departamento: 'Boyacá' },
];

/**
 * Clave de comparación: sin tildes, sin mayúsculas y con espacios simples.
 * Así «medellin», «MEDELLÍN» y «Medellín» encuentran la misma ciudad.
 * @param {string} texto
 */
function claveDeBusqueda(texto) {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Lista ordenada alfabéticamente (para la lista desplegable). Inmutable. */
export const CIUDADES = Object.freeze(
  DATOS.map((c) => Object.freeze({ ...c, ...(c.alias && { alias: Object.freeze([...c.alias]) }) })).sort(
    (a, b) => a.nombre.localeCompare(b.nombre, 'es'),
  ),
);

/** Solo los nombres oficiales, en orden alfabético. */
export const NOMBRES_CIUDADES = Object.freeze(CIUDADES.map((c) => c.nombre));

/** @type {Map<string, Readonly<Ciudad>>} */
const INDICE = new Map();
for (const ciudad of CIUDADES) {
  INDICE.set(ciudad.codigo, ciudad);
  for (const nombre of [ciudad.nombre, ...(ciudad.alias ?? [])]) INDICE.set(claveDeBusqueda(nombre), ciudad);
}

/** Longitud máxima que se acepta al buscar (el nombre más largo de la lista cabe con holgura). */
const LONGITUD_MAXIMA_BUSQUEDA = 60;

/**
 * Busca una ciudad por su nombre (sin importar tildes ni mayúsculas) o por su código DANE.
 * @param {unknown} valor
 * @returns {Readonly<Ciudad> | null} la ciudad con su nombre oficial, o `null` si no está en la lista
 */
export function buscarCiudad(valor) {
  if (typeof valor !== 'string' || valor.length > LONGITUD_MAXIMA_BUSQUEDA) return null;
  return INDICE.get(claveDeBusqueda(valor)) ?? null;
}
