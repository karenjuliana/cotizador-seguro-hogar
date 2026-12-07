/**
 * Cifrado de los datos personales que el servidor guarda mientras un lead está pendiente de entregarse
 * a Marketing Cloud (cola de pendientes en SQLite).
 *
 * - AES-256-GCM: cifra y además autentica. Si alguien altera el dato guardado, descifrar falla (no
 *   devuelve basura). Cada valor lleva su propio vector de inicialización aleatorio.
 * - El dato queda atado a su `idCotizacion` (datos asociados, AAD): no se puede copiar el cifrado de una
 *   fila a otra.
 * - De la llave maestra (`OUTBOX_ENCRYPTION_KEY`, 32 bytes) se derivan con HKDF dos llaves distintas:
 *   una para cifrar y otra para la «huella» de idempotencia. Así cada llave sirve para una sola cosa.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';
const ALGORITMO = 'aes-256-gcm';

/**
 * @param {Buffer} llaveMaestra 32 bytes
 */
export function crearCifrador(llaveMaestra) {
  if (!Buffer.isBuffer(llaveMaestra) || llaveMaestra.length !== 32) {
    throw new TypeError('crearCifrador: la llave debe tener 32 bytes');
  }
  const derivar = (uso) => Buffer.from(hkdfSync('sha256', llaveMaestra, Buffer.alloc(0), uso, 32));
  const llaveCifrado = derivar('cotizador-hogar/cola/aes-256-gcm');
  const llaveHuella = derivar('cotizador-hogar/idempotencia/hmac-sha256');

  return Object.freeze({
    /**
     * @param {unknown} objeto se guarda como JSON
     * @param {string} contexto p. ej. el idCotizacion
     * @returns {string} `v1.<iv>.<etiqueta>.<cifrado>` en base64url
     */
    cifrar(objeto, contexto) {
      const iv = randomBytes(12);
      const cifrador = createCipheriv(ALGORITMO, llaveCifrado, iv);
      cifrador.setAAD(Buffer.from(contexto, 'utf8'));
      const cifrado = Buffer.concat([cifrador.update(JSON.stringify(objeto), 'utf8'), cifrador.final()]);
      return [VERSION, iv, cifrador.getAuthTag(), cifrado].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
    },

    /**
     * @param {string} texto lo que devolvió `cifrar`
     * @param {string} contexto el mismo usado al cifrar
     * @throws {Error} si el dato fue alterado, la llave no es la misma o el contexto no coincide
     */
    descifrar(texto, contexto) {
      const partes = typeof texto === 'string' ? texto.split('.') : [];
      if (partes.length !== 4 || partes[0] !== VERSION) throw new Error('descifrar: formato desconocido');
      const [, iv, etiqueta, cifrado] = partes.map((p) => Buffer.from(p, 'base64url'));
      const descifrador = createDecipheriv(ALGORITMO, llaveCifrado, iv);
      descifrador.setAAD(Buffer.from(contexto, 'utf8'));
      descifrador.setAuthTag(etiqueta);
      const claro = Buffer.concat([descifrador.update(cifrado), descifrador.final()]);
      return JSON.parse(claro.toString('utf8'));
    },

    /**
     * Huella (HMAC-SHA256) de un objeto: sirve para saber si una petición repetida trae los mismos datos
     * sin guardar los datos. Con llave, para que no se pueda adivinar el contenido probando valores.
     * @param {unknown} objeto
     * @returns {string}
     */
    huella(objeto) {
      return createHmac('sha256', llaveHuella).update(JSON.stringify(objeto)).digest('base64url');
    },
  });
}
