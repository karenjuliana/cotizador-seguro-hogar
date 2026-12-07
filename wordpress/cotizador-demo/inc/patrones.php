<?php
/**
 * Patrones del sitio de demostración, uno por cada marca del plugin (cotizador_hogar_marcas(), que lee
 * assets/marcas.json del plugin): agregar una marca al proyecto agrega su landing sin tocar este tema.
 *
 *   cotizador-demo/landing-<id>   Landing de una marca: portada con el formulario, coberturas, pasos,
 *                                 preguntas frecuentes y franja de cierre.
 *   cotizador-demo/dos-marcas     El mismo bloque una vez por marca, lado a lado, y qué pasa al cotizar.
 *
 * Todo es marcado de bloques del núcleo (grupo, columnas, títulos, párrafos, lista, botones, detalles) con
 * clases del tema, así que se edita en el editor como cualquier página. El color lo pone la clase .marca-<id>
 * (assets/marcas.css, generado desde los tokens de cada marca).
 *
 * El blueprint de WordPress Playground crea las páginas con estos patrones; además quedan en el insertador del
 * editor (categoría «Cotizador Seguro de Hogar») y se ofrecen al crear una página nueva.
 *
 * @package CotizadorDemo
 */

defined( 'ABSPATH' ) || exit;

/* -------------------------------------------------------------------------------------------------------
 * Marcado de bloques del núcleo. Cada función devuelve el comentario del bloque y el HTML que guardaría el
 * editor, para que la página abra en el editor sin avisos de «contenido inesperado».
 * Los textos se pasan ya como HTML seguro: lo que viene de afuera (el nombre de la marca) se escapa al usarlo.
 * ----------------------------------------------------------------------------------------------------- */

/** Atributos de un bloque en JSON legible (sin \/ ni á). Vacío si no hay atributos. */
function cotizador_demo_atributos( array $atributos ) {
	return array() === $atributos ? '' : ' ' . wp_json_encode( $atributos, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
}

/** Atributo HTML class="…" (vacío si no hay clases). */
function cotizador_demo_clases( array $clases ) {
	$clases = array_filter( $clases );
	return array() === $clases ? '' : ' class="' . esc_attr( implode( ' ', $clases ) ) . '"';
}

function cotizador_demo_parrafo( $html, $clase = '' ) {
	$atributos = '' === $clase ? array() : array( 'className' => $clase );
	return '<!-- wp:paragraph' . cotizador_demo_atributos( $atributos ) . " -->\n"
		. '<p' . cotizador_demo_clases( array( $clase ) ) . '>' . $html . "</p>\n<!-- /wp:paragraph -->";
}

function cotizador_demo_titulo( $html, $nivel = 2, $clase = '' ) {
	$atributos = 2 === $nivel ? array() : array( 'level' => $nivel );
	if ( '' !== $clase ) {
		$atributos['className'] = $clase;
	}
	return '<!-- wp:heading' . cotizador_demo_atributos( $atributos ) . " -->\n"
		. "<h{$nivel}" . cotizador_demo_clases( array( 'wp-block-heading', $clase ) ) . '>' . $html . "</h{$nivel}>\n<!-- /wp:heading -->";
}

function cotizador_demo_lista( array $elementos, $clase ) {
	$items = array();
	foreach ( $elementos as $html ) {
		$items[] = "<!-- wp:list-item -->\n<li>{$html}</li>\n<!-- /wp:list-item -->";
	}
	return '<!-- wp:list' . cotizador_demo_atributos( array( 'className' => $clase ) ) . " -->\n"
		. '<ul' . cotizador_demo_clases( array( 'wp-block-list', $clase ) ) . '>' . implode( "\n\n", $items ) . "</ul>\n<!-- /wp:list -->";
}

/**
 * Botones: cada uno es array( texto, url ) o array( texto, url, 'outline' ).
 */
function cotizador_demo_botones( array $botones ) {
	$html = array();
	foreach ( $botones as $boton ) {
		$clase     = isset( $boton[2] ) ? 'is-style-' . $boton[2] : '';
		$atributos = '' === $clase ? array() : array( 'className' => $clase );
		$html[]    = '<!-- wp:button' . cotizador_demo_atributos( $atributos ) . " -->\n"
			. '<div' . cotizador_demo_clases( array( 'wp-block-button', $clase ) ) . '>'
			. '<a class="wp-block-button__link wp-element-button" href="' . esc_url( $boton[1] ) . '">' . esc_html( $boton[0] ) . '</a>'
			. "</div>\n<!-- /wp:button -->";
	}
	return "<!-- wp:buttons -->\n<div class=\"wp-block-buttons\">" . implode( "\n\n", $html ) . "</div>\n<!-- /wp:buttons -->";
}

function cotizador_demo_pregunta( $pregunta, $respuesta, $abierta = false ) {
	$atributos = array( 'className' => 'demo-pregunta' );
	if ( $abierta ) {
		$atributos['showContent'] = true;
	}
	return '<!-- wp:details' . cotizador_demo_atributos( $atributos ) . " -->\n"
		. '<details class="wp-block-details demo-pregunta"' . ( $abierta ? ' open' : '' ) . '><summary>' . $pregunta . '</summary>'
		. cotizador_demo_parrafo( $respuesta ) . "</details>\n<!-- /wp:details -->";
}

/**
 * Columnas (ancho «wide»). Cada columna: array( 'bloques' => array(…), 'className' => '…', 'anchor' => '…' ).
 */
function cotizador_demo_columnas( array $columnas, $clase ) {
	$html = array();
	foreach ( $columnas as $columna ) {
		$clase_columna = isset( $columna['className'] ) ? $columna['className'] : '';
		$ancla         = isset( $columna['anchor'] ) ? $columna['anchor'] : '';
		$atributos     = array();
		if ( '' !== $ancla ) {
			$atributos['anchor'] = $ancla;
		}
		if ( '' !== $clase_columna ) {
			$atributos['className'] = $clase_columna;
		}
		$html[] = '<!-- wp:column' . cotizador_demo_atributos( $atributos ) . " -->\n"
			. '<div' . ( '' === $ancla ? '' : ' id="' . esc_attr( $ancla ) . '"' ) . cotizador_demo_clases( array( 'wp-block-column', $clase_columna ) ) . '>'
			. implode( "\n\n", $columna['bloques'] ) . "</div>\n<!-- /wp:column -->";
	}
	return '<!-- wp:columns' . cotizador_demo_atributos( array( 'align' => 'wide', 'className' => $clase ) ) . " -->\n"
		. '<div' . cotizador_demo_clases( array( 'wp-block-columns', 'alignwide', $clase ) ) . '>' . implode( "\n\n", $html ) . "</div>\n<!-- /wp:columns -->";
}

/** Sección de ancho completo (<section>, grupo con diseño «constrained»), con ancla opcional. */
function cotizador_demo_seccion( $clase, array $bloques, $ancla = '' ) {
	$atributos = array(
		'tagName'   => 'section',
		'align'     => 'full',
		'className' => 'demo-seccion ' . $clase,
		'layout'    => array( 'type' => 'constrained' ),
	);
	if ( '' !== $ancla ) {
		$atributos = array( 'anchor' => $ancla ) + $atributos;
	}
	return '<!-- wp:group' . cotizador_demo_atributos( $atributos ) . " -->\n"
		. '<section' . ( '' === $ancla ? '' : ' id="' . esc_attr( $ancla ) . '"' ) . cotizador_demo_clases( array( 'wp-block-group', 'alignfull', 'demo-seccion', $clase ) ) . '>'
		. implode( "\n\n", $bloques ) . "</section>\n<!-- /wp:group -->";
}

/** El bloque del plugin con una marca (bloque dinámico: solo sus atributos). */
function cotizador_demo_bloque( $id ) {
	return '<!-- wp:cotizador-hogar/cotizador ' . wp_json_encode( array( 'marca' => $id ) ) . ' /-->';
}

/** Columna con un título h3 y un párrafo (tarjetas, pasos). */
function cotizador_demo_tarjeta( $clase, $titulo, $texto ) {
	return array(
		'className' => $clase,
		'bloques'   => array( cotizador_demo_titulo( $titulo, 3 ), cotizador_demo_parrafo( $texto ) ),
	);
}

/* -------------------------------------------------------------------------------------------------------
 * Contenido
 * ----------------------------------------------------------------------------------------------------- */

/**
 * Título y bajada de la portada de cada marca. Una marca sin textos propios usa los genéricos con su nombre.
 *
 * @return array{titulo: string, bajada: string} Texto plano (se escapa al usarlo).
 */
function cotizador_demo_textos( $id, $nombre ) {
	$propios = array(
		'seguros-bolivar' => array(
			'titulo' => 'Tu hogar protegido, tu tranquilidad asegurada',
			'bajada' => 'Cotiza tu seguro de hogar en línea: déjanos tus datos, recibe tu número de cotización y paga sin salir de casa.',
		),
		'jelpit'          => array(
			'titulo' => 'Tu casa, protegida en pocos clics',
			'bajada' => 'Cotiza en línea, sin filas ni papeleo: déjanos tus datos, recibe tu número de cotización y paga desde donde estés.',
		),
	);
	$genericos = array(
		'titulo' => 'Protege tu hogar en pocos minutos',
		'bajada' => sprintf( 'Cotiza tu seguro de hogar con %s: déjanos tus datos, recibe tu número de cotización y paga en línea.', $nombre ),
	);
	return isset( $propios[ $id ] ) ? array_merge( $genericos, $propios[ $id ] ) : $genericos;
}

/** Landing de una marca. */
function cotizador_demo_landing( $id, $nombre ) {
	$marca  = 'marca-' . $id;
	$textos = cotizador_demo_textos( $id, $nombre );
	$nombre = esc_html( $nombre );

	$portada = cotizador_demo_seccion(
		"demo-hero {$marca}",
		array(
			cotizador_demo_columnas(
				array(
					array(
						'className' => 'demo-hero__texto',
						'bloques'   => array(
							cotizador_demo_parrafo( "{$nombre} · Seguro de hogar", 'demo-antetitulo' ),
							cotizador_demo_titulo( esc_html( $textos['titulo'] ), 1, 'demo-hero__titulo' ),
							cotizador_demo_parrafo( esc_html( $textos['bajada'] ), 'demo-hero__bajada' ),
							cotizador_demo_lista(
								array(
									'<strong>Solo 8 datos</strong>, sin papeleo ni llamadas.',
									'Con cédula, cédula de extranjería o pasaporte.',
									'Pagas en línea apenas terminas.',
								),
								'demo-lista-check'
							),
							cotizador_demo_parrafo( 'Usamos tus datos solo para tu cotización y tu pago, y siempre con tu autorización.', 'demo-confianza' ),
						),
					),
					array(
						'className' => 'demo-hero__formulario',
						'anchor'    => 'cotizar',
						'bloques'   => array( cotizador_demo_bloque( $id ) ),
					),
				),
				'demo-hero__columnas'
			),
		)
	);

	$coberturas = cotizador_demo_seccion(
		"demo-coberturas {$marca}",
		array(
			cotizador_demo_parrafo( 'Coberturas', 'demo-antetitulo' ),
			cotizador_demo_titulo( 'Lo que puedes proteger', 2, 'demo-seccion__titulo' ),
			cotizador_demo_parrafo( 'Un seguro de hogar cuida la estructura de tu vivienda y lo que tienes dentro de ella.', 'demo-seccion__bajada' ),
			cotizador_demo_columnas(
				array(
					cotizador_demo_tarjeta( 'demo-tarjeta demo-icono--casa', 'Tu vivienda', 'Paredes, techos, pisos e instalaciones ante incendio, terremoto y otros eventos de la naturaleza.' ),
					cotizador_demo_tarjeta( 'demo-tarjeta demo-icono--sofa', 'Lo que hay dentro', 'Muebles, electrodomésticos y equipos de tu casa.' ),
					cotizador_demo_tarjeta( 'demo-tarjeta demo-icono--gota', 'Daños por agua', 'Filtraciones, rotura de tuberías y desbordamientos.' ),
					cotizador_demo_tarjeta( 'demo-tarjeta demo-icono--herramienta', 'Asistencia en casa', 'Plomería, cerrajería y electricidad cuando las necesites.' ),
				),
				'demo-tarjetas'
			),
			cotizador_demo_parrafo( 'Coberturas de ejemplo para la demostración: las condiciones reales las define cada póliza.', 'demo-nota' ),
		)
	);

	$pasos = cotizador_demo_seccion(
		"demo-seccion--fondo {$marca}",
		array(
			cotizador_demo_parrafo( 'Cómo funciona', 'demo-antetitulo' ),
			cotizador_demo_titulo( 'Cotizar toma tres pasos', 2, 'demo-seccion__titulo' ),
			cotizador_demo_columnas(
				array(
					cotizador_demo_tarjeta( 'demo-paso', 'Déjanos tus datos', 'Solo lo necesario. Te avisamos al instante si algo falta o no tiene el formato correcto.' ),
					cotizador_demo_tarjeta( 'demo-paso', 'Recibe tu cotización', 'Guardamos tu solicitud y te damos un número de cotización como referencia.' ),
					cotizador_demo_tarjeta( 'demo-paso', 'Paga en línea', 'Te llevamos a la pasarela de pagos. Si el pago no pasa, lo reintentas sin volver a escribir tus datos.' ),
				),
				'demo-pasos'
			),
		)
	);

	$preguntas = cotizador_demo_seccion(
		"demo-preguntas-frecuentes {$marca}",
		array(
			cotizador_demo_columnas(
				array(
					array(
						'bloques' => array(
							cotizador_demo_parrafo( 'Preguntas frecuentes', 'demo-antetitulo' ),
							cotizador_demo_titulo( 'Antes de cotizar', 2, 'demo-seccion__titulo' ),
							cotizador_demo_parrafo( 'Lo que más nos preguntan sobre el formulario, tus datos y el pago.', 'demo-seccion__bajada' ),
						),
					),
					array(
						'bloques' => array(
							cotizador_demo_pregunta(
								'¿Qué datos necesito?',
								'Tus nombres y apellidos, tu documento, un correo, un celular, la ciudad y el valor aproximado de tu vivienda (entre $50.000.000 y $3.000.000.000).',
								true
							),
							cotizador_demo_pregunta(
								'¿Puedo cotizar con pasaporte?',
								'Sí. Con pasaporte puedes escribir letras y números (de 6 a 12). Con cédula de ciudadanía o de extranjería, solo números.'
							),
							cotizador_demo_pregunta(
								'¿Para qué autorizo el tratamiento de mis datos?',
								"Para que {$nombre} elabore tu cotización, gestione tu pago y te contacte sobre ella. Puedes conocer, actualizar, rectificar y suprimir tus datos, y revocar la autorización, cuando quieras."
							),
							cotizador_demo_pregunta(
								'¿Qué pasa si el pago no se completa?',
								'Tu cotización queda guardada. Desde el mismo formulario puedes intentar el pago otra vez, sin volver a escribir tus datos.'
							),
						),
					),
				),
				'demo-preguntas'
			),
		)
	);

	$cierre = cotizador_demo_seccion(
		"demo-cierre {$marca}",
		array(
			cotizador_demo_titulo( 'Tu hogar merece estar protegido', 2, 'demo-seccion__titulo' ),
			cotizador_demo_parrafo( "Cotiza con {$nombre} en pocos minutos y paga en línea.", 'demo-seccion__bajada' ),
			cotizador_demo_botones( array( array( 'Cotizar ahora', '#cotizar' ) ) ),
		)
	);

	return implode( "\n\n", array( $portada, $coberturas, $pasos, $preguntas, $cierre ) );
}

/**
 * Página «Dos marcas»: el mismo bloque una vez por marca, lado a lado.
 *
 * @param array<string, string> $marcas id => nombre.
 */
function cotizador_demo_pagina_marcas( array $marcas ) {
	$portada = cotizador_demo_seccion(
		'demo-hero demo-hero--neutro',
		array(
			cotizador_demo_parrafo( 'Bloque de WordPress · Web Component · Tokens de diseño', 'demo-antetitulo' ),
			cotizador_demo_titulo( 2 === count( $marcas ) ? 'Un formulario, dos marcas' : 'Un formulario, todas las marcas', 1, 'demo-hero__titulo' ),
			cotizador_demo_parrafo(
				'El mismo bloque «Cotizador Seguro de Hogar», una vez por marca. Solo cambia la marca elegida en el editor: colores, tipografía, textos legales y el campo Marca del lead salen de los tokens de cada una.',
				'demo-hero__bajada'
			),
			cotizador_demo_botones(
				array(
					array( 'Probar el formulario', '#comparar' ),
					array( 'Qué pasa al cotizar', '#como-funciona', 'outline' ),
				)
			),
		)
	);

	$formularios = array();
	$enlaces     = array();
	foreach ( $marcas as $id => $nombre ) {
		$formularios[] = array(
			'className' => 'demo-comparar__marca marca-' . $id,
			'bloques'   => array(
				cotizador_demo_parrafo( esc_html( $nombre ) . ' <code>marca="' . esc_html( $id ) . '"</code>', 'demo-etiqueta-marca' ),
				cotizador_demo_bloque( $id ),
			),
		);
		$enlaces[]     = array(
			'className' => 'demo-enlace-marca marca-' . $id,
			'bloques'   => array(
				cotizador_demo_parrafo( 'Landing de campaña' ),
				cotizador_demo_titulo( '<a href="' . esc_url( '/' . $id . '/' ) . '">' . esc_html( $nombre ) . '</a>', 3 ),
			),
		);
	}

	$comparar = cotizador_demo_seccion(
		'demo-comparar',
		array( cotizador_demo_columnas( $formularios, 'demo-comparar__columnas' ) ),
		'comparar'
	);

	$como_funciona = cotizador_demo_seccion(
		'demo-seccion--fondo',
		array(
			cotizador_demo_parrafo( 'Por dentro', 'demo-antetitulo' ),
			cotizador_demo_titulo( 'Qué pasa cuando alguien cotiza', 2, 'demo-seccion__titulo' ),
			cotizador_demo_parrafo(
				'El navegador solo habla con el servidor propio: las credenciales de Marketing Cloud y de la pasarela nunca llegan a la página.',
				'demo-seccion__bajada'
			),
			cotizador_demo_columnas(
				array(
					cotizador_demo_tarjeta( 'demo-paso', 'Valida mientras escribe', 'Las mismas reglas en el navegador y en el servidor: nada inválido llega a Marketing Cloud.' ),
					cotizador_demo_tarjeta( 'demo-paso', 'Guarda el lead', 'El servidor lo registra en la Data Extension LEADS_HOGAR, sin duplicados aunque llegue dos veces.' ),
					cotizador_demo_tarjeta( 'demo-paso', 'Pide el enlace de pago', 'Con el lead guardado, la pasarela genera la URL de pago y el formulario lleva a la persona a pagar.' ),
					cotizador_demo_tarjeta( 'demo-paso', 'No pierde datos', 'Si Marketing Cloud no responde, el lead espera cifrado en una cola y se reenvía solo.' ),
				),
				'demo-pasos'
			),
		),
		'como-funciona'
	);

	$landings = cotizador_demo_seccion(
		'demo-landings',
		array(
			cotizador_demo_parrafo( 'Landings', 'demo-antetitulo' ),
			cotizador_demo_titulo( 'Cada marca, en su propia página', 2, 'demo-seccion__titulo' ),
			cotizador_demo_parrafo(
				'Portada con el formulario, coberturas, pasos y preguntas frecuentes: la misma plantilla con los colores de cada marca.',
				'demo-seccion__bajada'
			),
			cotizador_demo_columnas( $enlaces, 'demo-landings__columnas' ),
		)
	);

	return implode( "\n\n", array( $portada, $comparar, $como_funciona, $landings ) );
}

/* -------------------------------------------------------------------------------------------------------
 * Registro
 * ----------------------------------------------------------------------------------------------------- */

function cotizador_demo_registrar_patrones() {
	register_block_pattern_category( 'cotizador-demo', array( 'label' => 'Cotizador Seguro de Hogar' ) );

	// Sin el plugin activo (o sin npm run build:wp) no hay formulario que mostrar.
	$marcas = function_exists( 'cotizador_hogar_marcas' ) ? cotizador_hogar_marcas() : array();
	if ( array() === $marcas ) {
		return;
	}

	$comunes = array(
		'categories' => array( 'cotizador-demo' ),
		'postTypes'  => array( 'page' ),
		'blockTypes' => array( 'core/post-content' ), // se ofrece al crear una página nueva
	);

	register_block_pattern(
		'cotizador-demo/dos-marcas',
		$comunes + array(
			'title'       => 'Página: el mismo formulario en cada marca',
			'description' => 'El bloque «Cotizador Seguro de Hogar» una vez por marca, lado a lado, y qué pasa al cotizar.',
			'content'     => cotizador_demo_pagina_marcas( $marcas ),
		)
	);

	foreach ( $marcas as $id => $nombre ) {
		register_block_pattern(
			'cotizador-demo/landing-' . $id,
			$comunes + array(
				'title'       => sprintf( 'Landing de seguro de hogar · %s', $nombre ),
				'description' => 'Portada con el formulario, coberturas, pasos, preguntas frecuentes y franja de cierre.',
				'content'     => cotizador_demo_landing( $id, $nombre ),
			)
		);
	}
}
add_action( 'init', 'cotizador_demo_registrar_patrones' );
