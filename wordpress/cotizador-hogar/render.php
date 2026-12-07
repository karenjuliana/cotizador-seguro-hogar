<?php
/**
 * Render del bloque «Cotizador Seguro de Hogar». WordPress ejecuta este archivo cada vez que muestra una página
 * con el bloque (bloque dinámico: en la base de datos solo quedan los atributos).
 *
 * Imprime el Web Component con cada atributo escapado:
 *   <cotizador-hogar marca="jelpit" endpoint="http://localhost:3000/api/cotizaciones" temas="…/assets/themes/">
 * El formulario, la validación y los mensajes los pone el componente; los datos viajan solo al servidor propio.
 *
 * Variables que entrega WordPress:
 *
 * @var array    $attributes Atributos del bloque: `marca` y `endpoint`.
 * @var string   $content    Vacío (el bloque no tiene contenido interno).
 * @var WP_Block $block      Instancia del bloque.
 *
 * @package CotizadorHogar
 */

defined( 'ABSPATH' ) || exit;

$cotizador_hogar_marcas   = cotizador_hogar_marcas();
$cotizador_hogar_marca    = isset( $attributes['marca'] ) && is_string( $attributes['marca'] ) ? sanitize_key( $attributes['marca'] ) : '';
$cotizador_hogar_endpoint = cotizador_hogar_endpoint_del_bloque( isset( $attributes['endpoint'] ) ? $attributes['endpoint'] : '' );

if ( ! isset( $cotizador_hogar_marcas[ $cotizador_hogar_marca ] ) || '' === $cotizador_hogar_endpoint ) {
	// Mal configurado: quien visita no ve un formulario roto; quien puede editar el sitio ve qué falta.
	if ( current_user_can( 'edit_posts' ) ) {
		$cotizador_hogar_problema = '' === $cotizador_hogar_endpoint
			? 'el sitio no tiene un endpoint válido (revisa COTIZADOR_HOGAR_ENDPOINT).'
			: sprintf( 'la marca «%s» no existe; elígela de nuevo en el editor o ejecuta «npm run build:wp».', $cotizador_hogar_marca );
		printf(
			'<p %s>%s</p>',
			get_block_wrapper_attributes(), // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- WordPress ya lo escapa.
			esc_html( 'Cotizador Seguro de Hogar (solo lo ve quien edita el sitio): ' . $cotizador_hogar_problema )
		);
	}
	return;
}

// El módulo del componente se carga solo en las páginas que tienen el bloque (una vez, aunque haya varios).
wp_enqueue_script_module( COTIZADOR_HOGAR_MODULO );
?>
<div <?php echo get_block_wrapper_attributes(); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- WordPress ya lo escapa. ?>>
	<cotizador-hogar
		marca="<?php echo esc_attr( $cotizador_hogar_marca ); ?>"
		endpoint="<?php echo esc_url( $cotizador_hogar_endpoint ); ?>"
		temas="<?php echo esc_url( cotizador_hogar_url( 'assets/themes/' ) ); ?>"
	></cotizador-hogar>
	<noscript><p>Para cotizar tu seguro de hogar necesitas activar JavaScript en el navegador.</p></noscript>
</div>
