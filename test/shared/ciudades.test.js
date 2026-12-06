import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CIUDADES, NOMBRES_CIUDADES, buscarCiudad } from '../../src/shared/ciudades.js';
import { IDS_MARCA, MARCAS, obtenerMarca, textoAutorizacion } from '../../src/shared/marcas.js';

describe('ciudades', () => {
  it('tiene las 32 capitales (31 de departamento + Bogotá) y otras ciudades principales', () => {
    const capitales = CIUDADES.filter((c) => c.codigo.endsWith('001'));
    assert.equal(capitales.length, 32);
    assert.ok(CIUDADES.length > 32);
  });

  it('códigos DANE de 5 dígitos, únicos; nombres únicos', () => {
    for (const c of CIUDADES) assert.match(c.codigo, /^\d{5}$/);
    assert.equal(new Set(CIUDADES.map((c) => c.codigo)).size, CIUDADES.length);
    assert.equal(new Set(NOMBRES_CIUDADES).size, NOMBRES_CIUDADES.length);
  });

  it('caben en el campo Ciudad de la Data Extension (60 caracteres)', () => {
    for (const nombre of NOMBRES_CIUDADES) assert.ok(nombre.length <= 60, nombre);
  });

  it('está en orden alfabético y no se puede modificar', () => {
    assert.deepEqual([...NOMBRES_CIUDADES], [...NOMBRES_CIUDADES].sort((a, b) => a.localeCompare(b, 'es')));
    assert.ok(Object.isFrozen(CIUDADES));
    assert.ok(Object.isFrozen(CIUDADES[0]));
    assert.throws(() => CIUDADES.push({}), TypeError);
  });

  it('busca sin importar tildes, mayúsculas ni espacios, por alias o por código', () => {
    assert.equal(buscarCiudad('BOGOTA D.C.')?.codigo, '11001');
    assert.equal(buscarCiudad('Bogotá')?.codigo, '11001');
    assert.equal(buscarCiudad('  cucuta ')?.nombre, 'Cúcuta');
    assert.equal(buscarCiudad('cartagena')?.nombre, 'Cartagena de Indias');
    assert.equal(buscarCiudad('05001')?.nombre, 'Medellín');
  });

  it('devuelve null si no está en la lista o el valor no es texto', () => {
    for (const valor of ['Gotham', '', '00000', null, undefined, 5001, {}, 'a'.repeat(61), '__proto__']) {
      assert.equal(buscarCiudad(valor), null, String(valor));
    }
  });
});

describe('marcas', () => {
  it('trae Seguros Bolívar y Jelpit', () => assert.deepEqual([...IDS_MARCA], ['seguros-bolivar', 'jelpit']));

  it('cada marca tiene política con URL https y versión que cabe en la Data Extension (20)', () => {
    for (const id of IDS_MARCA) {
      const { politicaDatos } = MARCAS[id];
      assert.match(politicaDatos.url, /^https:\/\//);
      assert.ok(politicaDatos.version.length > 0 && politicaDatos.version.length <= 20);
      assert.ok(id.length <= 30, 'Marca cabe en Text(30)');
    }
  });

  it('obtenerMarca no confunde propiedades del prototipo con marcas', () => {
    assert.equal(obtenerMarca('jelpit')?.nombre, 'Jelpit');
    for (const id of ['__proto__', 'constructor', 'toString', '', null]) assert.equal(obtenerMarca(id), null);
  });

  it('el texto de autorización nombra a la marca, la finalidad y los derechos', () => {
    const texto = textoAutorizacion('seguros-bolivar');
    assert.match(texto, /Seguros Bolívar/);
    assert.match(texto, /cotización/);
    assert.match(texto, /revocar/);
    assert.throws(() => textoAutorizacion('otra'), RangeError);
  });

  it('nombra al responsable real cuando no es la marca (Jelpit lo ofrece Banco Davivienda S.A.)', () => {
    assert.match(textoAutorizacion('jelpit'), /^Autorizo a Banco Davivienda S\.A\. \(Jelpit\) a tratar/);
    assert.match(textoAutorizacion('seguros-bolivar'), /^Autorizo a Seguros Bolívar a tratar/);
  });

  it('acepta los nombres oficiales DANE como alias', () => {
    assert.equal(buscarCiudad('Santiago de Cali')?.nombre, 'Cali');
    assert.equal(buscarCiudad('San José de Cúcuta')?.nombre, 'Cúcuta');
  });
});
