/**
 * Pruebas del cifrado y del almacén local (idempotencia + cola de pendientes en SQLite).
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { crearCifrador } from '../../src/server/cifrado.js';
import { abrirAlmacen, ESTADOS_LEAD } from '../../src/server/almacen.js';

const LLAVE = Buffer.alloc(32, 1);
const ID = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9a0b3c';
const FILA = Object.freeze({
  keys: { TipoDocumento: 'CC', NumeroDocumento: '1010101010', Marca: 'jelpit' },
  values: { Correo: 'ana@correo.com', Celular: '3001234567', AutorizacionDatos: true },
});

describe('cifrado de la cola', () => {
  const cifrador = crearCifrador(LLAVE);

  it('cifra y descifra (ida y vuelta) sin dejar el dato legible', () => {
    const cifrado = cifrador.cifrar(FILA, ID);
    assert.doesNotMatch(cifrado, /ana@correo|1010101010|3001234567/);
    assert.deepEqual(cifrador.descifrar(cifrado, ID), FILA);
  });

  it('cada cifrado es distinto aunque el dato sea el mismo (vector aleatorio)', () => {
    assert.notEqual(cifrador.cifrar(FILA, ID), cifrador.cifrar(FILA, ID));
  });

  it('si el dato guardado se altera, descifrar falla (no devuelve basura)', () => {
    const partes = cifrador.cifrar(FILA, ID).split('.');
    const alterado = Buffer.from(partes[3], 'base64url');
    alterado[0] ^= 1;
    partes[3] = alterado.toString('base64url');
    assert.throws(() => cifrador.descifrar(partes.join('.'), ID));
  });

  it('no se puede descifrar con otro idCotizacion ni con otra llave', () => {
    const cifrado = cifrador.cifrar(FILA, ID);
    assert.throws(() => cifrador.descifrar(cifrado, 'otro-id'));
    assert.throws(() => crearCifrador(Buffer.alloc(32, 2)).descifrar(cifrado, ID));
  });

  it('la huella es estable para los mismos datos y cambia con otros datos u otra llave', () => {
    assert.equal(cifrador.huella({ a: 1 }), cifrador.huella({ a: 1 }));
    assert.notEqual(cifrador.huella({ a: 1 }), cifrador.huella({ a: 2 }));
    assert.notEqual(cifrador.huella({ a: 1 }), crearCifrador(Buffer.alloc(32, 2)).huella({ a: 1 }));
  });

  it('exige una llave de 32 bytes', () => {
    assert.throws(() => crearCifrador(Buffer.alloc(16)), TypeError);
  });
});

describe('almacén local (SQLite)', () => {
  let carpeta;
  let ruta;
  let ahora;
  let almacen;

  beforeEach(async () => {
    carpeta = await mkdtemp(path.join(tmpdir(), 'almacen-'));
    ruta = path.join(carpeta, 'prueba.db');
    ahora = 1_000_000;
    almacen = abrirAlmacen({ ruta, cifrador: crearCifrador(LLAVE), reloj: () => ahora });
  });
  afterEach(async () => {
    almacen.cerrar();
    await rm(carpeta, { recursive: true, force: true });
  });

  const registrar = (id = ID, clave = `clave-${id}`) =>
    almacen.registrar({ idCotizacion: id, clave, huella: 'h', fila: FILA, reservadoHasta: ahora + 1000 });

  it('registra un lead pendiente y lo encuentra por su Idempotency-Key', () => {
    registrar();
    assert.deepEqual(almacen.buscarPorClave(`clave-${ID}`), { idCotizacion: ID, huella: 'h', estado: 'PENDIENTE', respuesta: null });
    assert.equal(almacen.buscarPorClave('otra-clave'), null);
    assert.deepEqual(almacen.leerFila(ID), FILA);
  });

  it('en el archivo de la base no quedan datos personales legibles', async () => {
    registrar();
    almacen.cerrar();
    const bytes = (await readFile(ruta)).toString('latin1') + (await readFile(`${ruta}-wal`).catch(() => '')).toString('latin1');
    assert.doesNotMatch(bytes, /ana@correo\.com|1010101010|3001234567/);
    almacen = abrirAlmacen({ ruta, cifrador: crearCifrador(LLAVE), reloj: () => ahora });
    assert.deepEqual(almacen.leerFila(ID), FILA, 'tras reabrir, el lead sigue ahí (no se pierde)');
  });

  it('no acepta dos leads con la misma Idempotency-Key', () => {
    registrar(ID, 'misma-clave');
    assert.throws(() => registrar('11111111-2222-4333-8444-555555555555', 'misma-clave'));
  });

  it('al marcarlo GUARDADO guarda la respuesta y borra los datos personales', () => {
    registrar();
    const respuesta = { http: 201, cuerpo: { codigo: 'LEAD_GUARDADO', idCotizacion: ID } };
    almacen.marcarGuardado(ID, { respuesta });
    assert.deepEqual(almacen.buscarPorClave(`clave-${ID}`).respuesta, respuesta);
    assert.equal(almacen.leerFila(ID), null);
    assert.deepEqual(almacen.resumen(), { PENDIENTE: 0, GUARDADO: 1, EN_REVISION: 0 });
  });

  it('EN_REVISION conserva los datos cifrados para la revisión manual', () => {
    registrar();
    almacen.marcarEnRevision(ID, { respuesta: null, motivo: 'HTTP_400' });
    assert.equal(almacen.buscarPorClave(`clave-${ID}`).estado, ESTADOS_LEAD.EN_REVISION);
    assert.deepEqual(almacen.leerFila(ID), FILA);
  });

  it('la cola solo toma los pendientes cuyo turno llegó y los reserva mientras los entrega', () => {
    registrar(); // reservado hasta ahora + 1000 (la petición lo está entregando)
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), []);

    ahora += 1000;
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 0 }]);
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [], 'ya está reservado');

    almacen.marcarPendiente(ID, { motivo: 'HTTP_503', proximoIntento: ahora + 10_000 });
    ahora += 10_000;
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 1 }]);
  });

  it('la purga borra datos y registros de leads entregados antiguos, nunca pendientes ni en revisión', () => {
    const [a, b, c] = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000003'];
    registrar(a);
    registrar(b);
    registrar(c);
    almacen.marcarGuardado(a, { borrarDatos: false });
    almacen.marcarEnRevision(b, { motivo: 'HTTP_400' });
    ahora += 10_000;

    assert.deepEqual(almacen.purgar({ datosAntesDe: ahora, registrosAntesDe: 0 }), { datos: 1, registros: 0 });
    assert.equal(almacen.leerFila(a), null);
    assert.deepEqual(almacen.leerFila(b), FILA);
    assert.deepEqual(almacen.leerFila(c), FILA);

    assert.deepEqual(almacen.purgar({ datosAntesDe: 0, registrosAntesDe: ahora }), { datos: 0, registros: 1 });
    assert.deepEqual(almacen.resumen(), { PENDIENTE: 1, GUARDADO: 0, EN_REVISION: 1 });
  });
});
