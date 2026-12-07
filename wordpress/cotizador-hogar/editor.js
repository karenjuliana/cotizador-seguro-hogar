/**
 * Editor del bloque «Cotizador Seguro de Hogar» (JavaScript plano: sin JSX ni paso de compilación).
 *
 * - Panel lateral: selector «Marca» (las marcas salen de assets/marcas.json, que genera npm run build:wp desde
 *   src/shared/marcas.js) y campo opcional «Endpoint del servidor».
 * - En la página: vista previa con el mismo <cotizador-hogar> de la página publicada, inerte (no se puede
 *   llenar mientras se edita). Cambiar la marca la cambia al instante.
 * - Guardar: nada. Es un bloque dinámico; WordPress guarda solo los atributos y render.php imprime el HTML.
 *
 * La configuración (`window.cotizadorHogar`) la escribe cotizador-hogar.php: marcas, URL del componente y de
 * los temas, y endpoint del sitio. No hay llaves ni tokens: el plugin no los tiene.
 */
( function ( wp, config ) {
	'use strict';

	const { registerBlockType } = wp.blocks;
	const { createElement: el, Fragment, useEffect, useRef } = wp.element;
	const { useBlockProps, InspectorControls } = wp.blockEditor;
	const { Notice, PanelBody, SelectControl, TextControl } = wp.components;

	const MARCAS = Array.isArray( config.marcas ) ? config.marcas : [];

	/** Origen de una URL http(s) absoluta, o '' (mismo criterio que cotizador_hogar_origen() en PHP). */
	function origen( url ) {
		try {
			const u = new URL( url );
			if ( u.protocol !== 'http:' && u.protocol !== 'https:' ) return '';
			if ( u.username || u.password ) return '';
			return u.origin;
		} catch ( e ) {
			return '';
		}
	}

	/** Endpoint que usará el bloque: el escrito solo si va al mismo servidor que el del sitio (igual que en PHP). */
	function endpointEfectivo( escrito ) {
		const valor = ( escrito || '' ).trim();
		const aceptado = valor !== '' && origen( valor ) !== '' && origen( valor ) === config.origenDelSitio;
		return { aceptado, url: aceptado ? valor : config.endpointDelSitio || '' };
	}

	/**
	 * Carga el módulo del componente en el documento donde se dibuja el bloque: el editor de WordPress pone el
	 * contenido en un iframe, y un elemento personalizado solo existe en la ventana que lo define.
	 */
	function cargarComponente( documento ) {
		if ( ! config.componente || documento.querySelector( 'script[data-cotizador-hogar]' ) ) return;
		const script = documento.createElement( 'script' );
		script.type = 'module';
		script.src = config.componente;
		script.dataset.cotizadorHogar = '';
		documento.head.append( script );
	}

	/**
	 * Vista previa con el componente real. Se crea con el DOM (no con React) para que React no toque sus
	 * atributos: así funciona igual con cualquier versión de React del editor.
	 */
	function VistaPrevia( { marca, endpoint } ) {
		const contenedor = useRef( null );
		useEffect(
			function () {
				const nodo = contenedor.current;
				if ( ! nodo ) return;
				const documento = nodo.ownerDocument;
				nodo.inert = true; // vista previa: sin foco ni clics dentro del formulario
				cargarComponente( documento );
				let componente = nodo.querySelector( 'cotizador-hogar' );
				const nuevo = ! componente;
				if ( nuevo ) componente = documento.createElement( 'cotizador-hogar' );
				componente.setAttribute( 'temas', config.temas || '' );
				componente.setAttribute( 'endpoint', endpoint );
				componente.setAttribute( 'marca', marca );
				if ( nuevo ) nodo.append( componente );
			},
			[ marca, endpoint ]
		);
		return el( 'div', { ref: contenedor, className: 'cotizador-hogar-editor__vista-previa' } );
	}

	function Aviso( { children } ) {
		return el( 'div', { className: 'cotizador-hogar-editor__aviso', role: 'alert' }, children );
	}

	function Editar( { attributes, setAttributes } ) {
		const { marca, endpoint } = attributes;
		const marcaElegida = MARCAS.find( ( m ) => m.value === marca );
		const destino = endpointEfectivo( endpoint );
		const escribioOtro = ( endpoint || '' ).trim() !== '' && ! destino.aceptado;
		const props = useBlockProps( { className: 'cotizador-hogar-editor' } );

		let contenido;
		if ( MARCAS.length === 0 ) {
			contenido = el( Aviso, null, 'Faltan los archivos del formulario: ejecuta «npm run build:wp» y recarga el editor.' );
		} else if ( ! marcaElegida ) {
			contenido = el( Aviso, null, `La marca «${ marca }» no existe. Elige una en el panel «Cotizador».` );
		} else if ( ! destino.url ) {
			contenido = el( Aviso, null, 'El sitio no tiene un endpoint válido: revisa COTIZADOR_HOGAR_ENDPOINT en wp-config.php.' );
		} else {
			contenido = el( VistaPrevia, { marca, endpoint: destino.url } );
		}

		return el(
			Fragment,
			null,
			el(
				InspectorControls,
				null,
				el(
					PanelBody,
					{ title: 'Cotizador', initialOpen: true },
					el( SelectControl, {
						label: 'Marca',
						value: marcaElegida ? marca : '',
						options: marcaElegida ? MARCAS : [ { value: '', label: 'Elige una marca' } ].concat( MARCAS ),
						onChange: ( valor ) => setAttributes( { marca: valor } ),
						help: 'Cambia colores, tipografía, política de datos y el campo Marca del lead.',
						__next40pxDefaultSize: true,
						__nextHasNoMarginBottom: true,
					} ),
					el( 'div', { style: { height: '16px' } } ),
					el( TextControl, {
						label: 'Endpoint del servidor (opcional)',
						type: 'url',
						value: endpoint || '',
						placeholder: config.endpointDelSitio || '',
						onChange: ( valor ) => setAttributes( { endpoint: valor } ),
						help:
							'Vacío: el del sitio. Solo se acepta una ruta del mismo servidor. ' +
							'Nunca escribas llaves ni tokens: el formulario no los necesita.',
						__next40pxDefaultSize: true,
						__nextHasNoMarginBottom: true,
					} ),
					escribioOtro &&
						el(
							Notice,
							{ status: 'warning', isDismissible: false },
							`Ese endpoint no es del servidor del sitio; se usará ${ config.endpointDelSitio }.`
						)
				)
			),
			el(
				'div',
				props,
				el(
					'p',
					{ className: 'cotizador-hogar-editor__etiqueta' },
					'Cotizador Seguro de Hogar · ',
					el( 'strong', null, marcaElegida ? marcaElegida.label : 'sin marca' ),
					' · vista previa (se llena en la página publicada)'
				),
				contenido
			)
		);
	}

	// Los metadatos (título, atributos, render) vienen de block.json, que WordPress ya registró en PHP.
	registerBlockType( 'cotizador-hogar/cotizador', {
		edit: Editar,
		save: () => null,
	} );
} )( window.wp, window.cotizadorHogar || {} );
