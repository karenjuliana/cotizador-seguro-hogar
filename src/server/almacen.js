/**
 * Almacén local del servidor (SQLite incluido en Node: `node:sqlite`). Una tabla, `cotizaciones`, que sirve
 * para dos cosas:
 *
 *  1. IDEMPOTENCIA: cada envío del formulario trae una `Idempotency-Key`. Se guarda la clave, una huella de
 *     los datos (HMAC, no los datos) y la respuesta que se dio. Si la misma clave vuelve (doble clic,
 *     reintento tras un corte de red), se responde lo mismo sin volver a llamar a Marketing Cloud.
 *
 *  2. COLA DE PENDIENTES (outbox): el lead se guarda aquí, CIFRADO, ANTES de llamar a Marketing Cloud.
 *     Si la llamada falla, o el proceso se cae a mitad de camino, el lead sigue aquí y un proceso lo
 *     reenvía. Así ningún lead se pierde.
 *
 *  3. PAGO: si el lead quedó guardado, se anota el resultado del pago (`estado_pago`, `url_pago`) y la
 *     fila con el nuevo `EstadoPago` que hay que enviar a la Data Extension. Si esa actualización no se
 *     pudo enviar (`pago_por_sincronizar = 1`), la misma cola la reenvía.
 *
 * Datos personales (siempre cifrados): se conservan mientras hacen falta —lead sin entregar, pago sin
 * terminar (para poder reintentarlo sin volver a llenar el formulario) o actualización del pago sin
 * enviar— y se borran al generarse el enlace de pago; como red de seguridad, la purga de la cola los
 * borra 24 h después de la última actualización.
 *
 * Estados de un lead:
 *   PENDIENTE   → aún no está en la Data Extension (en proceso o en la cola).
 *   GUARDADO    → la Data Extension lo confirmó.
 *   EN_REVISION → la Data Extension lo rechazó (400): necesita revisión manual; se conservan sus datos cifrados.
 *
 * Lo que se guarda sin cifrar NO es dato personal: ids, estados, huella, respuesta enviada al navegador
 * (código, idCotizacion y resultado del pago), enlace de pago, intentos de la entrega en curso, último
 * motivo de fallo y fechas.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const ESTADOS_LEAD = Object.freeze({
  PENDIENTE: 'PENDIENTE',
  GUARDADO: 'GUARDADO',
  EN_REVISION: 'EN_REVISION',
});

/** Lo que la cola tiene que enviar a la Data Extension. */
export const TAREAS_COLA = Object.freeze({
  /** El lead aún no está en la Data Extension. */
  ENTREGAR_LEAD: 'ENTREGAR_LEAD',
  /** El lead ya está; falta enviar la fila con su nuevo `EstadoPago`. */
  ACTUALIZAR_PAGO: 'ACTUALIZAR_PAGO',
});

const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS cotizaciones (
    id_cotizacion      TEXT PRIMARY KEY,
    clave_idempotencia TEXT NOT NULL UNIQUE,
    huella             TEXT NOT NULL,
    estado             TEXT NOT NULL CHECK (estado IN ('PENDIENTE', 'GUARDADO', 'EN_REVISION')),
    datos_cifrados     TEXT,
    respuesta          TEXT,
    intentos           INTEGER NOT NULL DEFAULT 0,
    proximo_intento    INTEGER,
    ultimo_motivo      TEXT,
    creado             INTEGER NOT NULL,
    actualizado        INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS cotizaciones_pendientes ON cotizaciones (estado, proximo_intento);
`;

/**
 * Columnas del pago. Se agregan con ALTER TABLE si faltan: así una base creada antes de conectar el pago
 * se actualiza sola al arrancar, sin perder sus leads pendientes.
 */
const COLUMNAS_PAGO = Object.freeze([
  ['estado_pago', "TEXT CHECK (estado_pago IN ('PENDIENTE', 'ENLACE_GENERADO', 'RECHAZADO', 'ERROR_PASARELA'))"],
  ['url_pago', 'TEXT'],
  ['pago_por_sincronizar', 'INTEGER NOT NULL DEFAULT 0'],
]);

function migrar(db) {
  const existentes = new Set(db.prepare('PRAGMA table_info(cotizaciones)').all().map((c) => c.name));
  for (const [nombre, definicion] of COLUMNAS_PAGO) {
    if (!existentes.has(nombre)) db.exec(`ALTER TABLE cotizaciones ADD COLUMN ${nombre} ${definicion}`);
  }
}

/**
 * @typedef {{ http: number, cuerpo: Record<string, unknown> }} RespuestaGuardada
 * @typedef {{ idCotizacion: string, huella: string, estado: string, respuesta: RespuestaGuardada | null,
 *             estadoPago: string | null, urlPago: string | null }} RegistroCotizacion
 * @typedef {{ idCotizacion: string, estado: string, estadoPago: string | null, urlPago: string | null,
 *             pagoPorSincronizar: boolean }} EstadoCotizacion
 */

/**
 * @param {object} opciones
 * @param {string} opciones.ruta archivo SQLite, o ':memory:' en pruebas
 * @param {ReturnType<typeof import('./cifrado.js').crearCifrador>} opciones.cifrador
 * @param {() => number} [opciones.reloj] milisegundos actuales
 */
export function abrirAlmacen({ ruta, cifrador, reloj = Date.now }) {
  if (ruta !== ':memory:') mkdirSync(path.dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(ESQUEMA);
  migrar(db);

  const sql = {
    porClave: db.prepare(
      'SELECT id_cotizacion, huella, estado, respuesta, estado_pago, url_pago FROM cotizaciones WHERE clave_idempotencia = ?',
    ),
    porId: db.prepare(
      'SELECT id_cotizacion, estado, estado_pago, url_pago, pago_por_sincronizar FROM cotizaciones WHERE id_cotizacion = ?',
    ),
    insertar: db.prepare(
      `INSERT INTO cotizaciones
         (id_cotizacion, clave_idempotencia, huella, estado, datos_cifrados, intentos, proximo_intento, creado, actualizado)
       VALUES (?, ?, ?, 'PENDIENTE', ?, 0, ?, ?, ?)`,
    ),
    guardado: db.prepare(
      `UPDATE cotizaciones
          SET estado = 'GUARDADO', respuesta = COALESCE(?, respuesta), intentos = intentos + 1,
              proximo_intento = NULL, ultimo_motivo = NULL, actualizado = ?,
              datos_cifrados = CASE WHEN ? THEN NULL ELSE datos_cifrados END
        WHERE id_cotizacion = ?`,
    ),
    enRevision: db.prepare(
      `UPDATE cotizaciones
          SET estado = 'EN_REVISION', respuesta = COALESCE(?, respuesta), intentos = intentos + 1,
              proximo_intento = NULL, ultimo_motivo = ?, actualizado = ?
        WHERE id_cotizacion = ?`,
    ),
    pendiente: db.prepare(
      `UPDATE cotizaciones
          SET estado = 'PENDIENTE', respuesta = COALESCE(?, respuesta), intentos = intentos + 1,
              proximo_intento = ?, ultimo_motivo = ?, actualizado = ?
        WHERE id_cotizacion = ?`,
    ),
    respuesta: db.prepare('UPDATE cotizaciones SET respuesta = ?, actualizado = ? WHERE id_cotizacion = ?'),
    pago: db.prepare(
      `UPDATE cotizaciones
          SET estado_pago = ?, url_pago = ?, datos_cifrados = ?, pago_por_sincronizar = 1, intentos = 0,
              proximo_intento = ?, ultimo_motivo = NULL, actualizado = ?
        WHERE id_cotizacion = ? AND estado = 'GUARDADO'`,
    ),
    pagoSincronizado: db.prepare(
      `UPDATE cotizaciones
          SET pago_por_sincronizar = 0, intentos = intentos + 1, proximo_intento = NULL, ultimo_motivo = ?,
              actualizado = ?, datos_cifrados = CASE WHEN ? THEN NULL ELSE datos_cifrados END
        WHERE id_cotizacion = ?`,
    ),
    pagoPendiente: db.prepare(
      `UPDATE cotizaciones
          SET intentos = intentos + 1, proximo_intento = ?, ultimo_motivo = ?, actualizado = ?
        WHERE id_cotizacion = ? AND pago_por_sincronizar = 1`,
    ),
    vencidos: db.prepare(
      `SELECT id_cotizacion, estado, intentos FROM cotizaciones
        WHERE (estado = 'PENDIENTE' OR (estado = 'GUARDADO' AND pago_por_sincronizar = 1))
          AND proximo_intento <= ?
        ORDER BY proximo_intento LIMIT ?`,
    ),
    reprogramar: db.prepare('UPDATE cotizaciones SET proximo_intento = ? WHERE id_cotizacion = ?'),
    datos: db.prepare('SELECT datos_cifrados FROM cotizaciones WHERE id_cotizacion = ?'),
    borrarDatos: db.prepare('UPDATE cotizaciones SET datos_cifrados = NULL WHERE id_cotizacion = ?'),
    purgarDatos: db.prepare(
      `UPDATE cotizaciones SET datos_cifrados = NULL
        WHERE estado = 'GUARDADO' AND pago_por_sincronizar = 0 AND datos_cifrados IS NOT NULL AND actualizado < ?`,
    ),
    purgarRegistros: db.prepare(
      "DELETE FROM cotizaciones WHERE estado = 'GUARDADO' AND pago_por_sincronizar = 0 AND actualizado < ?",
    ),
    resumen: db.prepare('SELECT estado, COUNT(*) AS total FROM cotizaciones GROUP BY estado'),
  };

  const json = (valor) => (valor === undefined || valor === null ? null : JSON.stringify(valor));

  return Object.freeze({
    /** @returns {RegistroCotizacion | null} */
    buscarPorClave(clave) {
      const fila = sql.porClave.get(clave);
      if (!fila) return null;
      return {
        idCotizacion: fila.id_cotizacion,
        huella: fila.huella,
        estado: fila.estado,
        respuesta: fila.respuesta ? JSON.parse(fila.respuesta) : null,
        estadoPago: fila.estado_pago,
        urlPago: fila.url_pago,
      };
    },

    /** Estado de una cotización por su id (para reintentar el pago). @returns {EstadoCotizacion | null} */
    buscarPorId(idCotizacion) {
      const fila = sql.porId.get(idCotizacion);
      if (!fila) return null;
      return {
        idCotizacion: fila.id_cotizacion,
        estado: fila.estado,
        estadoPago: fila.estado_pago,
        urlPago: fila.url_pago,
        pagoPorSincronizar: fila.pago_por_sincronizar === 1,
      };
    },

    /**
     * Guarda un lead nuevo, cifrado, en estado PENDIENTE.
     * `reservadoHasta`: la cola no lo toca antes de ese momento (la petición lo está entregando).
     */
    registrar({ idCotizacion, clave, huella, fila, reservadoHasta }) {
      const ahora = reloj();
      sql.insertar.run(idCotizacion, clave, huella, cifrador.cifrar(fila, idCotizacion), reservadoHasta, ahora, ahora);
    },

    /**
     * Marketing Cloud confirmó el lead. Por defecto se borran sus datos personales de aquí; la petición
     * los conserva (`borrarDatos: false`) porque aún falta el pago.
     */
    marcarGuardado(idCotizacion, { respuesta, borrarDatos = true } = {}) {
      sql.guardado.run(json(respuesta), reloj(), borrarDatos ? 1 : 0, idCotizacion);
    },

    /** Respuesta final que se dio al navegador (para responder lo mismo si el envío se repite). */
    guardarRespuesta(idCotizacion, respuesta) {
      sql.respuesta.run(json(respuesta), reloj(), idCotizacion);
    },

    /**
     * Anota el resultado del pago y la fila (cifrada) con el nuevo `EstadoPago`, que queda por enviar a
     * la Data Extension. `reservadoHasta`: la cola no la toca antes (la petición la está enviando).
     * Solo aplica a leads GUARDADOS. @returns {boolean} si se anotó
     */
    registrarPago(idCotizacion, { estadoPago, urlPago = null, fila, reservadoHasta }) {
      const cifrada = cifrador.cifrar(fila, idCotizacion);
      return Number(sql.pago.run(estadoPago, urlPago, cifrada, reservadoHasta, reloj(), idCotizacion).changes) === 1;
    },

    /**
     * La Data Extension ya tiene el `EstadoPago` (o lo rechazó: `motivo`, y no se insiste).
     * `borrarDatos`: true cuando el pago terminó (enlace generado) y ya no hacen falta los datos.
     */
    marcarPagoSincronizado(idCotizacion, { borrarDatos, motivo = null }) {
      sql.pagoSincronizado.run(motivo, reloj(), borrarDatos ? 1 : 0, idCotizacion);
    },

    /** La actualización del `EstadoPago` no se pudo enviar: la cola la reintenta en `proximoIntento`. */
    marcarPagoPendiente(idCotizacion, { motivo, proximoIntento }) {
      sql.pagoPendiente.run(proximoIntento, motivo, reloj(), idCotizacion);
    },

    /** Marketing Cloud lo rechazó: queda para revisión manual (con sus datos cifrados). */
    marcarEnRevision(idCotizacion, { respuesta, motivo }) {
      sql.enRevision.run(json(respuesta), motivo, reloj(), idCotizacion);
    },

    /** No se pudo entregar: queda en la cola para reintentar en `proximoIntento`. */
    marcarPendiente(idCotizacion, { respuesta, motivo, proximoIntento }) {
      sql.pendiente.run(json(respuesta), proximoIntento, motivo, reloj(), idCotizacion);
    },

    /**
     * Toma los pendientes cuyo turno ya llegó (leads sin entregar y actualizaciones del pago sin enviar)
     * y los reserva por `reservaMs` (para que otra vuelta de la cola no los tome mientras se entregan).
     * @returns {{ idCotizacion: string, intentos: number, tarea: string }[]}
     */
    reservarPendientes({ limite, reservaMs }) {
      const ahora = reloj();
      db.exec('BEGIN IMMEDIATE');
      try {
        const lote = sql.vencidos.all(ahora, limite);
        for (const { id_cotizacion: id } of lote) sql.reprogramar.run(ahora + reservaMs, id);
        db.exec('COMMIT');
        return lote.map((f) => ({
          idCotizacion: f.id_cotizacion,
          intentos: f.intentos,
          tarea: f.estado === 'PENDIENTE' ? TAREAS_COLA.ENTREGAR_LEAD : TAREAS_COLA.ACTUALIZAR_PAGO,
        }));
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    /** Devuelve pendientes reservados a la cola sin contar un intento (p. ej. si la DE está caída). */
    reprogramar(ids, proximoIntento) {
      for (const id of ids) sql.reprogramar.run(proximoIntento, id);
    },

    /** Fila de la Data Extension descifrada, o null si ya no se guardan sus datos. @throws si fue alterada */
    leerFila(idCotizacion) {
      const fila = sql.datos.get(idCotizacion);
      return fila?.datos_cifrados ? cifrador.descifrar(fila.datos_cifrados, idCotizacion) : null;
    },

    borrarDatos(idCotizacion) {
      sql.borrarDatos.run(idCotizacion);
    },

    /**
     * Limpieza: borra los datos de los leads entregados hace más de `datosAntesDe` (p. ej. un pago
     * rechazado que nadie reintentó) y los registros de idempotencia de leads entregados hace más de
     * `registrosAntesDe`. Nunca toca pendientes, leads en revisión ni actualizaciones del pago sin enviar.
     */
    purgar({ datosAntesDe, registrosAntesDe }) {
      return {
        datos: Number(sql.purgarDatos.run(datosAntesDe).changes),
        registros: Number(sql.purgarRegistros.run(registrosAntesDe).changes),
      };
    },

    /** Cuántos leads hay en cada estado (sin datos personales). */
    resumen() {
      const salida = { PENDIENTE: 0, GUARDADO: 0, EN_REVISION: 0 };
      for (const { estado, total } of sql.resumen.all()) salida[estado] = Number(total);
      return salida;
    },

    cerrar() {
      db.close();
    },
  });
}
