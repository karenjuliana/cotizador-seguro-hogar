<?php
/**
 * Plugin Name:       Cotizador Seguro de Hogar
 * Description:       Bloque «Cotizador Seguro de Hogar»: inserta el formulario de cotización (Web Component &lt;cotizador-hogar&gt;) con la marca elegida en el editor. Los datos van solo al servidor propio; el plugin no guarda llaves ni tokens.
 * Version:           0.1.0
 * Requires at least: 6.5
 * Requires PHP:      7.4
 * Text Domain:       cotizador-hogar
 *
 * Cómo funciona:
 *   - El bloque es dinámico: en la página solo se guardan sus atributos (`marca` y `endpoint`); render.php
 *     imprime <cotizador-hogar marca="…" endpoint="…" temas="…"> con cada atributo escapado.
 *   - El formulario, la validación y los estados son los del Web Component, el mismo de la página demo: sus
 *     archivos se copian a assets/ con `npm run build:wp` (desde src/client, src/shared y public/themes).
 *   - El navegador envía los datos al servidor propio (Node), que guarda las llaves de Marketing Cloud y de la
 *     pasarela. WordPress no las conoce ni las necesita.
 *
 * Configuración (opcional, en wp-config.php):
 *   define( 'COTIZADOR_HOGAR_ENDPOINT', 'https://cotizador.ejemplo.com/api/cotizaciones' );
 * Sin ella se usa http://localhost:3000/api/cotizaciones (el servidor propio en este equipo).
 *
 * @package CotizadorHogar
 */

defined( 'ABSPATH' ) || exit;

define( 'COTIZADOR_HOGAR_VERSION', '0.1.0' );
define( 'COTIZADOR_HOGAR_ARCHIVO', __FILE__ );

/** Endpoint del servidor propio cuando no se define COTIZADOR_HOGAR_ENDPOINT. */
define( 'COTIZADOR_HOGAR_ENDPOINT_POR_DEFECTO', 'http://localhost:3000/api/cotizaciones' );

/** Id del módulo JavaScript del componente (se imprime como <script type="module">). */
define( 'COTIZADOR_HOGAR_MODULO', 'cotizador-hogar/componente' );

/**
 * URL pública de un archivo del plugin.
 *
 * @param string $ruta Ruta relativa a la carpeta del plugin, p. ej. 'assets/themes/'.
 * @return string
 */
function cotizador_hogar_url( $ruta ) {
	return plugins_url( $ruta, COTIZADOR_HOGAR_ARCHIVO );
}

/**
 * Marcas disponibles (id => nombre), leídas de assets/marcas.json, que genera `npm run build:wp` a partir de
 * src/shared/marcas.js. Vacío si aún no se ha hecho el build.
 *
 * @return array<string, string>
 */
function cotizador_hogar_marcas() {
	static $marcas = null;
	if ( null !== $marcas ) {
		return $marcas;
	}
	$marcas  = array();
	$archivo = __DIR__ . '/assets/marcas.json';
	if ( ! is_readable( $archivo ) ) {
		return $marcas;
	}
	$lista = json_decode( (string) file_get_contents( $archivo ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- archivo local del plugin.
	if ( ! is_array( $lista ) ) {
		return $marcas;
	}
	foreach ( $lista as $marca ) {
		// El id va dentro de un atributo HTML, de un selector CSS y de una URL: solo minúsculas, números y guiones.
		if ( isset( $marca['id'], $marca['nombre'] ) && is_string( $marca['id'] ) && is_string( $marca['nombre'] )
			&& preg_match( '/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $marca['id'] ) ) {
			$marcas[ $marca['id'] ] = $marca['nombre'];
		}
	}
	return $marcas;
}

/**
 * Origen (esquema://host[:puerto]) de una URL http(s) absoluta. Vacío si no es http(s), si no es absoluta o
 * si lleva usuario y clave (en una página pública serían visibles para cualquiera).
 *
 * @param string $url URL ya limpiada con esc_url_raw().
 * @return string
 */
function cotizador_hogar_origen( $url ) {
	$partes = wp_parse_url( $url );
	if ( ! is_array( $partes ) || empty( $partes['scheme'] ) || empty( $partes['host'] ) ) {
		return '';
	}
	if ( isset( $partes['user'] ) || isset( $partes['pass'] ) ) {
		return '';
	}
	$esquema = strtolower( $partes['scheme'] );
	if ( 'http' !== $esquema && 'https' !== $esquema ) {
		return '';
	}
	$origen = $esquema . '://' . strtolower( $partes['host'] );
	if ( isset( $partes['port'] ) ) {
		$puerto = (int) $partes['port'];
		$normal = ( 'http' === $esquema && 80 === $puerto ) || ( 'https' === $esquema && 443 === $puerto );
		if ( ! $normal ) {
			$origen .= ':' . $puerto;
		}
	}
	return $origen;
}

/**
 * Endpoint del sitio: la constante COTIZADOR_HOGAR_ENDPOINT o, si no existe, el servidor propio en este equipo.
 * Vacío si la constante no es una URL http(s) absoluta válida.
 *
 * @return string
 */
function cotizador_hogar_endpoint_del_sitio() {
	$valor = defined( 'COTIZADOR_HOGAR_ENDPOINT' ) ? (string) COTIZADOR_HOGAR_ENDPOINT : COTIZADOR_HOGAR_ENDPOINT_POR_DEFECTO;
	$url   = esc_url_raw( trim( $valor ), array( 'http', 'https' ) );
	return '' !== cotizador_hogar_origen( $url ) ? $url : '';
}

/**
 * Endpoint que usa un bloque. Quien edita la página puede escribir otro, pero solo se acepta si va al mismo
 * servidor (mismo origen) que el endpoint del sitio: así nadie con permiso para editar páginas puede desviar
 * los datos de los clientes a otro servidor. Si no cumple, se usa el del sitio.
 *
 * @param mixed $valor Atributo `endpoint` del bloque.
 * @return string Vacío si el sitio no tiene un endpoint válido.
 */
function cotizador_hogar_endpoint_del_bloque( $valor ) {
	$sitio = cotizador_hogar_endpoint_del_sitio();
	$url   = is_string( $valor ) ? esc_url_raw( trim( $valor ), array( 'http', 'https' ) ) : '';
	if ( '' !== $url && '' !== $sitio && cotizador_hogar_origen( $url ) === cotizador_hogar_origen( $sitio ) ) {
		return $url;
	}
	return $sitio;
}

/** Registra el módulo del componente, el script del editor y el bloque. */
function cotizador_hogar_registrar() {
	$modulo = __DIR__ . '/assets/client/cotizador-hogar.js';
	wp_register_script_module(
		COTIZADOR_HOGAR_MODULO,
		cotizador_hogar_url( 'assets/client/cotizador-hogar.js' ),
		array(),
		file_exists( $modulo ) ? (string) filemtime( $modulo ) : COTIZADOR_HOGAR_VERSION
	);

	// Editor: JavaScript plano (sin compilación), con las dependencias de WordPress que usa.
	wp_register_script(
		'cotizador-hogar-editor',
		cotizador_hogar_url( 'editor.js' ),
		array( 'wp-blocks', 'wp-element', 'wp-block-editor', 'wp-components' ),
		(string) filemtime( __DIR__ . '/editor.js' ),
		false // En el <head>: el bloque queda registrado antes de que arranque el editor.
	);
	$sitio    = cotizador_hogar_endpoint_del_sitio();
	$opciones = array();
	foreach ( cotizador_hogar_marcas() as $id => $nombre ) {
		$opciones[] = array(
			'value' => $id,
			'label' => $nombre,
		);
	}
	// Solo datos públicos: marcas, URLs de los archivos y el endpoint (que de todos modos va en la página).
	$configuracion = array(
		'marcas'           => $opciones,
		'componente'       => cotizador_hogar_url( 'assets/client/cotizador-hogar.js' ),
		'temas'            => cotizador_hogar_url( 'assets/themes/' ),
		'endpointDelSitio' => $sitio,
		'origenDelSitio'   => cotizador_hogar_origen( $sitio ),
	);
	wp_add_inline_script(
		'cotizador-hogar-editor',
		'window.cotizadorHogar = ' . wp_json_encode( $configuracion ) . ';',
		'before'
	);

	register_block_type( __DIR__ );
}
add_action( 'init', 'cotizador_hogar_registrar' );

/** Aviso en el escritorio si falta el build o el endpoint del sitio no es válido. */
function cotizador_hogar_avisos() {
	if ( ! current_user_can( 'activate_plugins' ) ) {
		return;
	}
	$problemas = array();
	if ( array() === cotizador_hogar_marcas() ) {
		$problemas[] = 'faltan los archivos del formulario: ejecuta «npm run build:wp» en el repositorio del cotizador.';
	}
	if ( '' === cotizador_hogar_endpoint_del_sitio() ) {
		$problemas[] = 'COTIZADOR_HOGAR_ENDPOINT debe ser una URL http(s) completa, sin usuario ni clave.';
	}
	foreach ( $problemas as $problema ) {
		printf( '<div class="notice notice-error"><p>%s</p></div>', esc_html( 'Cotizador Seguro de Hogar: ' . $problema ) );
	}
}
add_action( 'admin_notices', 'cotizador_hogar_avisos' );
