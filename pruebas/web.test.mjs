// Web pública: pide solo lo publicado, no deja inyectar código y conserva el reenvío de los correos de acceso.
//   Correr:  node --test

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const [reenvio, pagina] = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map(m => m[1]);

async function abrir({ filas = [], requisitos = '', hash = '', falla = false } = {}) {
  const elementos = {}, pedidos = [], oyentes = {};
  const elemento = () => ({ innerHTML: '', href: '', style: {}, dataset: {}, classList: { toggle() {} }, addEventListener() {}, scrollIntoView() {} });
  const ventana = { location: { hash }, scrollTo() {}, addEventListener: (tipo, f) => { oyentes[tipo] = f; } };
  const contexto = vm.createContext({
    window: ventana, console: { warn() {} }, encodeURIComponent,
    document: { title: '', getElementById: id => id === 'btn-buscar' ? null : (elementos[id] ||= elemento()), querySelector: () => elemento(), querySelectorAll: () => [] },
    fetch: async (url, opciones) => {
      pedidos.push({ url, opciones });
      if (falla) return { ok: false, status: 500 };
      return { ok: true, json: async () => url.includes('web_textos') ? (requisitos ? [{ texto: requisitos }] : []) : filas };
    }
  });
  vm.runInContext(pagina, contexto);
  await new Promise(r => setImmediate(r));
  return {
    pedidos, contexto,
    ver: () => elementos.vista.innerHTML,
    flotante: () => elementos['wa-flotante'],
    ir: h => { ventana.location.hash = h; oyentes.hashchange(); return elementos.vista.innerHTML; }
  };
}

const casa = { id: 7, operacion: 'alquiler', titulo: 'Casa <img src=x onerror=alert(1)>', descripcion: '<script>alert(1)</script>', tipo: 'Casa/Habitación', localidad: 'Humberto 1°',
  direccion: 'Calle "Prueba" 1', precio: null, moneda: 'ARS', estado: 'disponible', fotos: ['3/abc.jpg', '../otro/secreto.jpg', 'x" onerror="alert(1)'], video_url: 'javascript:alert(1)' };

const mensajeWA = vista => decodeURIComponent(/class="boton-wa" href="[^"]*text=([^"]+)"/.exec(vista)[1]);

test('solo pide las publicaciones visibles, con la clave pública y sin columnas internas', async () => {
  const w = await abrir();
  const [pub] = w.pedidos.filter(p => p.url.includes('/publicaciones?'));
  assert.match(pub.url, /publicado=eq\.true/);
  assert.doesNotMatch(pub.url, /inmueble_id|select=\*/);
  assert.equal(JSON.parse(Buffer.from(pub.opciones.headers.apikey.split('.')[1], 'base64url')).role, 'anon');
  assert.ok(w.pedidos.every(p => /\/rest\/v1\/(publicaciones|web_textos)\?/.test(p.url)));
  assert.match(w.ver(), /Pronto vas a ver propiedades/);
});

test('lo cargado en el sistema se muestra como texto, nunca como código', async () => {
  const w = await abrir({ filas: [casa], hash: '#/propiedad/7' });
  const vista = w.ver();
  assert.doesNotMatch(vista, /<script|<img src=x|onerror="alert|secreto|javascript:/);
  assert.match(vista, /&lt;img src=x/);
  assert.match(vista, /publicaciones\/3\/abc\.jpg/);
  assert.match(vista, /Consultar<\/div>/);
});

test('en un alquiler se leen los requisitos antes de escribir', async () => {
  const w = await abrir({ filas: [casa], requisitos: 'Recibo de sueldo\n\nGarantía', hash: '#/propiedad/7' });
  const vista = w.ver();
  assert.ok(vista.indexOf('Recibo de sueldo') < vista.indexOf('class="boton-wa"'));
  assert.match(mensajeWA(vista), /A-7.*Leí los requisitos para alquilar y los cumplo/);
  assert.equal(w.flotante().style.display, 'none');
  assert.match(w.ir('#/alquiler'), /Antes de consultar/);
  assert.equal(w.flotante().style.display, '');
});

test('sin requisitos cargados, o en una venta, el contacto es el normal', async () => {
  const sin = await abrir({ filas: [casa], hash: '#/propiedad/7' });
  assert.doesNotMatch(mensajeWA(sin.ver()), /requisitos/);
  const venta = await abrir({ filas: [{ ...casa, operacion: 'venta', precio: 98000, moneda: 'USD' }], requisitos: 'Garantía', hash: '#/propiedad/7' });
  assert.doesNotMatch(venta.ver(), /Garantía/);
  assert.match(venta.ver(), /US\$ 98\.000/);
});

test('una propiedad ya alquilada ofrece parecidas y no aparece destacada', async () => {
  const w = await abrir({ filas: [{ ...casa, estado: 'alquilada', destacada: true }], requisitos: 'Garantía', hash: '#/propiedad/7' });
  assert.match(w.ver(), /Consultar por parecidas/);
  assert.doesNotMatch(w.ver(), /Garantía/);
  assert.match(w.ir('#/'), /Pronto vas a ver/);
});

test('enlace a algo que ya no está, y base caída', async () => {
  const w = await abrir({ filas: [casa], hash: '#/propiedad/999' });
  assert.match(w.ver(), /ya no está publicada/);
  const caida = await abrir({ falla: true });
  assert.match(caida.ver(), /No pudimos cargar/);
  assert.match(caida.ver(), /Reintentar/);
});

test('los correos de acceso siguen llegando al portal del inquilino; una visita normal se queda', () => {
  const probar = hash => {
    let destino = null;
    vm.runInNewContext(reenvio, { window: { location: { hash, replace: u => { destino = u; } } } });
    return destino;
  };
  const portal = 'https://megaconsultora.github.io/inquilinos/';
  for (const h of ['#access_token=abc&type=recovery', '#access_token=abc&type=signup', '#error=access_denied&error_code=otp_expired'])
    assert.equal(probar(h), portal + h);
  for (const h of ['', '#/', '#/venta', '#/propiedad/7']) assert.equal(probar(h), null, h);
});

test('las distintas formas de escribir el pueblo son una sola y no se repite en la dirección', async () => {
  const w = await abrir();
  const ver = (localidad, direccion) => { const p = w.contexto.normalizar({ ...casa, localidad, direccion }); return [p.loc, p.dir]; };
  for (const loc of ['Humberto I', 'Humberto Primo', 'humberto 1º', 'Humberto 1°', 'Humberto 1'])
    assert.deepEqual(ver(loc, 'Rivadavia esq San Juan - Humberto 1º'), ['Humberto 1°', 'Rivadavia esq San Juan'], loc);
  // No se tocan otras localidades ni calles que se llaman parecido
  assert.deepEqual(ver('Rafaela', 'Humberto Primo 250'), ['Rafaela', 'Humberto Primo 250']);
  assert.deepEqual(ver('Humberto Primo', 'Belgrano 10 - Barrio Norte'), ['Humberto 1°', 'Belgrano 10 - Barrio Norte']);
  assert.equal(ver('Humberto Illia', '')[0], 'Humberto Illia');
});

test('el mensaje de WhatsApp identifica la propiedad y lleva su enlace, desde cualquiera de los dos botones', async () => {
  const w = await abrir({ filas: [{ ...casa, operacion: 'venta', titulo: 'Casa', direccion: 'Catamarca 366' }], hash: '#/propiedad/7' });
  const esperado = 'Hola, quiero consultar por la propiedad V-7: Casa (Catamarca 366, Humberto 1°).\nhttps://megaconsultora.github.io/#/propiedad/7';
  assert.equal(mensajeWA(w.ver()), esperado);
  assert.equal(decodeURIComponent(w.flotante().href.split('text=')[1]), esperado);
});
