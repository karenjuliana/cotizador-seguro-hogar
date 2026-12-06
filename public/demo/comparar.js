/** Página «las dos marcas»: mismo componente y mismo escenario simulado (?escenario=…). */
import { ESCENARIOS, instalarSimulador } from './simulador.js';
import '../../src/client/cotizador-hogar.js';

const parametros = new URLSearchParams(window.location.search);
const escenario = Object.hasOwn(ESCENARIOS, parametros.get('escenario') ?? '') ? parametros.get('escenario') : 'real';
instalarSimulador(escenario, { endpoint: '/api/cotizaciones' });

parametros.delete('marca');
document.getElementById('volver').href = `index.html?${parametros}`;
