/**
 * Pruebas del cifrado y del almacén local (idempotencia + cola de pendientes + estado del pago en SQLite).
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { crearCifrador } from '../../src/server/cifrado.js';
import { abrirAlmacen, ESTADOS_LEAD, TAREAS_COLA } from '../../src/server/almacen.js';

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
    assert.deepEqual(almacen.buscarPorClave(`clave-${ID}`), {
      idCotizacion: ID,
      huella: 'h',
      estado: 'PENDIENTE',
      respuesta: null,
      estadoPago: null,
      urlPago: null,
    });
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
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 0, tarea: TAREAS_COLA.ENTREGAR_LEAD }]);
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [], 'ya está reservado');

    almacen.marcarPendiente(ID, { motivo: 'HTTP_503', proximoIntento: ahora + 10_000 });
    ahora += 10_000;
    assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 1, tarea: TAREAS_COLA.ENTREGAR_LEAD }]);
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

  describe('estado del pago', () => {
    const FILA_PAGADA = Object.freeze({ keys: FILA.keys, values: { ...FILA.values, EstadoPago: 'ENLACE_GENERADO' } });
    const FILA_RECHAZADA = Object.freeze({ keys: FILA.keys, values: { ...FILA.values, EstadoPago: 'RECHAZADO' } });
    const URL_PAGO = 'http://localhost:3001/checkout/abc123';

    /** Lead guardado en la DE con sus datos conservados (como lo deja la petición antes de pagar). */
    const guardado = (id = ID) => {
      registrar(id);
      almacen.marcarGuardado(id, { borrarDatos: false });
    };

    it('registrarPago anota estado, enlace y la fila nueva (cifrada), y la deja por enviar a la DE', () => {
      guardado();
      assert.equal(almacen.registrarPago(ID, { estadoPago: 'ENLACE_GENERADO', urlPago: URL_PAGO, fila: FILA_PAGADA, reservadoHasta: ahora + 1000 }), true);
      assert.deepEqual(almacen.buscarPorId(ID), {
        idCotizacion: ID,
        estado: 'GUARDADO',
        estadoPago: 'ENLACE_GENERADO',
        urlPago: URL_PAGO,
        pagoPorSincronizar: true,
      });
      assert.deepEqual(almacen.leerFila(ID), FILA_PAGADA);
      const porClave = almacen.buscarPorClave(`clave-${ID}`);
      assert.equal(porClave.estadoPago, 'ENLACE_GENERADO');
      assert.equal(porClave.urlPago, URL_PAGO);
    });

    it('solo aplica a leads GUARDADOS (un pendiente o en revisión no se paga)', () => {
      registrar();
      assert.equal(almacen.registrarPago(ID, { estadoPago: 'RECHAZADO', fila: FILA_RECHAZADA, reservadoHasta: ahora }), false);
      assert.equal(almacen.buscarPorId(ID).estadoPago, null);
      assert.equal(almacen.buscarPorId('no-existe'), null);
    });

    it('con el enlace generado y la DE al día, se borran los datos personales', () => {
      guardado();
      almacen.registrarPago(ID, { estadoPago: 'ENLACE_GENERADO', urlPago: URL_PAGO, fila: FILA_PAGADA, reservadoHasta: ahora });
      almacen.marcarPagoSincronizado(ID, { borrarDatos: true });
      assert.equal(almacen.leerFila(ID), null);
      assert.equal(almacen.buscarPorId(ID).pagoPorSincronizar, false);
      assert.equal(almacen.buscarPorId(ID).urlPago, URL_PAGO, 'el enlace se conserva para responder un reintento');
    });

    it('con el pago rechazado se conservan los datos (cifrados) para reintentar el pago', () => {
      guardado();
      almacen.registrarPago(ID, { estadoPago: 'RECHAZADO', fila: FILA_RECHAZADA, reservadoHasta: ahora });
      almacen.marcarPagoSincronizado(ID, { borrarDatos: false });
      assert.deepEqual(almacen.leerFila(ID), FILA_RECHAZADA);
    });

    it('una actualización de EstadoPago sin enviar la toma la cola (ACTUALIZAR_PAGO) cuando llega su turno', () => {
      guardado();
      almacen.registrarPago(ID, { estadoPago: 'RECHAZADO', fila: FILA_RECHAZADA, reservadoHasta: ahora + 1000 });
      assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [], 'la petición la está enviando');

      almacen.marcarPagoPendiente(ID, { motivo: 'HTTP_503', proximoIntento: ahora + 10_000 });
      ahora += 10_000;
      assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 1, tarea: TAREAS_COLA.ACTUALIZAR_PAGO }]);

      almacen.marcarPagoSincronizado(ID, { borrarDatos: false });
      ahora += 10_000;
      assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [], 'ya está al día');
    });

    it('la purga no borra los datos de una actualización de EstadoPago que aún no se envía', () => {
      guardado();
      almacen.registrarPago(ID, { estadoPago: 'RECHAZADO', fila: FILA_RECHAZADA, reservadoHasta: ahora });
      ahora += 10_000;
      assert.deepEqual(almacen.purgar({ datosAntesDe: ahora, registrosAntesDe: ahora }), { datos: 0, registros: 0 });
      assert.deepEqual(almacen.leerFila(ID), FILA_RECHAZADA);

      almacen.marcarPagoSincronizado(ID, { borrarDatos: false });
      ahora += 10_000;
      assert.deepEqual(almacen.purgar({ datosAntesDe: ahora, registrosAntesDe: 0 }), { datos: 1, registros: 0 }, 'un pago rechazado que nadie reintentó se purga');
    });

    it('una base creada antes de conectar el pago se actualiza sola, sin perder sus pendientes', () => {
      almacen.cerrar();
      const rutaVieja = path.join(carpeta, 'vieja.db');
      const vieja = new DatabaseSync(rutaVieja);
      // Esquema de la versión anterior (sin columnas de pago), con un lead pendiente.
      vieja.exec(`CREATE TABLE cotizaciones (
        id_cotizacion TEXT PRIMARY KEY, clave_idempotencia TEXT NOT NULL UNIQUE, huella TEXT NOT NULL,
        estado TEXT NOT NULL CHECK (estado IN ('PENDIENTE', 'GUARDADO', 'EN_REVISION')), datos_cifrados TEXT,
        respuesta TEXT, intentos INTEGER NOT NULL DEFAULT 0, proximo_intento INTEGER, ultimo_motivo TEXT,
        creado INTEGER NOT NULL, actualizado INTEGER NOT NULL) STRICT`);
      vieja
        .prepare(`INSERT INTO cotizaciones (id_cotizacion, clave_idempotencia, huella, estado, datos_cifrados, proximo_intento, creado, actualizado)
                  VALUES (?, 'clave-vieja', 'h', 'PENDIENTE', ?, 0, 0, 0)`)
        .run(ID, crearCifrador(LLAVE).cifrar(FILA, ID));
      vieja.close();

      almacen = abrirAlmacen({ ruta: rutaVieja, cifrador: crearCifrador(LLAVE), reloj: () => ahora });
      assert.deepEqual(almacen.leerFila(ID), FILA);
      assert.equal(almacen.buscarPorId(ID).estadoPago, null);
      assert.deepEqual(almacen.reservarPendientes({ limite: 10, reservaMs: 5000 }), [{ idCotizacion: ID, intentos: 0, tarea: TAREAS_COLA.ENTREGAR_LEAD }]);
    });
  });
});
