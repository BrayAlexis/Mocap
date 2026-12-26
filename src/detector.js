// MediaPipe: Pose Landmarker (33 puntos del cuerpo) y Hand Landmarker (21 por mano).
import { FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

const base = new URL('.', document.baseURI).href;
export const NIVELES = { lite: 'Rápido', full: 'Equilibrado', heavy: 'Preciso' };
const LADO = 256; // píxeles de cada recorte de mano
let motor;

const hay = (ruta) => fetch(ruta, { method: 'HEAD' }).then((r) => r.ok, () => false);
async function crearTarea(Tarea, opciones) {
  try { return await Tarea.createFromOptions(motor, opciones('GPU')); }
  catch (e) {
    console.warn('Sin GPU para MediaPipe; se usa la CPU.', e);
    return Tarea.createFromOptions(motor, opciones('CPU'));
  }
}

export class Detector {
  static async crear(nivel) {
    const ruta = `${base}models/pose_landmarker_${nivel}.task`, rutaMano = `${base}models/hand_landmarker.task`;
    if (!(await hay(ruta))) throw new Error(`Falta el modelo «${NIVELES[nivel]}». Cierra el servidor y ejecuta: npm run setup`);
    motor ??= await FilesetResolver.forVisionTasks(`${base}wasm`);
    const d = new Detector();
    d.reloj = 0;
    d.pose = await crearTarea(PoseLandmarker, (delegate) => ({
      baseOptions: { modelAssetPath: ruta, delegate }, runningMode: 'VIDEO', numPoses: 1,
      minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
    }));
    // Sin el modelo de manos la página sigue funcionando, solo que sin dedos.
    if (await hay(rutaMano)) {
      // Hasta 4: si las manos se juntan, cada recorte puede ver las dos.
      d.mano = await crearTarea(HandLandmarker, (delegate) => ({
        baseOptions: { modelAssetPath: rutaMano, delegate }, runningMode: 'VIDEO', numHands: 4,
        minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      }));
      d.lienzo = document.createElement('canvas');
      d.lienzo.width = 2 * LADO; d.lienzo.height = LADO;
      d.ctx = d.lienzo.getContext('2d', { willReadFrequently: true });
    } else console.warn('Falta public/models/hand_landmarker.task: no se detectarán los dedos. Ejecuta npm run setup.');
    return d;
  }
  get conManos() { return !!this.mano; }

  // dt: milisegundos desde el fotograma anterior. MediaPipe exige un reloj que siempre avance.
  detectar(imagen, dt, manos = true) {
    this.reloj += Math.max(1, dt);
    const r = this.pose.detectForVideo(imagen, this.reloj);
    const w = r.worldLandmarks[0], p = r.landmarks[0];
    if (!w) return { m: null, i: null, h: null, hi: null };
    const m = new Float32Array(132), i = new Float32Array(66);
    for (let k = 0; k < 33; k++) {
      m.set([w[k].x, w[k].y, w[k].z, p[k].visibility ?? 1], k * 4);
      i.set([p[k].x, p[k].y], k * 2);
    }
    return { m, i, ...(manos && this.mano ? this._manos(imagen, p) : { h: null, hi: null }) };
  }

  // Recorta cada mano alrededor de la muñeca que da la pose y pone los dos recortes juntos:
  // una sola llamada, y la mano ocupa muchos más píxeles que en el fotograma entero.
  _manos(imagen, p) {
    const W = imagen.videoWidth || imagen.width, H = imagen.videoHeight || imagen.height;
    const px = (j) => [p[j].x * W, p[j].y * H];
    const ctx = this.ctx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 2 * LADO, LADO);
    const cajas = [0, 1].map((k) => {
      if ((p[15 + k].visibility ?? 1) < 0.3) return null;
      const [mx, my] = px(15 + k), [cx0, cy0] = px(13 + k), [ix, iy] = px(19 + k), [qx, qy] = px(17 + k);
      const nx = (ix + qx) / 2, ny = (iy + qy) / 2;
      const lado = Math.max(48, 1.5 * Math.hypot(mx - cx0, my - cy0), 4.5 * Math.hypot(nx - mx, ny - my));
      const caja = { x: nx - lado / 2, y: ny - lado / 2, lado, muneca: [(mx - nx) / lado + 0.5, (my - ny) / lado + 0.5] };
      ctx.drawImage(imagen, caja.x, caja.y, lado, lado, k * LADO, 0, LADO, LADO);
      return caja;
    });
    if (!cajas[0] && !cajas[1]) return { h: null, hi: null };
    this.relojMano = Math.max((this.relojMano ?? 0) + 1, this.reloj);
    const r = this.mano.detectForVideo(this.lienzo, this.relojMano);
    const h = new Float32Array(2 * 21 * 4), hi = new Float32Array(2 * 21 * 2);
    let alguna = false;
    cajas.forEach((caja, k) => {
      if (!caja) return;
      // De las manos dentro de este recorte, la que tiene la muñeca más cerca de la de la pose.
      let mejor = -1, dist = 0.35;
      r.landmarks.forEach((l, j) => {
        const u = l[0].x * 2 - k, v = l[0].y;
        if (u < 0 || u > 1) return;
        const d = Math.hypot(u - caja.muneca[0], v - caja.muneca[1]);
        if (d < dist) { dist = d; mejor = j; }
      });
      if (mejor < 0) return;
      alguna = true;
      // No se usa la etiqueta izquierda/derecha de MediaPipe: el recorte ya dice de qué muñeca es.
      const lw = r.worldLandmarks[mejor], li = r.landmarks[mejor];
      for (let j = 0; j < 21; j++) {
        h.set([lw[j].x, lw[j].y, lw[j].z, 1], (k * 21 + j) * 4);
        hi.set([(caja.x + (li[j].x * 2 - k) * caja.lado) / W, (caja.y + li[j].y * caja.lado) / H], (k * 21 + j) * 2);
      }
    });
    return alguna ? { h, hi } : { h: null, hi: null };
  }
  cerrar() { this.pose.close(); this.mano?.close(); }
}

const espera = (el, evento, ms) => new Promise((ok, mal) => {
  const fin = () => { limpiar(); ok(); }, err = () => { limpiar(); mal(new Error('El navegador no puede leer este video. Prueba con MP4 (H.264) o WebM.')); };
  const reloj = setTimeout(fin, ms);
  const limpiar = () => { clearTimeout(reloj); el.removeEventListener(evento, fin); el.removeEventListener('error', err); };
  el.addEventListener(evento, fin); el.addEventListener('error', err);
});

export async function abrirVideo(blob) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.src = URL.createObjectURL(blob);
  await espera(v, 'loadeddata', 15000);
  if (!v.videoWidth) throw new Error('No encontré imagen en ese archivo. Prueba con MP4 (H.264) o WebM.');
  // Los WebM grabados por el navegador no traen duración: saltar al final obliga a calcularla.
  if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await espera(v, 'durationchange', 8000); }
  if (!Number.isFinite(v.duration)) v.dur = v.currentTime; else v.dur = v.duration;
  return v;
}

// Recorre el video fotograma a fotograma, sin saltarse ninguno aunque el equipo sea lento.
// Fotograma pequeño en JPEG para la biblioteca de tomas.
export function miniatura(fuente, ancho = 192) {
  const w = fuente.videoWidth || fuente.width, h = fuente.videoHeight || fuente.height;
  if (!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = ancho; c.height = Math.round((ancho * h) / w);
  c.getContext('2d').drawImage(fuente, 0, 0, c.width, c.height);
  try { return c.toDataURL('image/jpeg', 0.72); } catch { return null; }
}

export async function analizarVideo(blob, detector, { fps = 30, avance, cancelado }) {
  const v = await abrirVideo(blob), muestras = [], n = Math.floor(v.dur * fps);
  let foto = null;
  try {
    for (let k = 0; k <= n; k++) {
      if (cancelado()) return null;
      const t = Math.min(k / fps, Math.max(0, v.dur - 0.01));
      if (Math.abs(v.currentTime - t) > 1e-4) { const listo = espera(v, 'seeked', 4000); v.currentTime = t; await listo; }
      muestras.push({ t: k / fps, ...detector.detectar(v, 1000 / fps) });
      if (k === Math.floor(n / 3)) foto = miniatura(v);
      avance(k / Math.max(1, n));
      if (k % 4 === 0) await new Promise((r) => setTimeout(r));
    }
    return { muestras, dur: v.dur, aspecto: v.videoWidth / v.videoHeight, miniatura: foto };
  } finally { URL.revokeObjectURL(v.src); }
}
