/** Muestra la referencia que llegó en la URL (como texto, nunca como HTML). */
const referencia = new URLSearchParams(window.location.search).get('referencia');
if (referencia) document.getElementById('referencia').textContent = referencia;
