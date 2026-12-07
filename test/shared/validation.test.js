import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  CAMPOS,
  ERROR_SOLICITUD,
  NOMBRES_CAMPOS,
  TIPOS_DOCUMENTO_CON_LETRAS,
  VALOR_INMUEBLE_MAX,
  VALOR_INMUEBLE_MIN,
  documentoAdmiteLetras,
  validarCampo,
  validarCotizacion,
} from '../../src/shared/validation.js';

/** Cotización válida de referencia (datos ficticios). */
const BASE = Object.freeze({
  nombres: 'Ana María',
  apellidos: 'Pérez Gómez',
  tipoDocumento: 'CC',
  numeroDocumento: '1010101010',
  correo: 'ana@correo.com',
  celular: '3001234567',
  ciudad: 'Medellín',
  valorInmueble: 250_000_000,
  autorizacionDatos: true,
  marca: 'seguros-bolivar',
  utmSource: 'facebook',
  utmMedium: 'cpc',
  utmCampaign: 'hogar_diciembre-2026',
});

/** Valida BASE con algunos campos cambiados (`undefined` = quitar el campo). */
function validarCon(cambios) {
  const entrada = { ...BASE, ...cambios };
  for (const [clave, valor] of Object.entries(cambios)) if (valor === undefined) delete entrada[clave];
  return validarCotizacion(entrada);
}

/** Afirma que el resultado es inválido solo por `campo`, con el código esperado. */
function assertErrorEn(resultado, campo, codigo) {
  assert.equal(resultado.valido, false, `se esperaba error en ${campo}`);
  assert.equal(resultado.datos, null);
  assert.deepEqual(Object.keys(resultado.errores), [campo]);
  assert.equal(resultado.errores[campo].codigo, codigo);
  assert.equal(typeof resultado.errores[campo].mensaje, 'string');
  assert.ok(resultado.errores[campo].mensaje.length > 0);
}

describe('validarCotizacion · caso válido', () => {
  it('acepta una cotización completa y devuelve los datos normalizados', () => {
    const r = validarCotizacion(BASE);
    assert.equal(r.valido, true);
    assert.deepEqual(r.errores, {});
    assert.deepEqual(r.datos, { ...BASE });
    assert.deepEqual(r.descartados, []);
  });

  it('los UTM son opcionales y quedan como texto vacío', () => {
    const r = validarCon({ utmSource: undefined, utmMedium: '', utmCampaign: null });
    assert.equal(r.valido, true);
    assert.equal(r.datos.utmSource, '');
    assert.equal(r.datos.utmMedium, '');
    assert.equal(r.datos.utmCampaign, '');
  });

  it('normaliza lo que escribe la persona', () => {
    const r = validarCon({
      nombres: '  ana    maría ',
      apellidos: 'Pérez', // «é» descompuesta (NFD) → se guarda compuesta (NFC)
      tipoDocumento: ' ce ',
      numeroDocumento: '1.010.101.010',
      correo: '  Ana.Perez+Hogar@Correo.COM.co ',
      celular: '+57 (300) 123-4567',
      ciudad: 'MEDELLIN',
      valorInmueble: '$ 250.000.000',
      marca: 'JELPIT',
    });
    assert.equal(r.valido, true, JSON.stringify(r.errores));
    assert.equal(r.datos.nombres, 'ana maría');
    assert.equal(r.datos.apellidos, 'Pérez');
    assert.equal(r.datos.apellidos.length, 5);
    assert.equal(r.datos.tipoDocumento, 'CE');
    assert.equal(r.datos.numeroDocumento, '1010101010');
    assert.equal(r.datos.correo, 'ana.perez+hogar@correo.com.co');
    assert.equal(r.datos.celular, '3001234567');
    assert.equal(r.datos.ciudad, 'Medellín');
    assert.equal(r.datos.valorInmueble, 250_000_000);
    assert.equal(r.datos.marca, 'jelpit');
  });

  it('acepta letras de nombres con tildes, ñ y diéresis', () => {
    assert.equal(validarCon({ nombres: 'Begoña Ángela', apellidos: 'Güiza Muñoz' }).valido, true);
  });

  it('conserva los ceros a la izquierda del documento (es texto, no número)', () => {
    assert.equal(validarCon({ numeroDocumento: '000123456' }).datos.numeroDocumento, '000123456');
  });

  it('acepta la ciudad por su código DANE y devuelve el nombre oficial', () => {
    assert.equal(validarCon({ ciudad: '11001' }).datos.ciudad, 'Bogotá D.C.');
    assert.equal(validarCon({ ciudad: 'bogota' }).datos.ciudad, 'Bogotá D.C.');
  });

  it('es idempotente: validar los datos ya normalizados da lo mismo', () => {
    const primera = validarCon({ nombres: ' ana  maría ', valorInmueble: '250.000.000', celular: '300 123 4567' });
    const segunda = validarCotizacion(primera.datos);
    assert.equal(segunda.valido, true);
    assert.deepEqual(segunda.datos, primera.datos);
  });

  it('no modifica el objeto recibido', () => {
    const entrada = { ...BASE, nombres: '  Ana  ' };
    const copia = structuredClone(entrada);
    validarCotizacion(entrada);
    assert.deepEqual(entrada, copia);
  });
});

describe('validarCotizacion · campos obligatorios', () => {
  const obligatorios = NOMBRES_CAMPOS.filter((c) => CAMPOS[c].obligatorio);

  it('los 9 campos visibles y la marca son obligatorios; los UTM no', () => {
    assert.deepEqual(obligatorios, [
      'nombres',
      'apellidos',
      'tipoDocumento',
      'numeroDocumento',
      'correo',
      'celular',
      'ciudad',
      'valorInmueble',
      'autorizacionDatos',
      'marca',
    ]);
  });

  for (const campo of obligatorios) {
    it(`${campo}: ausente → REQUERIDO`, () => assertErrorEn(validarCon({ [campo]: undefined }), campo, 'REQUERIDO'));
    if (campo !== 'autorizacionDatos') {
      it(`${campo}: solo espacios → REQUERIDO`, () => assertErrorEn(validarCon({ [campo]: '   ' }), campo, 'REQUERIDO'));
    }
  }

  it('un formulario vacío marca todos los obligatorios', () => {
    const r = validarCotizacion({});
    assert.equal(r.valido, false);
    assert.deepEqual(Object.keys(r.errores).sort(), [...obligatorios].sort());
  });
});

describe('validarCotizacion · reglas de cada campo', () => {
  describe('nombres y apellidos: solo letras y espacios', () => {
    for (const campo of ['nombres', 'apellidos']) {
      for (const valor of ['Ana2', 'Ana-María', "D'Angelo", 'Ana.', 'Ana_María', 'Ana​María', 'Ana\u0000']) {
        it(`${campo}: ${JSON.stringify(valor)} → FORMATO`, () => assertErrorEn(validarCon({ [campo]: valor }), campo, 'FORMATO'));
      }
      it(`${campo}: más de 100 caracteres → LONGITUD`, () =>
        assertErrorEn(validarCon({ [campo]: 'a'.repeat(101) }), campo, 'LONGITUD'));
      it(`${campo}: 100 caracteres → válido`, () => assert.equal(validarCon({ [campo]: 'a'.repeat(100) }).valido, true));
      it(`${campo}: número en vez de texto → TIPO`, () => assertErrorEn(validarCon({ [campo]: 123 }), campo, 'TIPO'));
    }
  });

  describe('tipoDocumento: CC, CE o PA', () => {
    for (const valor of ['CC', 'CE', 'PA']) {
      it(`${valor} → válido`, () => assert.equal(validarCon({ tipoDocumento: valor }).valido, true));
    }
    for (const valor of ['TI', 'NIT', 'C', 'CCC', 'C C']) {
      it(`${JSON.stringify(valor)} → NO_PERMITIDO`, () =>
        assertErrorEn(validarCon({ tipoDocumento: valor }), 'tipoDocumento', 'NO_PERMITIDO'));
    }
  });

  describe('numeroDocumento (CC y CE): entre 6 y 12 dígitos, sin letras', () => {
    it('6 dígitos → válido', () => assert.equal(validarCon({ numeroDocumento: '123456' }).valido, true));
    it('12 dígitos → válido', () => assert.equal(validarCon({ numeroDocumento: '123456789012' }).valido, true));
    for (const tipoDocumento of ['CC', 'CE']) {
      for (const valor of ['12345', '1234567890123', '12a456', 'AB123456', '-123456', '123456,7', '１２３４５６']) {
        it(`${tipoDocumento} ${JSON.stringify(valor)} → FORMATO`, () =>
          assertErrorEn(validarCon({ tipoDocumento, numeroDocumento: valor }), 'numeroDocumento', 'FORMATO'));
      }
    }
    it('el mensaje dice que no lleva letras', () =>
      assert.match(validarCon({ numeroDocumento: 'AB123456' }).errores.numeroDocumento.mensaje, /sin letras/));
    it('número JSON en vez de texto → TIPO', () =>
      assertErrorEn(validarCon({ numeroDocumento: 1010101010 }), 'numeroDocumento', 'TIPO'));
    it('si el tipo de documento falta o no es válido, el número se valida como numérico (la regla más estricta)', () => {
      const sinTipo = validarCon({ tipoDocumento: undefined, numeroDocumento: 'AB123456' });
      assert.equal(sinTipo.errores.numeroDocumento.codigo, 'FORMATO');
      const tipoFalso = validarCon({ tipoDocumento: 'XX', numeroDocumento: 'AB123456' });
      assert.equal(tipoFalso.errores.numeroDocumento.codigo, 'FORMATO');
    });
  });

  describe('numeroDocumento (PA, pasaporte): entre 6 y 12 letras o números', () => {
    const conPasaporte = (numeroDocumento) => validarCon({ tipoDocumento: 'PA', numeroDocumento });

    for (const [valor, normalizado] of [
      ['AB123456', 'AB123456'],
      ['ab123456', 'AB123456'],
      ['AB 123 456', 'AB123456'],
      ['123456', '123456'],
      ['ABCDEF', 'ABCDEF'],
      ['X12345678901', 'X12345678901'],
      ['000123456', '000123456'],
    ]) {
      it(`${JSON.stringify(valor)} → válido, se guarda como ${normalizado}`, () => {
        const r = conPasaporte(valor);
        assert.equal(r.valido, true);
        assert.equal(r.datos.numeroDocumento, normalizado);
      });
    }

    for (const valor of ['AB123', 'AB12345678901', 'AB-123456', 'AÑ123456', 'ÁB123456', 'ßßß123', 'AB_123456', 'ＡＢ123456']) {
      it(`${JSON.stringify(valor)} → FORMATO`, () => assertErrorEn(conPasaporte(valor), 'numeroDocumento', 'FORMATO'));
    }

    it('el mensaje del pasaporte habla de letras o números (no de «sin letras»)', () => {
      const { mensaje } = conPasaporte('AB-12').errores.numeroDocumento;
      assert.match(mensaje, /letras o números/);
      assert.doesNotMatch(mensaje, /sin letras/);
    });

    it('acepta el tipo como lo envía el formulario («pa»)', () =>
      assert.equal(validarCon({ tipoDocumento: 'pa', numeroDocumento: 'ab123456' }).datos.numeroDocumento, 'AB123456'));
  });

  describe('documentoAdmiteLetras', () => {
    it('solo el pasaporte admite letras', () => {
      assert.deepEqual(TIPOS_DOCUMENTO_CON_LETRAS, ['PA']);
      assert.equal(documentoAdmiteLetras('PA'), true);
      assert.equal(documentoAdmiteLetras(' pa '), true);
      for (const tipo of ['CC', 'CE', '', 'XX', undefined, null, ['PA'], { PA: 1 }]) {
        assert.equal(documentoAdmiteLetras(tipo), false, JSON.stringify(tipo));
      }
    });
  });

  describe('correo: formato válido', () => {
    for (const valor of ['ana_perez@correo.com', 'a.b-c@sub.dominio.com.co', 'ana+hogar@correo.co', '1@x.io']) {
      it(`${valor} → válido`, () => assert.equal(validarCon({ correo: valor }).valido, true));
    }
    for (const valor of [
      'ana',
      'ana@',
      '@correo.com',
      'ana.correo.com',
      'ana@correo',
      'ana@@correo.com',
      'ana..perez@correo.com',
      '.ana@correo.com',
      'ana.@correo.com',
      'ana@-correo.com',
      'ana@correo-.com',
      'ana@correo.c',
      'ana@correo.123',
      'ana perez@correo.com',
      'ana@correo.com.',
      'ñandú@correo.com',
      'ana%x@correo.com',
      `${'a'.repeat(65)}@correo.com`,
    ]) {
      it(`${JSON.stringify(valor)} → FORMATO`, () => assertErrorEn(validarCon({ correo: valor }), 'correo', 'FORMATO'));
    }
    it('más de 254 caracteres → LONGITUD', () => {
      const largo = `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.com`;
      assert.ok(largo.length > 254);
      assertErrorEn(validarCon({ correo: largo }), 'correo', 'LONGITUD');
    });
  });

  describe('celular: 10 dígitos que empiezan por 3', () => {
    for (const valor of ['3001234567', '3209876543', '300 123 4567', '+573001234567']) {
      it(`${JSON.stringify(valor)} → válido`, () => assert.equal(validarCon({ celular: valor }).valido, true));
    }
    for (const valor of ['2001234567', '6011234567', '300123456', '30012345678', '300123456a', '573001234567', '+1 3001234567']) {
      it(`${JSON.stringify(valor)} → FORMATO`, () => assertErrorEn(validarCon({ celular: valor }), 'celular', 'FORMATO'));
    }
    it('número JSON en vez de texto → TIPO', () => assertErrorEn(validarCon({ celular: 3001234567 }), 'celular', 'TIPO'));
  });

  describe('ciudad: una de la lista', () => {
    for (const valor of ['Gotham', 'Medellín, Antioquia', '99999', 'Medellínx']) {
      it(`${JSON.stringify(valor)} → NO_PERMITIDO`, () => assertErrorEn(validarCon({ ciudad: valor }), 'ciudad', 'NO_PERMITIDO'));
    }
  });

  describe('valorInmueble: entre 50.000.000 y 3.000.000.000', () => {
    it('límite inferior exacto → válido', () =>
      assert.equal(validarCon({ valorInmueble: VALOR_INMUEBLE_MIN }).datos.valorInmueble, 50_000_000));
    it('límite superior exacto → válido (supera el máximo del tipo Number de SFMC)', () => {
      const r = validarCon({ valorInmueble: VALOR_INMUEBLE_MAX });
      assert.equal(r.datos.valorInmueble, 3_000_000_000);
      assert.ok(r.datos.valorInmueble > 2_147_483_647);
    });
    it('texto «3.000.000.000» → 3000000000', () =>
      assert.equal(validarCon({ valorInmueble: '3.000.000.000' }).datos.valorInmueble, 3_000_000_000));
    for (const valor of [49_999_999, 3_000_000_001, 0, -50_000_000, '49.999.999', '99999999999999999999']) {
      it(`${JSON.stringify(valor)} → RANGO`, () => assertErrorEn(validarCon({ valorInmueble: valor }), 'valorInmueble', 'RANGO'));
    }
    for (const valor of [250_000_000.5, Number.NaN, Number.POSITIVE_INFINITY, '250,000,000', '250000000,50', '2.5e8', '-50000000', '1.0000.000', 'abc']) {
      it(`${String(valor)} → FORMATO`, () => assertErrorEn(validarCon({ valorInmueble: valor }), 'valorInmueble', 'FORMATO'));
    }
    for (const valor of [true, {}, []]) {
      it(`${JSON.stringify(valor)} → TIPO`, () => assertErrorEn(validarCon({ valorInmueble: valor }), 'valorInmueble', 'TIPO'));
    }
  });

  describe('autorizacionDatos: debe estar marcada (true)', () => {
    it('false → REQUERIDO', () => assertErrorEn(validarCon({ autorizacionDatos: false }), 'autorizacionDatos', 'REQUERIDO'));
    for (const valor of ['true', 'on', 1, 'sí']) {
      it(`${JSON.stringify(valor)} → TIPO (solo vale el booleano true)`, () =>
        assertErrorEn(validarCon({ autorizacionDatos: valor }), 'autorizacionDatos', 'TIPO'));
    }
  });

  describe('marca: una de las configuradas', () => {
    for (const valor of ['otra-marca', 'seguros bolivar', '__proto__', 'constructor']) {
      it(`${JSON.stringify(valor)} → NO_PERMITIDO`, () => assertErrorEn(validarCon({ marca: valor }), 'marca', 'NO_PERMITIDO'));
    }
  });

  describe('UTM: se descartan si no son seguros (no se pierde el lead)', () => {
    for (const valor of ['<script>alert(1)</script>', '%%=v(@x)=%%', "x' OR 1=1 --", 'a'.repeat(101), '-empieza-con-guion']) {
      it(`${JSON.stringify(valor.slice(0, 30))} → descartado y la cotización sigue siendo válida`, () => {
        const r = validarCon({ utmSource: valor });
        assert.equal(r.valido, true);
        assert.equal(r.datos.utmSource, '');
        assert.deepEqual(r.descartados, ['utmSource']);
      });
    }
    it('un UTM que no es texto es una solicitud manipulada → TIPO', () =>
      assertErrorEn(validarCon({ utmMedium: { $gt: '' } }), 'utmMedium', 'TIPO'));
  });
});

describe('validarCotizacion · esquema estricto', () => {
  it('rechaza campos desconocidos', () => {
    const r = validarCon({ admin: true });
    assert.equal(r.valido, false);
    assert.equal(r.datos, null);
    assert.deepEqual(Object.keys(r.errores), [ERROR_SOLICITUD]);
    assert.equal(r.errores[ERROR_SOLICITUD].codigo, 'CAMPOS_DESCONOCIDOS');
  });

  it('rechaza campos que el servidor genera (no los decide el navegador)', () => {
    for (const campo of ['idCotizacion', 'fechaAutorizacion', 'estadoPago', 'versionPoliticaDatos', 'SubscriberKey']) {
      assert.equal(validarCon({ [campo]: 'x' }).errores[ERROR_SOLICITUD]?.codigo, 'CAMPOS_DESCONOCIDOS', campo);
    }
  });

  it('rechaza __proto__ y constructor (contaminación del prototipo)', () => {
    const conProto = JSON.parse(`{"__proto__": {"admin": true}, ${JSON.stringify(BASE).slice(1)}`);
    assert.equal(validarCotizacion(conProto).errores[ERROR_SOLICITUD]?.codigo, 'CAMPOS_DESCONOCIDOS');
    assert.equal(validarCon({ constructor: 'x' }).errores[ERROR_SOLICITUD]?.codigo, 'CAMPOS_DESCONOCIDOS');
    assert.equal({}.admin, undefined);
  });

  it('no lee valores heredados aunque Object.prototype esté contaminado', () => {
    Object.prototype.nombres = 'Ana'; // simula una contaminación hecha por otra librería
    try {
      assertErrorEn(validarCon({ nombres: undefined }), 'nombres', 'REQUERIDO');
    } finally {
      delete Object.prototype.nombres;
    }
  });

  for (const entrada of [null, undefined, 'texto', 42, true, [], [BASE], new Date()]) {
    it(`entrada ${Object.prototype.toString.call(entrada)} → error de solicitud`, () => {
      const r = validarCotizacion(entrada);
      assert.equal(r.valido, false);
      assert.equal(r.errores[ERROR_SOLICITUD].codigo, 'TIPO');
    });
  }
});

describe('validarCotizacion · intentos de inyección', () => {
  const ATAQUES = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "' OR 1=1 --",
    "Robert'); DROP TABLE LEADS_HOGAR;--",
    '%%=v(@x)=%%',
    '%%[ SET @a = RequestParameter("x") ]%%',
    '%%=ContentBlockByKey("x")=%%',
    '${7*7}',
    '{{7*7}}',
    '=HYPERLINK("http://x.com","clic")',
    'ana@correo.com\r\nBcc: otro@correo.com',
    '../../etc/passwd',
    'Ana\u0000María',
  ];
  const CAMPOS_TEXTO = ['nombres', 'apellidos', 'tipoDocumento', 'numeroDocumento', 'correo', 'celular', 'ciudad', 'marca'];

  for (const campo of CAMPOS_TEXTO) {
    it(`${campo}: rechaza ${ATAQUES.length} cargas de inyección`, () => {
      for (const ataque of ATAQUES) {
        const r = validarCon({ [campo]: ataque });
        assert.equal(r.valido, false, `${campo} aceptó ${JSON.stringify(ataque)}`);
        assert.ok(r.errores[campo], `${campo} sin error para ${JSON.stringify(ataque)}`);
      }
    });
  }

  it('numeroDocumento con pasaporte (admite letras) también rechaza las cargas de inyección', () => {
    for (const ataque of ATAQUES) {
      const r = validarCon({ tipoDocumento: 'PA', numeroDocumento: ataque });
      assert.equal(r.valido, false, `el pasaporte aceptó ${JSON.stringify(ataque)}`);
      assert.ok(r.errores.numeroDocumento, `sin error para ${JSON.stringify(ataque)}`);
    }
  });

  it('valorInmueble rechaza cargas de inyección', () => {
    for (const ataque of ATAQUES) assert.equal(validarCon({ valorInmueble: ataque }).valido, false, ataque);
  });

  it('rechaza objetos tipo NoSQL ({"$gt": ""}) en cualquier campo de texto', () => {
    for (const campo of CAMPOS_TEXTO) assertErrorEn(validarCon({ [campo]: { $gt: '' } }), campo, 'TIPO');
  });

  it('los mensajes de error nunca repiten el valor recibido', () => {
    const r = validarCotizacion({
      nombres: '<script>alert(1)</script>',
      apellidos: '%%=v(@x)=%%',
      tipoDocumento: 'ZZ',
      numeroDocumento: '12345A',
      correo: 'ana@correo',
      celular: '2001234567',
      ciudad: 'Gotham',
      valorInmueble: 49_999_999,
      autorizacionDatos: 'true',
      marca: 'marca-falsa',
      utmSource: { x: 1 },
    });
    const texto = JSON.stringify(r);
    for (const valor of ['script', '%%', 'ZZ', '12345A', 'ana@correo', '2001234567', 'Gotham', '49999999', 'marca-falsa']) {
      assert.ok(!texto.includes(valor), `el resultado repite ${valor}`);
    }
  });
});

describe('validarCampo', () => {
  it('valida y normaliza un campo suelto (uso en el formulario)', () => {
    assert.deepEqual(validarCampo('correo', ' Ana@Correo.com '), { valido: true, valor: 'ana@correo.com' });
    assert.deepEqual(validarCampo('valorInmueble', '$ 1.500.000.000'), { valido: true, valor: 1_500_000_000 });
    const r = validarCampo('celular', '2001234567');
    assert.equal(r.valido, false);
    assert.equal(r.error.codigo, 'FORMATO');
  });

  it('numeroDocumento usa el tipo de documento del contexto (como lo hace el formulario)', () => {
    assert.deepEqual(validarCampo('numeroDocumento', 'ab123456', { tipoDocumento: 'PA' }), { valido: true, valor: 'AB123456' });
    assert.equal(validarCampo('numeroDocumento', 'AB123456', { tipoDocumento: 'CC' }).valido, false);
    assert.equal(validarCampo('numeroDocumento', 'AB123456').valido, false, 'sin contexto: regla numérica');
    assert.deepEqual(validarCampo('numeroDocumento', '1.010.101.010', { tipoDocumento: 'CE' }), { valido: true, valor: '1010101010' });
  });

  it('lanza error si el campo no existe en el contrato', () => {
    assert.throws(() => validarCampo('admin', 'x'), RangeError);
    assert.throws(() => validarCampo('__proto__', 'x'), RangeError);
  });
});
