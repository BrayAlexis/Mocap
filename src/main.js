import { DrawingUtils, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import { Quaternion, Vector3 } from 'three';
import { AJUSTES, FPS, avance, crearClip, escalaImagen, escalaProfundidad, percentil, pieMasBajo, posar, procesar } from './animacion.js';
import { borrarToma, guardarModelo, guardarToma, leerModelo, leerTomas } from './almacen.js';
import { Grabacion, MAX_CAMARAS, Vista, explicarError, listarCamaras } from './camaras.js';
import { Detector, analizarVideo, miniatura } from './detector.js';
import { tomaDemo } from './demo.js';
import { crearEscena } from './escena.js';
import { crearGLB, descargar, nombreArchivo } from './exportar.js';
import { Linea, formato } from './linea.js';
import { cargarModelo, personajeBasico } from './modelo.js';
import { Fusion, calibrar, energia, fusionar, muestraEn, nota, sincronizar } from './multivista.js';
import { Retarget, alturaCadera, reflejar, reflejarManos } from './retarget.js';
import { OneEuro } from './suavizado.js';

const $ = (id) => document.getElementById(id);
const escena = crearEscena($('panel3d'), personajeBasico());
const ajustes = { ...AJUSTES };
let espejoVivo = true; // cada toma recuerda su espejo; este es el de la cámara
let modo = 'vacio'; // vacio | vivo | toma
let tomas = [], actual = null, anim = null, sonando = false, t = 0, ocupado = false, cancelar = false;
let grabacion = null, cuenta = null;

function decir(texto, tipo = '') { $('estado').textContent = texto; $('estado').className = tipo; }
const fallo = (e) => { console.error(e); decir(e.message || String(e), 'error'); };
const leer = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const escribir = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const angulosDe = (toma) => toma?.vistas ?? (toma?.video ? [{ etiqueta: 'Cámara', video: toma.video, aspecto: toma.aspecto, muestras: toma.muestras, desfase: 0 }] : []);
const videoPrincipal = (toma) => toma.vistas?.[0]?.video ?? toma.video;

/* ---------- Teselas de video con sus puntos encima ---------- */
function crearTesela(video, etiqueta, principal) {
  const div = document.createElement('div'), lienzo = document.createElement('canvas'), chip = document.createElement('span'), dato = document.createElement('span');
  div.className = `tesela${principal ? ' principal' : ''}`;
  chip.className = 'tesela-etiqueta'; chip.textContent = `${principal ? '★ ' : ''}${etiqueta}`;
  dato.className = 'tesela-dato';
  div.append(video, lienzo, chip, dato);
  return { div, lienzo, dato, dibujo: new DrawingUtils(lienzo.getContext('2d')) };
}
function mostrarTeselas(teselas) {
  $('mosaico').dataset.n = teselas.length;
  $('mosaico').replaceChildren(...teselas.map((x) => x.div));
}
function dibujarPuntos(tesela, s, video) {
  const w = video.videoWidth || 1280, h = video.videoHeight || 720, { lienzo, dibujo } = tesela;
  if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
  lienzo.getContext('2d').clearRect(0, 0, w, h);
  if (!s?.i || !s.m) return;
  const p = Array.from({ length: 33 }, (_, k) => ({ x: s.i[k * 2], y: s.i[k * 2 + 1], z: 0, visibility: s.m[k * 4 + 3] }));
  const g = Math.max(2, h / 220);
  dibujo.drawConnectors(p, PoseLandmarker.POSE_CONNECTIONS.filter((c) => p[c.start].visibility > 0.4 && p[c.end].visibility > 0.4), { color: '#9fd3c3', lineWidth: g });
  dibujo.drawLandmarks(p.filter((q) => q.visibility > 0.4), { color: '#fff', fillColor: '#e5573b', radius: g, lineWidth: g / 3 });
  if (!s.hi || !ajustes.manos) return;
  for (let k = 0; k < 2; k++) {
    if (s.h[k * 84 + 3] < 0.5) continue;
    const q = Array.from({ length: 21 }, (_, j) => ({ x: s.hi[(k * 21 + j) * 2], y: s.hi[(k * 21 + j) * 2 + 1], z: 0 }));
    dibujo.drawConnectors(q, HandLandmarker.HAND_CONNECTIONS, { color: '#fff36b', lineWidth: g * 0.6 });
    dibujo.drawLandmarks(q, { color: '#fff36b', fillColor: '#182628', radius: g * 0.6, lineWidth: g / 4 });
  }
}

/* ---------- Cámaras en vivo ---------- */
let vistas = [], dispositivos = [], erroresCamara = {};
// Calibración guardada por cámara: giro y posición respecto a la cámara «ref».
let calibGuardada = leer('mocap.calibracion', null), fusionVivo = null, calibrando = null;

// La calibración de las cámaras abiertas, expresada respecto a la principal actual.
function calibPara(ids) {
  const c = calibGuardada;
  if (!c || ids.length < 2 || !c.porId[ids[0]]) return null;
  const base = c.porId[ids[0]], qb = new Quaternion(...base.R).invert(), tb = new Vector3(...base.T);
  const R = [], T = [], calidad = [];
  for (const id of ids) {
    const e = c.porId[id];
    if (!e) { R.push(null); T.push(null); calidad.push(null); continue; }
    R.push(qb.clone().multiply(new Quaternion(...e.R)).toArray());
    T.push(new Vector3(...e.T).sub(tb).applyQuaternion(qb).toArray());
    calidad.push(e.calidad);
  }
  return R.filter(Boolean).length > 1 ? { R, T, calidad } : null;
}
function prepararFusion() {
  const c = calibPara(vistas.map((v) => v.id));
  fusionVivo = c ? new Fusion(c) : null;
  raizVivo = null;
}

async function activarCamara() {
  try {
    if (!navigator.mediaDevices) throw new Error('Abre la página desde localhost o HTTPS para poder usar la cámara.');
    decir('Abriendo la cámara…');
    const guardadas = leer('mocap.camaras', []);
    if (!vistas.length) {
      // La primera vez se abre la cámara por defecto: así el navegador pide permiso y da los nombres.
      const v = new Vista(guardadas[0] ?? null, '');
      await v.abrir(1).catch(async (e) => { if (!guardadas[0]) throw e; v.id = null; await v.abrir(1); });
      vistas = [v];
      vigilar(v);
    }
    dispositivos = await listarCamaras();
    for (const id of guardadas.slice(1)) {
      if (vistas.length >= MAX_CAMARAS || vistas.some((v) => v.id === id) || !dispositivos.some((d) => d.deviceId === id)) continue;
      await anadirCamara(id, false);
    }
    vistas.forEach((v) => { v.etiqueta = etiquetaDe(v.id) || v.etiqueta; });
    await irAVivo();
  } catch (e) { fallo(new Error(explicarError(e))); pintar(); }
}
const etiquetaDe = (id) => { const i = dispositivos.findIndex((d) => d.deviceId === id); return i < 0 ? '' : dispositivos[i].label || `Cámara ${i + 1}`; };
function vigilar(v) {
  v.alPerderse(() => {
    if (!vistas.includes(v)) return;
    if (grabacion) detener();
    quitarCamara(v.id);
    decir(`Se desconectó «${v.etiqueta}».`, 'error');
  });
}
function guardarSeleccion() { escribir('mocap.camaras', vistas.map((v) => v.id)); }

async function anadirCamara(id, refrescar = true) {
  if (vistas.length >= MAX_CAMARAS) return decir(`Como máximo ${MAX_CAMARAS} cámaras a la vez.`, 'error');
  const v = new Vista(id, etiquetaDe(id));
  try {
    await v.abrir(vistas.length + 1);
    delete erroresCamara[id];
    vistas.push(v);
    vigilar(v);
    ajustarResolucion();
    if (modo === 'vivo') { v.tesela = crearTesela(v.video, v.etiqueta, false); await v.cargarDetector($('nivel').value); }
  } catch (e) { erroresCamara[id] = explicarError(e); v.destruir(); }
  guardarSeleccion(); prepararFusion();
  if (refrescar) { montarVivo(); pintar(); }
}
function quitarCamara(id) {
  const v = vistas.find((x) => x.id === id);
  if (!v) return;
  v.destruir();
  vistas = vistas.filter((x) => x !== v);
  guardarSeleccion(); ajustarResolucion(); prepararFusion();
  if (!vistas.length && modo === 'vivo') modo = 'vacio';
  montarVivo(); pintar();
}
function hacerPrincipalVivo(id) {
  const v = vistas.find((x) => x.id === id);
  if (!v || v === vistas[0]) return;
  vistas = [v, ...vistas.filter((x) => x !== v)];
  guardarSeleccion(); prepararFusion(); reiniciarVivo(); montarVivo(); pintar();
}
// Con varias cámaras USB se baja la resolución para que quepan en el ancho de banda.
function ajustarResolucion() {
  const [w, h] = [null, [1280, 720], [960, 540], [640, 480], [640, 480]][vistas.length] ?? [640, 480];
  for (const v of vistas) v.flujo?.getVideoTracks()[0]?.applyConstraints({ width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }).catch(() => {});
}

async function irAVivo() {
  modo = vistas.length ? 'vivo' : 'vacio';
  actual = null; anim = null; sonando = false;
  ajustes.espejo = $('espejo').checked = espejoVivo;
  soltarReproductores();
  reiniciarVivo(); prepararFusion();
  montarVivo(); pintar();
  if (modo === 'vivo') await cargarDetectores();
}
function montarVivo() {
  if (modo !== 'vivo') { if (modo === 'vacio') mostrarTeselas([]); return; }
  vistas.forEach((v, k) => { v.tesela = crearTesela(v.video, v.etiqueta, k === 0); v.tesela.div.classList.toggle('espejo', k === 0 && ajustes.espejo); v.video.play().catch(() => {}); });
  mostrarTeselas(vistas.map((v) => v.tesela));
}
async function cargarDetectores() {
  decir('Cargando la detección…');
  try {
    await Promise.all(vistas.map((v) => v.cargarDetector($('nivel').value)));
    decir(vistas.length > 1 && !fusionVivo ? 'Listo. Calibra las cámaras (pestaña Cámaras) para combinarlas.' : 'Listo. El personaje te sigue: pulsa Grabar cuando quieras.');
    if (vistas[0]?.det && !vistas[0].det.conManos) decir('Listo, pero sin dedos: falta el modelo de manos. Ejecuta npm run setup.', 'error');
  } catch (e) { fallo(e); }
  pintar();
}

/* Movimiento en vivo */
const filtro = new OneEuro(132), vivo = new Retarget(), posVivo = new Vector3();
const filtrosMano = [new OneEuro(84), new OneEuro(84)];
let pies = [], centroX = null, escZ = null, refZ = null, raizVivo = null;
function filtrarManos(h, seg) {
  if (!h) { filtrosMano.forEach((f) => f.reiniciar()); return null; }
  const r = new Float32Array(h.length);
  filtrosMano.forEach((f, k) => {
    const o = k * 84;
    if (h[o + 3] < 0.5) { f.reiniciar(); return; }
    f.corte = filtro.corte;
    r.set(f.filtrar(h.subarray(o, o + 84), seg), o);
    for (let j = o + 3; j < o + 84; j += 4) r[j] = h[j];
  });
  return r;
}
function reiniciarVivo() {
  filtro.reiniciar(); filtrosMano.forEach((f) => f.reiniciar()); vivo.reiniciar(); fusionVivo?.reiniciar();
  pies = []; centroX = null; escZ = refZ = null; raizVivo = null; posVivo.set(0, 0, 0);
}

function seguir() {
  const ahora = performance.now();
  let nuevo = false, principal = false;
  vistas.forEach((v, k) => {
    if (ocupado) return;
    const s = v.detectar(ahora, ajustes.manos);
    if (!s) return;
    nuevo = true; principal ||= k === 0;
    grabacion?.anotar(k, ahora, s);
    if (calibrando) calibrando.muestras[k].push({ ...s, t: (ahora - calibrando.t0) / 1000 });
    if (v.tesela) { dibujarPuntos(v.tesela, s, v.video); v.tesela.dato.textContent = `${Math.round(v.fps)} fps`; }
  });
  // Sin calibrar, solo cuenta la principal: las demás se ven, pero no mueven al personaje.
  if (!nuevo || (!fusionVivo && !principal)) return;
  const seg = ahora / 1000;
  const s = fusionVivo
    ? fusionVivo.fusionar(vistas.map((v) => (v.ultima && seg - v.ultima.t < 0.25 ? { ...v.ultima, aspecto: v.aspecto } : null)))
    : vistas[0]?.ultima;
  if (s?.m) moverVivo(s, seg);
}

function moverVivo(s, seg) {
  filtro.corte = 3.5 - ajustes.suavizado * 0.03;
  const m = filtro.filtrar(s.m, seg), h = filtrarManos(s.h, seg);
  const L = vivo.resolver(ajustes.espejo ? reflejar(m) : m, seg, ajustes, ajustes.espejo ? reflejarManos(h) : h);
  const signo = ajustes.espejo ? -1 : 1, asp = vistas[0].aspecto;
  let x = 0, y = alturaCadera(L), z = 0;
  if (s.r) {
    // Varias cámaras: la posición en la sala se mide; el punto de partida es donde empezaste.
    raizVivo ??= [...s.r];
    if (ajustes.desplazar) x = posVivo.x + ((s.r[0] - raizVivo[0]) * signo - posVivo.x) * 0.3;
    if (ajustes.profundidad) z = posVivo.z + (-(s.r[2] - raizVivo[2]) - posVivo.z) * 0.2;
  } else if (s.i) {
    if (ajustes.profundidad) {
      const e = escalaProfundidad(m, s.i, asp);
      if (e !== null) { escZ = escZ === null ? e : escZ + (e - escZ) * 0.12; refZ ??= escZ; }
      if (escZ !== null) z = avance(escZ, refZ);
    }
    if (ajustes.desplazar) {
      const cx = ((s.i[46] + s.i[48]) / 2 - 0.5) * asp * escalaImagen(m, s.i, asp) * signo;
      centroX = centroX === null ? cx : centroX + (cx - centroX) * 0.35;
      x = centroX;
    }
  }
  if (ajustes.desplazar && ajustes.piernas && s.i && Math.max(m[111], m[115]) > 0.5) {
    const p = pieMasBajo(s.i) * escalaImagen(m, s.i, asp);
    pies.push([seg, p]);
    while (pies[0][0] < seg - 1.2) pies.shift();
    y += Math.max(0, percentil(pies.map((v) => v[1]), 0.8) - p - 0.05);
  }
  escena.personaje.adaptador.aplicar(L, posVivo.set(x, y, z));
}

/* Calibración en vivo */
function empezarCalibracion() {
  if (vistas.length < 2 || calibrando || grabacion) return;
  let n = 3;
  const caja = $('cuenta');
  caja.hidden = false; caja.innerHTML = `${n}<small>Colócate donde te vean todas</small>`;
  const reloj = setInterval(() => {
    if (--n > 0) { caja.innerHTML = `${n}<small>Colócate donde te vean todas</small>`; return; }
    clearInterval(reloj);
    calibrando = { t0: performance.now(), muestras: vistas.map(() => []), ids: vistas.map((v) => v.id), aspectos: vistas.map((v) => v.aspecto) };
    const fin = performance.now() + 6000;
    const tic = setInterval(() => {
      const r = Math.ceil((fin - performance.now()) / 1000);
      if (r > 0) { caja.innerHTML = `${r}<small>Muévete: brazos, un paso, medio giro</small>`; return; }
      clearInterval(tic); caja.hidden = true;
      terminarCalibracion();
    }, 200);
  }, 1000);
  pintar();
}
function terminarCalibracion() {
  const c = calibrando;
  calibrando = null;
  if (!c || c.ids.join() !== vistas.map((v) => v.id).join()) return decir('Las cámaras cambiaron durante la calibración. Repítela.', 'error');
  const r = calibrar(c.muestras.map((muestras, k) => ({ muestras, aspecto: c.aspectos[k], desfase: 0 })));
  // Se guarda por cámara, respecto a la principal de este momento, y se suma a lo que hubiera.
  const previa = calibGuardada?.ref === c.ids[0] ? calibGuardada.porId : {};
  const porId = { ...previa, [c.ids[0]]: { R: [0, 0, 0, 1], T: [0, 0, 0], calidad: null } };
  c.ids.forEach((id, k) => { if (k && r.R[k]) porId[id] = { R: r.R[k], T: r.T[k], calidad: r.calidad[k] }; });
  calibGuardada = { ref: c.ids[0], porId };
  escribir('mocap.calibracion', calibGuardada);
  prepararFusion(); reiniciarVivo();
  const notas = r.calidad.slice(1).map(nota), peor = notas.find((x) => x.nivel === 'mala') ?? notas.find((x) => x.nivel === 'regular') ?? notas[0];
  decir(peor.nivel === 'buena' ? 'Cámaras calibradas. Ya se combinan para medir la profundidad.' : peor.texto, peor.nivel === 'mala' ? 'error' : peor.nivel === 'buena' ? 'exito' : '');
  pintar();
}

/* ---------- Grabación ---------- */
function alternarGrabar() {
  if (cuenta) { clearInterval(cuenta); cuenta = null; $('cuenta').hidden = true; decir('Grabación cancelada.'); return pintar(); }
  if (grabacion) return detener();
  if (modo !== 'vivo' || ocupado || calibrando) return;
  let n = +$('espera').value;
  if (!n) return empezar();
  $('cuenta').hidden = false; $('cuenta').innerHTML = `${n}<small>Colócate en posición</small>`;
  cuenta = setInterval(() => {
    if (--n > 0) { $('cuenta').innerHTML = `${n}<small>Colócate en posición</small>`; return; }
    clearInterval(cuenta); cuenta = null; $('cuenta').hidden = true;
    empezar();
  }, 1000);
  decir('Colócate en posición…');
  pintar();
}
function empezar() {
  if (!vistas.length) return pintar();
  try {
    grabacion = new Grabacion(vistas, +$('duracion').value);
    grabacion.foto = miniatura(vistas[0].video);
    decir(vistas.length > 1 ? `Grabando ${vistas.length} cámaras…` : 'Grabando…');
  } catch (e) { fallo(e); grabacion = null; }
  pintar();
}
async function detener() {
  const g = grabacion;
  if (!g) return;
  grabacion = null;
  pintar();
  try {
    const angulos = await g.detener(), dur = g.dur;
    angulos.forEach((a) => { a.dur = dur; });
    const base = { nombre: `Toma ${siguiente()}`, dur, aspecto: angulos[0].aspecto, miniatura: g.foto };
    let toma;
    if (angulos.length === 1) toma = await agregar({ ...base, muestras: angulos[0].muestras, video: angulos[0].video });
    else {
      // Si alguna cámara no está calibrada, se calibra con la propia toma.
      let calib = calibPara(angulos.map((a) => a.id));
      if (!calib || calib.R.some((r) => !r)) calib = calibrar(angulos);
      toma = await agregar({ ...base, video: null, vistas: angulos, calib, muestras: fusionar(angulos, calib, dur) });
    }
    await abrirToma(toma);
    if (anim) decir('Toma guardada. «Mejorar» la vuelve a analizar con el modelo más preciso.', 'exito');
  } catch (e) { fallo(e); }
}
const siguiente = () => 1 + Math.max(0, ...tomas.map((x) => +(/^Toma (\d+)$/.exec(x.nombre)?.[1] ?? 0)));

/* ---------- Tomas ---------- */
async function agregar(d) {
  const toma = { id: crypto.randomUUID(), creada: Date.now(), entrada: 0, salida: d.dur, mejorada: false, espejo: ajustes.espejo, ...d };
  tomas.push(toma);
  await guardar(toma);
  return toma;
}
const guardar = (x) => guardarToma(x).catch((e) => { console.error(e); decir('No pude guardar la toma en este navegador (¿sin espacio?). Expórtala antes de cerrar la página.', 'error'); });

let reproductores = [];
function soltarReproductores() {
  for (const r of reproductores) { r.video.pause(); r.video.removeAttribute('src'); r.video.load(); URL.revokeObjectURL(r.url); }
  reproductores = [];
}
function montarReproductores(toma) {
  soltarReproductores();
  reproductores = angulosDe(toma).map((a, k) => {
    const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
    const url = URL.createObjectURL(a.video);
    video.src = url;
    const tesela = crearTesela(video, a.etiqueta ?? `Ángulo ${k + 1}`, k === 0);
    tesela.div.classList.toggle('espejo', k === 0 && toma.espejo);
    return { video, url, tesela, angulo: a };
  });
  mostrarTeselas(reproductores.map((r) => r.tesela));
}

const energias = new WeakMap();
function cargarLinea() {
  if (!actual) return linea.cargar(null);
  const pistas = angulosDe(actual).length ? angulosDe(actual) : [{ etiqueta: 'Movimiento', muestras: actual.muestras, desfase: 0 }];
  linea.cargar({
    dur: actual.dur, entrada: actual.entrada, salida: actual.salida,
    pistas: pistas.map((a, k) => {
      if (!energias.has(a)) energias.set(a, energia(a.muestras, a.dur ?? a.muestras.at(-1)?.t ?? actual.dur));
      return { nombre: a.etiqueta ?? `Ángulo ${k + 1}`, energia: energias.get(a), desfase: a.desfase ?? 0 };
    }),
  });
  linea.tiempo = t;
}

async function abrirToma(toma) {
  if (grabacion || cuenta || calibrando) return;
  modo = 'toma'; actual = toma; sonando = false; t = toma.entrada;
  ajustes.espejo = $('espejo').checked = toma.espejo;
  montarReproductores(toma);
  recalcular(); cargarLinea(); irA(t); pintar();
  if (anim) decir(`«${toma.nombre}» lista para revisar.`);
  else decir('No se detectó ninguna persona en esta toma. Revisa la luz y que se vea el cuerpo completo.', 'error');
}
function recalcular() { anim = actual && procesar(actual, { ...ajustes, espejo: actual.espejo }); }

function reproducir(si = !sonando) {
  if (!anim) return;
  sonando = si;
  if (si && (t >= actual.salida - 0.02 || t < actual.entrada)) t = actual.entrada;
  sincronizarVideos(true);
  for (const r of reproductores) { if (si) r.video.play().catch(() => {}); else r.video.pause(); }
  $('play').querySelector('use').setAttribute('href', si ? '#i-pausa' : '#i-play');
  $('play').setAttribute('aria-label', si ? 'Pausar (Espacio)' : 'Reproducir (Espacio)');
}
function irA(x) { t = Math.min(actual?.dur ?? 0, Math.max(0, x)); sincronizarVideos(true); }
// Cada ángulo va por su lado según su desfase; si se separa del reloj, se corrige.
function sincronizarVideos(forzar = false) {
  reproductores.forEach((r, k) => {
    const obj = t + (k ? r.angulo.desfase ?? 0 : 0), dentro = obj >= 0 && obj <= (r.video.duration || Infinity);
    r.tesela.div.classList.toggle('fuera', !dentro);
    if (!dentro) { if (!r.video.paused) r.video.pause(); return; }
    if (sonando && r.video.paused) r.video.play().catch(() => {});
    if (forzar || Math.abs(r.video.currentTime - obj) > (sonando ? 0.12 : 0.02)) r.video.currentTime = obj;
  });
}

let previo = performance.now();
function avanzar(ahora) {
  const dt = Math.min(0.1, (ahora - previo) / 1000);
  previo = ahora;
  if (!actual) return;
  if (sonando) {
    t += dt;
    // El video principal manda: el personaje se ajusta a él para ir sincronizados.
    const p = reproductores[0]?.video;
    if (p && !p.paused && !p.seeking && Math.abs(p.currentTime - t) > 0.06) t = p.currentTime;
    if (t >= actual.salida || p?.ended) { t = actual.entrada; sincronizarVideos(true); }
    else sincronizarVideos();
  }
  linea.tiempo = t;
  $('reloj').textContent = `${formato(t)} / ${formato(actual.dur)}`;
  if (!anim) return;
  posar(escena.personaje, anim, t);
  reproductores.forEach((r, k) => {
    const s = muestraEn(r.angulo.muestras, t + (k ? r.angulo.desfase ?? 0 : 0), 0.2);
    dibujarPuntos(r.tesela, s, r.video);
  });
}
const paso = (d) => { if (!actual) return; if (sonando) reproducir(false); irA(Math.round((t + d) * FPS) / FPS); };

/* ---------- Varios ángulos en una toma ---------- */
function refusionar(toma, texto) {
  toma.muestras = fusionar(toma.vistas, toma.calib, toma.dur);
  if (toma === actual) { recalcular(); cargarLinea(); irA(t); }
  guardar(toma);
  if (texto) decir(texto);
  pintar();
}
function textoCalibracion(calib) {
  const notas = calib.calidad.slice(1).map(nota);
  return notas.find((x) => x.nivel !== 'buena')?.texto ?? 'Ángulos calibrados y combinados.';
}
function sincronizarToma(toma) {
  sincronizar(toma.vistas).forEach((s, k) => { toma.vistas[k].desfase = s.desfase; });
  toma.calib = calibrar(toma.vistas);
  refusionar(toma, `Sincronizado. ${textoCalibracion(toma.calib)}`);
}
function hacerPrincipalToma(toma, k) {
  const d = toma.vistas[k].desfase ?? 0;
  const v = toma.vistas.map((x) => ({ ...x, desfase: (x.desfase ?? 0) - d }));
  toma.vistas = [v[k], ...v.filter((_, j) => j !== k)];
  toma.vistas[0].desfase = 0;
  toma.aspecto = toma.vistas[0].aspecto;
  toma.calib = calibrar(toma.vistas);
  montarReproductores(toma);
  refusionar(toma, `«${toma.vistas[0].etiqueta}» es ahora la cámara principal.`);
}

/* ---------- Análisis de video ---------- */
const detectores = {};
const detector = (nivel) => (detectores[nivel] ??= Detector.crear(nivel).catch((e) => { delete detectores[nivel]; throw e; }));

async function conProgreso(texto, f) {
  if (ocupado || grabacion || cuenta || calibrando) return null;
  ocupado = true; cancelar = false;
  reproducir(false);
  $('progresoTexto').textContent = texto; $('barra').value = 0; $('progreso').hidden = false;
  decir(texto); pintar();
  try { return await f((p) => { $('barra').value = p; }, (x) => { $('progresoTexto').textContent = x; }); }
  catch (e) { fallo(e); return null; }
  finally { ocupado = false; $('progreso').hidden = true; pintar(); }
}
const analizar = (blob, avance) => detector('heavy').catch(() => detector('full'))
  .then((d) => analizarVideo(blob, d, { avance, cancelado: () => cancelar }));

async function importarVideos(lista) {
  const archivos = [...lista].slice(0, MAX_CAMARAS);
  if (!archivos.length) return;
  if (lista.length > MAX_CAMARAS) decir(`Solo se usan los ${MAX_CAMARAS} primeros videos.`, 'error');
  const nombre = (f) => f.name.replace(/\.[^.]+$/, '');
  const r = await conProgreso(`Analizando «${archivos[0].name}»…`, async (av, txt) => {
    const res = [];
    for (const [k, f] of archivos.entries()) {
      txt(archivos.length > 1 ? `Analizando ángulo ${k + 1} de ${archivos.length}: «${f.name}»…` : `Analizando «${f.name}»…`);
      const x = await analizar(f, (p) => av((k + p) / archivos.length));
      if (!x) return null;
      res.push(x);
    }
    return res;
  });
  if (!r) { if (cancelar) decir('Análisis cancelado.'); return; }
  if (r.length === 1) {
    await abrirToma(await agregar({ nombre: nombre(archivos[0]), video: new Blob([archivos[0]], { type: archivos[0].type }), espejo: false, mejorada: true, ...r[0] }));
    return;
  }
  const angulos = r.map((x, k) => ({ etiqueta: nombre(archivos[k]), video: new Blob([archivos[k]], { type: archivos[k].type }), muestras: x.muestras, aspecto: x.aspecto, dur: x.dur, desfase: 0 }));
  sincronizar(angulos).forEach((s, k) => { angulos[k].desfase = s.desfase; });
  const calib = calibrar(angulos), dur = angulos[0].dur;
  const toma = await agregar({ nombre: `Multicámara ${siguiente()}`, dur, aspecto: angulos[0].aspecto, video: null, vistas: angulos, calib, muestras: fusionar(angulos, calib, dur), miniatura: r[0].miniatura, espejo: false, mejorada: true });
  await abrirToma(toma);
  decir(`${angulos.length} ángulos sincronizados. ${textoCalibracion(calib)}`);
}

async function mejorar(toma) {
  const angulos = angulosDe(toma);
  const r = await conProgreso(`Mejorando «${toma.nombre}» con el modelo preciso…`, async (av, txt) => {
    const res = [];
    for (const [k, a] of angulos.entries()) {
      if (angulos.length > 1) txt(`Mejorando ángulo ${k + 1} de ${angulos.length}…`);
      const x = await analizar(a.video, (p) => av((k + p) / angulos.length));
      if (!x) return null;
      res.push(x);
    }
    return res;
  });
  if (!r) { if (cancelar) decir('Mejora cancelada. La toma sigue como estaba.'); return; }
  if (!r.some((x) => x.muestras.some((s) => s.m))) return decir('El modelo preciso no detectó a nadie. La toma sigue como estaba.', 'error');
  if (!toma.vistas) {
    toma.salida = toma.salida >= toma.dur - 0.05 ? r[0].dur : Math.min(toma.salida, r[0].dur);
    Object.assign(toma, { muestras: r[0].muestras, dur: r[0].dur, aspecto: r[0].aspecto, mejorada: true });
  } else {
    r.forEach((x, k) => { Object.assign(toma.vistas[k], { muestras: x.muestras, dur: x.dur }); energias.delete(toma.vistas[k]); });
    // Con datos mejores, la calibración de la propia toma suele mejorar: se queda la que tenga menos error.
    const nueva = calibrar(toma.vistas), error = (c) => c.calidad.slice(1).reduce((s, q) => s + (q?.grados ?? 99), 0);
    if (error(nueva) < error(toma.calib)) toma.calib = nueva;
    toma.muestras = fusionar(toma.vistas, toma.calib, toma.dur);
    toma.mejorada = true;
  }
  await guardar(toma);
  await abrirToma(toma);
}

/* ---------- Exportación ---------- */
async function exportar(lista, nombre) {
  try {
    const usados = new Set(), clips = [], destino = escena.personaje.nuevo();
    for (const x of lista) {
      const a = procesar(x, { ...ajustes, espejo: x.espejo });
      if (!a) continue;
      let n = nombreArchivo(x.nombre);
      for (let k = 2; usados.has(n); k++) n = `${nombreArchivo(x.nombre)}_${k}`;
      usados.add(n);
      clips.push(crearClip(n, a, x.entrada, x.salida, destino.adaptador));
    }
    if (!clips.length) throw new Error('No hay movimiento que exportar en esta toma.');
    const glb = await crearGLB(destino.raiz, clips);
    descargar(glb, `${nombre}.glb`);
    decir(`Descargado ${nombre}.glb con ${clips.length === 1 ? '1 animación' : `${clips.length} animaciones`} (${(glb.size / 1e6).toFixed(1)} MB).`, 'exito');
  } catch (e) { fallo(e); }
}

/* ---------- Personaje ---------- */
let propio = null; // { id: 'propio', nombre, datos, activo }
function pintarPersonaje() {
  $('personaje').replaceChildren(new Option('Básico (low-poly)', 'basico'), ...(propio ? [new Option(propio.nombre, 'propio')] : []));
  $('personaje').value = propio?.activo ? 'propio' : 'basico';
}
async function usarPersonaje(cual) {
  try {
    if (cual === 'propio' && propio) decir(`Cargando «${propio.nombre}»…`);
    escena.cambiarPersonaje(cual === 'propio' && propio ? await cargarModelo(propio.datos, propio.nombre) : personajeBasico());
    if (cual === 'propio' && propio) decir(`Personaje «${propio.nombre}» listo. Las exportaciones lo incluyen.`, 'exito');
  } catch (e) { fallo(e); }
}
async function subirModelo(archivo) {
  if (!archivo) return;
  try {
    decir(`Cargando «${archivo.name}»…`);
    const p = await cargarModelo(archivo, archivo.name); // si no sirve, falla antes de guardarlo
    escena.cambiarPersonaje(p);
    propio = { id: 'propio', nombre: archivo.name, datos: new Blob([archivo]), activo: true };
    pintarPersonaje();
    decir(`Personaje «${archivo.name}» listo. Las exportaciones lo incluyen.`, 'exito');
    await guardarModelo(propio).catch((e) => { console.error(e); decir('El personaje funciona, pero no pude guardarlo en el navegador: tendrás que cargarlo otra vez al volver.', 'error'); });
  } catch (e) { fallo(e); }
}

/* ---------- Interfaz ---------- */
const svg = (id) => `<svg><use href="#${id}"/></svg>`;
function icono(id, titulo, f, clase = '') {
  const b = document.createElement('button');
  b.className = `icono ${clase}`; b.innerHTML = svg(id); b.title = titulo; b.setAttribute('aria-label', titulo); b.onclick = f;
  return b;
}
function etiqueta(texto, fuerte = false) { const s = document.createElement('span'); s.className = `etiqueta${fuerte ? ' fuerte' : ''}`; s.textContent = texto; return s; }

function pintarLista() {
  const quieto = ocupado || !!grabacion || !!cuenta || !!calibrando;
  $('sinTomas').hidden = tomas.length > 0;
  $('numTomas').textContent = tomas.length || '';
  $('lista').replaceChildren(...[...tomas].reverse().map((x) => {
    const li = document.createElement('li');
    li.className = `toma${x === actual ? ' actual' : ''}`;
    const foto = document.createElement('button');
    foto.className = 'miniatura'; foto.title = 'Abrir y reproducir'; foto.disabled = quieto;
    if (x.miniatura) foto.style.backgroundImage = `url("${x.miniatura}")`; else foto.innerHTML = svg(x.video || x.vistas ? 'i-pelicula' : 'i-demo');
    foto.insertAdjacentHTML('beforeend', `<span class="duracion">${(x.salida - x.entrada).toFixed(1)} s</span>`);
    foto.onclick = () => abrirToma(x).then(() => reproducir(true));
    const nombre = document.createElement('input');
    nombre.value = x.nombre; nombre.setAttribute('aria-label', 'Nombre de la toma');
    nombre.onchange = () => { x.nombre = nombre.value.trim() || x.nombre; nombre.value = x.nombre; guardar(x); };
    const marcas = document.createElement('div');
    marcas.className = 'etiquetas';
    if (x.vistas) marcas.append(etiqueta(`${x.vistas.length} cámaras`, true));
    if (x.mejorada) marcas.append(etiqueta('Preciso'));
    if (!x.video && !x.vistas) marcas.append(etiqueta('Sin video'));
    const acciones = document.createElement('div');
    acciones.className = 'toma-acciones';
    if (videoPrincipal(x)) {
      if (!x.mejorada) acciones.append(icono('i-chispa', 'Mejorar con el modelo preciso', () => mejorar(x)));
      acciones.append(icono('i-pelicula', 'Descargar el video principal', () => {
        const v = videoPrincipal(x);
        descargar(v, `${nombreArchivo(x.nombre)}.${/mp4/.test(v.type) ? 'mp4' : /quicktime/.test(v.type) ? 'mov' : 'webm'}`);
      }));
    }
    acciones.append(icono('i-bajar', 'Exportar esta toma (.glb)', () => exportar([x], nombreArchivo(x.nombre))));
    const borrar = icono('i-papelera', 'Borrar', async (e) => {
      // Dos pulsaciones para borrar, sin ventanas emergentes.
      const b = e.currentTarget;
      if (!b.dataset.seguro) { b.dataset.seguro = 1; b.textContent = '¿Borrar?'; setTimeout(() => { if (b.isConnected) { delete b.dataset.seguro; b.innerHTML = svg('i-papelera'); } }, 2500); return; }
      await borrarToma(x.id).catch(fallo);
      tomas = tomas.filter((y) => y !== x);
      if (actual === x) await irAVivo();
      pintar();
    }, 'borrar');
    acciones.append(borrar);
    acciones.querySelectorAll('button').forEach((b) => { b.disabled = quieto; });
    const info = document.createElement('div');
    info.append(nombre, marcas);
    li.append(foto, info, acciones);
    return li;
  }));
}

function pintarDispositivos() {
  $('camNota').textContent = dispositivos.length ? `Elige hasta ${MAX_CAMARAS}. La ★ es la principal: la de frente, que manda en el encuadre.` : 'Activa la cámara para ver todas las que tienes conectadas.';
  const quieto = ocupado || !!grabacion || !!cuenta || !!calibrando;
  $('dispositivos').replaceChildren(...dispositivos.map((d, i) => {
    const k = vistas.findIndex((v) => v.id === d.deviceId), activa = k >= 0, li = document.createElement('li');
    li.className = `dispositivo${activa ? ' activo' : ''}`;
    const sw = document.createElement('label');
    sw.className = 'interruptor';
    sw.innerHTML = `<input type="checkbox" role="switch" ${activa ? 'checked' : ''} ${quieto || (!activa && vistas.length >= MAX_CAMARAS) ? 'disabled' : ''} aria-label="Usar ${d.label || `Cámara ${i + 1}`}"><span></span>`;
    sw.querySelector('input').onchange = (e) => (e.target.checked ? anadirCamara(d.deviceId) : quitarCamara(d.deviceId));
    const texto = document.createElement('div');
    const cal = calibPara(vistas.map((v) => v.id));
    const estado = erroresCamara[d.deviceId] ? `<small class="error">${erroresCamara[d.deviceId]}</small>`
      : activa ? `<small>${k === 0 ? 'Principal' : cal?.R[k] ? 'Calibrada' : 'Sin calibrar'} · ${vistas[k].video.videoWidth}×${vistas[k].video.videoHeight}</small>` : '<small>Sin usar</small>';
    texto.innerHTML = `<b></b>${estado}`;
    texto.querySelector('b').textContent = d.label || `Cámara ${i + 1}`;
    const estrella = document.createElement('button');
    estrella.className = 'estrella'; estrella.textContent = '★';
    estrella.setAttribute('aria-pressed', k === 0); estrella.title = k === 0 ? 'Cámara principal' : 'Hacer principal';
    estrella.disabled = !activa || k === 0 || quieto;
    estrella.onclick = () => hacerPrincipalVivo(d.deviceId);
    li.append(sw, texto, estrella);
    return li;
  }));
  $('cajaCalibrar').hidden = vistas.length < 2;
  const cal = calibPara(vistas.map((v) => v.id));
  $('estadoCalib').replaceChildren(...vistas.slice(1).map((v, j) => {
    const li = document.createElement('li'), q = cal?.calidad[j + 1], n = q ? nota(q) : { nivel: '', texto: 'Sin calibrar todavía.' };
    li.className = n.nivel; li.textContent = `${v.etiqueta}: ${n.texto}`;
    return li;
  }));
  $('calibrar').disabled = quieto || vistas.length < 2 || vistas.some((v) => !v.det);
  $('calibrar').lastChild.textContent = cal ? 'Volver a calibrar' : 'Calibrar';
}

function pintarAngulos() {
  const a = actual?.vistas;
  $('camVivo').hidden = modo === 'toma';
  $('camToma').hidden = modo !== 'toma';
  for (const id of ['angulos', 'camAcciones', 'camAyuda']) $(id).hidden = !a;
  $('camUna').hidden = !!a;
  if (!a) return;
  const quieto = ocupado || !!grabacion;
  $('angulos').replaceChildren(...a.map((v, k) => {
    const li = document.createElement('li');
    li.className = 'dispositivo activo';
    const q = actual.calib.calidad[k], n = k ? (q ? nota(q) : { texto: 'Sin calibrar' }) : { texto: 'Principal' };
    const texto = document.createElement('div');
    texto.innerHTML = '<b></b><small></small>';
    texto.querySelector('b').textContent = v.etiqueta;
    texto.querySelector('small').textContent = n.texto;
    const ajuste = document.createElement('div');
    ajuste.className = 'desfase';
    if (k) {
      const salida = document.createElement('output');
      salida.textContent = `${v.desfase >= 0 ? '+' : '−'}${Math.abs(v.desfase).toFixed(2)} s`;
      const mover = (d) => () => { v.desfase = Math.round((v.desfase + d) * FPS) / FPS; refusionar(actual); };
      ajuste.append(icono('i-atras', 'Un fotograma antes', mover(-1 / FPS)), salida, icono('i-adelante', 'Un fotograma después', mover(1 / FPS)));
      ajuste.querySelectorAll('button').forEach((b) => { b.disabled = quieto; });
    }
    const estrella = document.createElement('button');
    estrella.className = 'estrella'; estrella.textContent = '★';
    estrella.setAttribute('aria-pressed', k === 0); estrella.title = k === 0 ? 'Cámara principal' : 'Hacer principal';
    estrella.disabled = k === 0 || quieto;
    estrella.onclick = () => hacerPrincipalToma(actual, k);
    li.append(estrella, texto, ajuste);
    return li;
  }));
}

function pintar() {
  const quieto = ocupado || !!grabacion || !!cuenta || !!calibrando;
  $('bienvenida').hidden = modo !== 'vacio';
  $('sinVideo').hidden = !(modo === 'toma' && !reproductores.length);
  $('transporteVivo').hidden = modo === 'toma';
  $('transporteToma').hidden = $('linea').hidden = modo !== 'toma';
  $('grabar').disabled = modo !== 'vivo' || ocupado || !!calibrando || !vistas.some((v) => v.det);
  $('grabar').classList.toggle('activo', !!grabacion || !!cuenta);
  $('grabar').querySelector('span').textContent = grabacion ? 'Detener' : cuenta ? 'Cancelar' : 'Grabar';
  $('pistaVivo').textContent = modo !== 'vivo' ? 'Activa la cámara para grabar.' : vistas.length > 1 ? `${vistas.length} cámaras grabarán a la vez.` : 'También puedes pulsar R.';
  for (const id of ['nivel', 'espera', 'duracion', 'subir', 'subir2', 'activar', 'activar2', 'demo', 'volver', 'play', 'inicio', 'atras', 'adelante', 'marcaIn', 'marcaOut', 'personaje', 'cargarModelo', 'autoSinc', 'recalibrar']) $(id).disabled = quieto;
  $('exportar').disabled = quieto || !anim;
  $('exportarTodas').disabled = quieto || !tomas.length;
  $('volver').querySelector('span').textContent = vistas.length ? 'Volver a la cámara' : 'Cerrar toma';
  $('rec').hidden = !grabacion;
  $('activar').classList.toggle('activa', modo === 'vivo');
  const pastilla = $('modoEtiqueta');
  pastilla.className = `pastilla${modo === 'vivo' ? (grabacion ? ' vivo grabando' : ' vivo') : ''}`;
  pastilla.textContent = modo === 'vivo' ? `${grabacion ? 'Grabando' : 'En vivo'} · ${vistas.length === 1 ? '1 cámara' : `${vistas.length} cámaras${fusionVivo ? ' combinadas' : ''}`}` : modo === 'toma' ? actual.nombre : 'Sin fuente';
  if (actual) $('tramoTexto').textContent = `${formato(actual.entrada)} – ${formato(actual.salida)}`;
  if (modo === 'vivo') vistas.forEach((v, k) => v.tesela?.div.classList.toggle('espejo', k === 0 && ajustes.espejo));
  pintarDispositivos(); pintarAngulos(); pintarLista();
}

/* ---------- Eventos ---------- */
const linea = new Linea($('linea'), {
  alBuscar: (x) => { if (sonando) reproducir(false); irA(x); },
  alCambiarTramo: (a, b) => { actual.entrada = a; actual.salida = b; $('tramoTexto').textContent = `${formato(a)} – ${formato(b)}`; },
  alSoltarTramo: () => { guardar(actual); pintarLista(); },
  alMoverPista: (k, d) => { actual.vistas[k].desfase = d; sincronizarVideos(true); },
  alSoltarPista: () => refusionar(actual),
});

$('activar').onclick = $('activar2').onclick = () => (vistas.length ? irAVivo() : activarCamara());
$('nivel').onchange = () => modo === 'vivo' && cargarDetectores();
$('subir').onclick = $('subir2').onclick = () => $('archivo').click();
$('archivo').onchange = (e) => { importarVideos(e.target.files); e.target.value = ''; };
$('demo').onclick = async () => {
  const x = tomas.find((y) => y.nombre === 'Demostración') ?? await agregar({ ...tomaDemo(), espejo: false });
  await abrirToma(x); reproducir(true);
};
$('grabar').onclick = alternarGrabar;
$('calibrar').onclick = empezarCalibracion;
$('cancelar').onclick = () => { cancelar = true; };
$('volver').onclick = () => irAVivo().then(() => { if (!vistas.length) decir('Elige una fuente a la izquierda para empezar.'); }).catch(fallo);
$('play').onclick = () => reproducir();
$('inicio').onclick = () => { if (sonando) reproducir(false); irA(actual.entrada); };
$('atras').onclick = () => paso(-1 / FPS);
$('adelante').onclick = () => paso(1 / FPS);
const marcar = (campo) => {
  if (!actual) return;
  if (campo === 'entrada') actual.entrada = Math.max(0, Math.min(t, actual.salida - 0.2));
  else actual.salida = Math.min(actual.dur, Math.max(t, actual.entrada + 0.2));
  guardar(actual); cargarLinea(); pintar();
};
$('marcaIn').onclick = () => marcar('entrada');
$('marcaOut').onclick = () => marcar('salida');
$('autoSinc').onclick = () => actual?.vistas && sincronizarToma(actual);
$('recalibrar').onclick = () => { if (!actual?.vistas) return; actual.calib = calibrar(actual.vistas); refusionar(actual, textoCalibracion(actual.calib)); };
$('exportar').onclick = () => actual && exportar([actual], nombreArchivo(actual.nombre));
$('exportarTodas').onclick = () => exportar(tomas, 'mocap');
$('verHuesos').onchange = (e) => escena.verEsqueleto(e.target.checked);
$('encuadrar').onclick = escena.encuadrar;
$('suavizado').oninput = (e) => { ajustes.suavizado = +e.target.value; $('suavizadoV').textContent = e.target.value; };
$('suavizado').onchange = recalcular;
for (const id of ['desplazar', 'piernas', 'profundidad', 'manos']) $(id).onchange = (e) => { ajustes[id] = e.target.checked; escZ = refZ = null; raizVivo = null; recalcular(); };
$('espejo').onchange = (e) => {
  ajustes.espejo = e.target.checked;
  centroX = null; raizVivo = null;
  if (actual) { actual.espejo = ajustes.espejo; reproductores[0]?.tesela.div.classList.toggle('espejo', ajustes.espejo); guardar(actual); recalcular(); } else espejoVivo = ajustes.espejo;
  pintar();
};
$('cargarModelo').onclick = () => $('archivoModelo').click();
$('archivoModelo').onchange = (e) => { subirModelo(e.target.files[0]); e.target.value = ''; };
$('personaje').onchange = (e) => {
  if (propio) { propio.activo = e.target.value === 'propio'; guardarModelo(propio).catch(console.error); }
  usarPersonaje(e.target.value);
};
// Pestañas del inspector y qué mostrar en el escenario
for (const b of document.querySelectorAll('[data-pestana]')) b.onclick = () => {
  for (const x of document.querySelectorAll('[data-pestana]')) x.setAttribute('aria-selected', x === b);
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== b.dataset.pestana;
};
for (const b of document.querySelectorAll('[data-ver]')) b.onclick = () => {
  for (const x of document.querySelectorAll('[data-ver]')) x.setAttribute('aria-pressed', x === b);
  $('monitores').dataset.ver = b.dataset.ver;
  escribir('mocap.ver', b.dataset.ver);
};
document.querySelector(`[data-ver="${leer('mocap.ver', 'ambos')}"]`)?.click();
navigator.mediaDevices?.addEventListener?.('devicechange', async () => { if (dispositivos.length) { dispositivos = await listarCamaras(); pintar(); } });

addEventListener('keydown', (e) => {
  if (/^(input|select|textarea)$/i.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
  const k = e.key;
  if (e.target.tagName === 'BUTTON' && (k === ' ' || k === 'Enter')) return; // ya lo hace el propio botón
  if (k === 'r' || k === 'R') alternarGrabar();
  if (modo !== 'toma') return;
  if (k === ' ') { e.preventDefault(); reproducir(); }
  else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); paso((k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / FPS)); }
  else if (k === 'Home') { e.preventDefault(); irA(actual.entrada); }
  else if (k === 'End') { e.preventDefault(); irA(actual.salida); }
  else if (k === 'i' || k === 'I') marcar('entrada');
  else if (k === 'o' || k === 'O') marcar('salida');
});
addEventListener('beforeunload', (e) => { if (grabacion || ocupado) e.preventDefault(); });

function bucle(ahora) {
  requestAnimationFrame(bucle);
  try {
    if (modo === 'vivo') seguir(); else if (modo === 'toma') avanzar(ahora);
    if (grabacion) {
      const s = grabacion.segundos;
      $('recTiempo').textContent = `${s.toFixed(1)} s`;
      if (grabacion.max && s >= grabacion.max) detener();
    }
  } catch (e) { vistas.forEach((v) => { v.det = null; }); fallo(e); }
  escena.dibujar();
}
requestAnimationFrame(bucle);
leerModelo().then((m) => { propio = m ?? null; pintarPersonaje(); if (propio?.activo) usarPersonaje('propio'); }).catch(console.error);
leerTomas().then((v) => { tomas = v.sort((a, b) => a.creada - b.creada); pintar(); }).catch((e) => { console.error(e); pintar(); });
pintar();
