// Cámaras en vivo: hasta 4 a la vez. Cada una tiene su vídeo, su detector (MediaPipe sigue a la
// persona de un fotograma al siguiente, así que no se pueden compartir) y su grabador.
import { Detector } from './detector.js';

export const MAX_CAMARAS = 4;

// Sin permiso previo el navegador no da los nombres: por eso se llama después de abrir una.
export async function listarCamaras() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
}

// Con varias cámaras USB se baja la resolución: comparten el ancho de banda del puerto.
const RESOLUCION = [null, [1280, 720], [960, 540], [640, 480], [640, 480]];

export function explicarError(e) {
  return {
    NotAllowedError: 'El navegador no tiene permiso para usar la cámara. Actívalo en el icono junto a la dirección.',
    NotFoundError: 'No encontré esa cámara. ¿Se desconectó?',
    NotReadableError: 'La cámara está ocupada o el puerto USB no da para más. Cierra otras apps o conéctala en otro puerto.',
    OverconstrainedError: 'La cámara no admite esa configuración.',
  }[e?.name] ?? e?.message ?? String(e);
}

export class Vista {
  constructor(id, etiqueta) {
    this.id = id; this.etiqueta = etiqueta;
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
    this.flujo = null; this.det = null; this.ultima = null; this.cuadro = -1; this.previoMs = 0; this.fps = 0;
  }
  get aspecto() { return (this.video.videoWidth || 16) / (this.video.videoHeight || 9); }
  get lista() { return this.video.readyState >= 2; }

  async abrir(total = 1) {
    const [w, h] = RESOLUCION[total] ?? RESOLUCION[1];
    const flujo = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { ...(this.id ? { deviceId: { exact: this.id } } : {}), width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } },
    });
    this.cerrar();
    this.flujo = flujo;
    const pista = flujo.getVideoTracks()[0];
    this.id ||= pista.getSettings().deviceId;
    this.etiqueta ||= pista.label;
    this.video.srcObject = flujo;
    await this.video.play();
    return this;
  }
  alPerderse(f) { this.flujo?.getVideoTracks()[0]?.addEventListener('ended', f); }
  async cargarDetector(nivel) { this.det?.cerrar(); this.det = null; this.det = await Detector.crear(nivel); }
  cerrar() {
    this.flujo?.getTracks().forEach((p) => p.stop());
    this.flujo = null; this.video.srcObject = null; this.ultima = null; this.cuadro = -1;
  }
  destruir() { this.cerrar(); this.det?.cerrar(); this.det = null; }

  // Analiza el fotograma actual si es nuevo. Devuelve la muestra o null.
  detectar(ahora, manos) {
    if (!this.det || !this.lista || this.video.currentTime === this.cuadro) return null;
    this.cuadro = this.video.currentTime;
    const dt = this.previoMs ? ahora - this.previoMs : 33;
    this.fps += (1000 / Math.max(1, dt) - this.fps) * 0.1;
    this.previoMs = ahora;
    const s = this.det.detectar(this.video, dt, manos);
    this.ultima = { t: ahora / 1000, ...s };
    return this.ultima;
  }
}

// Grabación de todas las vistas a la vez, con el mismo reloj.
export class Grabacion {
  constructor(vistas, max) {
    const tipo = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
    const bits = vistas.length > 1 ? 3e6 : 6e6;
    this.max = max; this.t0 = performance.now();
    this.vistas = vistas.map((v) => {
      const rec = new MediaRecorder(v.flujo, { mimeType: tipo, videoBitsPerSecond: bits });
      const g = { vista: v, rec, trozos: [], muestras: [], aspecto: v.aspecto, etiqueta: v.etiqueta, id: v.id };
      g.listo = new Promise((ok) => { rec.onstop = ok; });
      rec.ondataavailable = (e) => e.data.size && g.trozos.push(e.data);
      return g;
    });
    this.vistas[0].rec.onstart = () => { this.t0 = performance.now(); this.vistas.forEach((g) => { g.muestras = []; }); };
    this.vistas.forEach((g) => g.rec.start(1000));
  }
  get segundos() { return (performance.now() - this.t0) / 1000; }
  anotar(k, ahora, s) { this.vistas[k]?.muestras.push({ ...s, t: (ahora - this.t0) / 1000 }); }
  async detener() {
    this.dur = this.segundos;
    this.vistas.forEach((g) => g.rec.state !== 'inactive' && g.rec.stop());
    await Promise.all(this.vistas.map((g) => g.listo));
    return this.vistas.map((g) => ({ etiqueta: g.etiqueta, id: g.id, aspecto: g.aspecto, muestras: g.muestras, desfase: 0, video: new Blob(g.trozos, { type: g.rec.mimeType }) }));
  }
}
