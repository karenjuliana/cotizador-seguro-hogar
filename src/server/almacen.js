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
 *     reenvía. Así ningún lead se pierde. Al entregarse, sus datos personales se borran de aquí.
 *
 * Estados de un lead:
 *   PENDIENTE   → aún no está en la Data Extension (en proceso o en la cola).
 *   GUARDADO    → la Data Extension lo confirmó.
 *   EN_REVISION → la Data Extension lo rechazó (400): necesita revisión manual; se conservan sus datos cifrados.
 *
 * Lo que se guarda sin cifrar NO es dato personal: ids, estado, huella, respuesta enviada al navegador
 * (código e idCotizacion), número de intentos, último motivo de fallo y fechas.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const ESTADOS_LEAD = Object.freeze({
  PENDIENTE: 'PENDIENTE',
  GUARDADO: 'GUARDADO',
  EN_REVISION: 'EN_REVISION',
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
 * @typedef {{ http: number, cuerpo: Record<string, unknown> }} RespuestaGuardada
 * @typedef {{ idCotizacion: string, huella: string, estado: string, respuesta: RespuestaGuardada | null }} RegistroCotizacion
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

  const sql = {
    porClave: db.prepare(
      'SELECT id_cotizacion, huella, estado, respuesta FROM cotizaciones WHERE clave_idempotencia = ?',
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
    vencidos: db.prepare(
      `SELECT id_cotizacion, intentos FROM cotizaciones
        WHERE estado = 'PENDIENTE' AND proximo_intento <= ?
        ORDER BY proximo_intento LIMIT ?`,
    ),
    reprogramar: db.prepare('UPDATE cotizaciones SET proximo_intento = ? WHERE id_cotizacion = ?'),
    datos: db.prepare('SELECT datos_cifrados FROM cotizaciones WHERE id_cotizacion = ?'),
    borrarDatos: db.prepare('UPDATE cotizaciones SET datos_cifrados = NULL WHERE id_cotizacion = ?'),
    purgarDatos: db.prepare(
      `UPDATE cotizaciones SET datos_cifrados = NULL
        WHERE estado = 'GUARDADO' AND datos_cifrados IS NOT NULL AND actualizado < ?`,
    ),
    purgarRegistros: db.prepare("DELETE FROM cotizaciones WHERE estado = 'GUARDADO' AND actualizado < ?"),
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

    /** Marketing Cloud confirmó el lead. Por defecto se borran sus datos personales de aquí. */
    marcarGuardado(idCotizacion, { respuesta, borrarDatos = true } = {}) {
      sql.guardado.run(json(respuesta), reloj(), borrarDatos ? 1 : 0, idCotizacion);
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
     * Toma los pendientes cuyo turno ya llegó y los reserva por `reservaMs` (para que otra vuelta de la
     * cola no los tome mientras se entregan).
     * @returns {{ idCotizacion: string, intentos: number }[]}
     */
    reservarPendientes({ limite, reservaMs }) {
      const ahora = reloj();
      db.exec('BEGIN IMMEDIATE');
      try {
        const lote = sql.vencidos.all(ahora, limite);
        for (const { id_cotizacion: id } of lote) sql.reprogramar.run(ahora + reservaMs, id);
        db.exec('COMMIT');
        return lote.map((f) => ({ idCotizacion: f.id_cotizacion, intentos: f.intentos }));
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
     * Limpieza: borra los datos de los leads entregados hace más de `datosAntesDe` (red de seguridad) y
     * los registros de idempotencia de leads entregados hace más de `registrosAntesDe`.
     * Nunca toca pendientes ni leads en revisión.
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
