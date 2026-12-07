/**
 * Página de demostración del <cotizador-hogar>.
 *   ?marca=jelpit            elige la marca (por defecto la primera de src/shared/marcas.js)
 *   ?escenario=pago-rechazado  simula una respuesta del servidor (ver simulador.js); «real» = sin simular
 */
import { IDS_MARCA, obtenerMarca } from '../../src/shared/marcas.js';
import { ESCENARIOS, instalarSimulador } from './simulador.js';
import '../../src/client/cotizador-hogar.js';

const parametros = new URLSearchParams(window.location.search);
const marca = IDS_MARCA.includes(parametros.get('marca')) ? parametros.get('marca') : IDS_MARCA[0];
const escenario = Object.hasOwn(ESCENARIOS, parametros.get('escenario') ?? '') ? parametros.get('escenario') : 'real';
const ENDPOINT = '/api/cotizaciones';

const registro = document.getElementById('registro');
function anotar(texto) {
  const item = document.createElement('li');
  const hora = new Date().toLocaleTimeString('es-CO', { hour12: false });
  item.textContent = `${hora} · ${texto}`;
  registro.prepend(item);
}
const corta = (clave) => (clave ? `${clave.slice(0, 8)}…` : '—');

instalarSimulador(escenario, {
  endpoint: ENDPOINT,
  alRegistrar: ({ ruta, clave, resultado }) => anotar(`POST ${ruta} · Idempotency-Key ${corta(clave)} → ${resultado}`),
});

// Navegación entre marcas y escenarios (conserva los demás parámetros, p. ej. los UTM)
function enlaceCon(cambios) {
  const p = new URLSearchParams(window.location.search);
  for (const [clave, valor] of Object.entries(cambios)) p.set(clave, valor);
  return `?${p}`;
}
const marcas = document.getElementById('marcas');
for (const id of IDS_MARCA) {
  const a = document.createElement('a');
  a.href = enlaceCon({ marca: id });
  a.textContent = obtenerMarca(id).nombre;
  if (id === marca) a.setAttribute('aria-current', 'page');
  marcas.append(a);
}
const selector = document.getElementById('escenario');
for (const [valor, texto] of Object.entries(ESCENARIOS)) selector.add(new Option(texto, valor, false, valor === escenario));
selector.addEventListener('change', () => window.location.assign(enlaceCon({ escenario: selector.value })));
document.getElementById('comparar').href = `comparar.html${enlaceCon({})}`;

// El componente: mismo HTML que se pegaría en cualquier sitio
const cotizador = document.createElement('cotizador-hogar');
cotizador.setAttribute('marca', marca);
cotizador.setAttribute('endpoint', ENDPOINT);
cotizador.setAttribute('temas', 'themes/');
cotizador.addEventListener('cotizador-hogar:estado', (e) =>
  anotar(`estado «${e.detail.estado}»${e.detail.idCotizacion ? ` · cotización ${corta(e.detail.idCotizacion)}` : ''}`),
);
cotizador.addEventListener('cotizador-hogar:redireccion', () => anotar('redirigiendo al pago…'));
document.getElementById('lienzo').append(cotizador);

document.getElementById('reiniciar').addEventListener('click', () => {
  registro.replaceChildren();
  cotizador.reiniciar();
});
document.getElementById('modo').textContent =
  escenario === 'real' ? 'Servidor real' : `Simulado: ${ESCENARIOS[escenario]}`;
document.title = `${obtenerMarca(marca).nombre} · Cotizador de hogar (demo)`;
