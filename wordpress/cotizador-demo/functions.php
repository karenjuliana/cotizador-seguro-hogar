<?php
/**
 * Tema «Cotizador Demo»: hijo de Twenty Twenty-Five, solo para el sitio de demostración del bloque «Cotizador
 * Seguro de Hogar» en WordPress Playground. El formulario vive en el plugin cotizador-hogar (el producto); este
 * tema arma las páginas a su alrededor.
 *
 *   style.css           base neutra del sitio y diseño de las secciones (cabecera, portada, tarjetas, pasos…)
 *   assets/marcas.css   variables de cada marca bajo .marca-<id>: las mismas del formulario, generadas desde
 *                       tokens/ con `npm run build:wp` (no se versiona)
 *   templates/page.html páginas sin título automático: cada una trae su propia portada
 *   parts/              cabecera y pie (en español, sin los enlaces de ejemplo de Twenty Twenty-Five)
 *   inc/patrones.php    landing por marca y página «Dos marcas», como patrones de bloques
 *
 * @package CotizadorDemo
 */

defined( 'ABSPATH' ) || exit;

define( 'COTIZADOR_DEMO_VERSION', '0.1.0' );

/** Versión de un archivo del tema para la caché del navegador: cambia cuando cambia el archivo. */
function cotizador_demo_version( $archivo ) {
	$ruta = get_stylesheet_directory() . '/' . $archivo;
	return file_exists( $ruta ) ? (string) filemtime( $ruta ) : COTIZADOR_DEMO_VERSION;
}

/** Estilos en la página publicada (Twenty Twenty-Five ya carga los suyos). */
function cotizador_demo_estilos() {
	wp_enqueue_style(
		'cotizador-demo-marcas',
		get_stylesheet_directory_uri() . '/assets/marcas.css',
		array(),
		cotizador_demo_version( 'assets/marcas.css' )
	);
	wp_enqueue_style(
		'cotizador-demo',
		get_stylesheet_uri(),
		array( 'cotizador-demo-marcas' ),
		cotizador_demo_version( 'style.css' )
	);
}
add_action( 'wp_enqueue_scripts', 'cotizador_demo_estilos' );

/** Los mismos estilos dentro del editor, para que la página se vea igual mientras se edita. */
function cotizador_demo_editor() {
	add_editor_style( array( 'assets/marcas.css', 'style.css' ) );
}
add_action( 'after_setup_theme', 'cotizador_demo_editor' );

require __DIR__ . '/inc/patrones.php';
