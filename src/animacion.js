// De muestras crudas a animación lista para reproducir o exportar.
import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';
import { ANIMADOS } from './adaptador.js';
import { PUNTOS_MANO, Retarget, alturaCadera, reflejar, reflejarManos } from './retarget.js';
import { gaussiana, gaussianaPonderada, rellenarTapados, remuestrear } from './suavizado.js';

export const FPS = 30;
export const AJUSTES = { suavizado: 40, espejo: true, piernas: true, desplazar: true, profundidad: true, manos: true };

// Metros por unidad de imagen: compara el torso en metros con el torso en pantalla.
export function escalaImagen(m, img, aspecto) {
  const d = (a, b, f, sx) => Math.hypot((f(a, 0) - f(b, 0)) * sx, f(a, 1) - f(b, 1));
  const w = (i, k) => m[i * 4 + k], v = (i, k) => img[i * 2 + k];
  const pares = [[11, 23], [12, 24], [11, 24], [12, 23]];
  const sw = pares.reduce((s, [a, b]) => s + d(a, b, w, 1), 0), si = pares.reduce((s, [a, b]) => s + d(a, b, v, aspecto), 0);
  return si > 1e-4 ? sw / si : 1;
}
// Distancia focal de una webcam típica (unos 45° de campo vertical), en altos de imagen.
export const FOCO = 1.2;
// Igual que escalaImagen, pero se queda con el segmento menos escorzado (hombros, caderas o costados):
// al inclinarse o girarse, alguno sigue de frente a la cámara y la distancia no salta.
export function escalaProfundidad(m, img, aspecto) {
  let min = Infinity;
  for (const [a, b] of [[11, 12], [23, 24], [11, 23], [12, 24]]) {
    const sw = Math.hypot(m[a * 4] - m[b * 4], m[a * 4 + 1] - m[b * 4 + 1], m[a * 4 + 2] - m[b * 4 + 2]);
    const si = Math.hypot((img[a * 2] - img[b * 2]) * aspecto, img[a * 2 + 1] - img[b * 2 + 1]);
    if (si > 1e-3) min = Math.min(min, sw / si);
  }
  return Number.isFinite(min) ? min : null;
}
// Acercarse a la cámara es avanzar (+Z). Se limita a ±3 m para que un fallo del detector no lance al personaje.
export const avance = (esc, ref) => Math.max(-3, Math.min(3, FOCO * (ref - esc)));
export const pieMasBajo =(img) => Math.max(...[27, 28, 29, 30, 31, 32].map((i) => img[i * 2 + 1]));
export function percentil(v, p) { const o = [...v].sort((a, b) => a - b); return o[Math.min(o.length - 1, Math.floor(o.length * p))]; }

export function procesar(toma, aj = AJUSTES) {
  const r = remuestrear(toma.muestras, toma.dur, FPS);
  if (!r) return null;
  const { n, m, img, h, r: sala } = r;
  rellenarTapados(m, Math.round(FPS * 0.6));
  const sigma = (aj.suavizado / 100) * 0.1 * FPS;
  for (let c = 0; c < 132; c++) {
    if (c % 4 === 3) continue;
    const s = gaussiana(m.map((x) => x[c]), sigma);
    for (let i = 0; i < n; i++) m[i][c] = s[i];
  }
  // Manos: huecos cortos rellenos y suavizado que ignora los fotogramas en que no se vieron.
  rellenarTapados(h, Math.round(FPS * 0.4), 0.5, 2 * PUNTOS_MANO);
  const vistas = [0, 1].map((k) => h.map((x) => (x[k * PUNTOS_MANO * 4 + 3] >= 0.5 ? 1 : 0)));
  for (let c = 0; c < 2 * PUNTOS_MANO * 4; c++) {
    if (c % 4 === 3) continue;
    const s = gaussianaPonderada(h.map((x) => x[c]), vistas[Math.floor(c / (PUNTOS_MANO * 4))], Math.max(1, sigma));
    for (let i = 0; i < n; i++) h[i][c] = s[i];
  }

  // Traslación: la cámara no mide metros, así que se estima con el tamaño del torso.
  const esc = gaussiana(m.map((x, i) => escalaImagen(x, img[i], toma.aspecto)), FPS * 0.3);
  const cx = gaussiana(img.map((v, i) => ((v[46] + v[48]) / 2 - 0.5) * toma.aspecto * esc[i]), Math.max(1, sigma));
  const pies = gaussiana(img.map((v, i) => pieMasBajo(v) * esc[i]), Math.min(sigma, 1.2));
  const x0 = percentil(cx, 0.5), ventana = Math.round(FPS * 0.7);
  // Profundidad: más lejos se ve más pequeño. Se suaviza más porque el tamaño aparente tiembla.
  const crudo = m.map((x, i) => escalaProfundidad(x, img[i], toma.aspecto));
  const valido = crudo.filter((e) => e !== null), e0 = valido.length ? percentil(valido, 0.5) : 1;
  const prof = gaussiana(crudo.map((e) => e ?? e0), FPS * 0.4);
  // Con varias cámaras calibradas, la posición en la sala se mide: sustituye a las dos estimaciones.
  const sx = sala && gaussiana(sala.map((v) => v[0]), Math.max(1, sigma)), sz = sala && gaussiana(sala.map((v) => v[2]), Math.max(1.5, sigma));
  const sx0 = sala && percentil(sx, 0.5), sz0 = sala && percentil(sz, 0.5);

  const ret = new Retarget(), q = {}, pos = new Float32Array(n * 3);
  for (const h of ANIMADOS) q[h.corto] = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const L = ret.resolver(aj.espejo ? reflejar(m[i]) : m[i], i / FPS, aj, aj.espejo ? reflejarManos(h[i]) : h[i]);
    let y = alturaCadera(L), x = 0, z = 0;
    if (aj.profundidad) z = sala ? -(sz[i] - sz0) : avance(prof[i], e0);
    if (aj.desplazar) {
      x = (sala ? sx[i] - sx0 : cx[i] - x0) * (aj.espejo ? -1 : 1);
      const visibles = Math.max(m[i][27 * 4 + 3], m[i][28 * 4 + 3]) > 0.5;
      if (aj.piernas && visibles) {
        const suelo = percentil(pies.slice(Math.max(0, i - ventana), i + ventana + 1), 0.8);
        y += Math.max(0, suelo - pies[i] - 0.035);
      }
    }
    pos.set([x, y, z], i * 3);
    for (const h of ANIMADOS) {
      const a = q[h.corto], v = L[h.corto].toArray();
      // q y -q son la misma rotación: se elige la continua para que la interpolación no dé la vuelta.
      if (i && v.reduce((s, c, k) => s + c * a[(i - 1) * 4 + k], 0) < 0) for (let k = 0; k < 4; k++) v[k] *= -1;
      a.set(v, i * 4);
    }
  }
  return { n, q, pos };
}

// Las rotaciones son las de nuestro esqueleto; el adaptador del personaje las traduce a sus huesos.
const Lt = Object.fromEntries(ANIMADOS.map((h) => [h.corto, new Quaternion()])), qb = new Quaternion(), va = new Vector3(), vb = new Vector3();
export function posar(personaje, anim, t) {
  const f = Math.min(anim.n - 1, Math.max(0, t * FPS)), i = Math.min(anim.n - 2, Math.floor(f)), k = f - i;
  for (const c in anim.q) Lt[c].fromArray(anim.q[c], i * 4).slerp(qb.fromArray(anim.q[c], i * 4 + 4), k);
  personaje.adaptador.aplicar(Lt, va.fromArray(anim.pos, i * 3).lerp(vb.fromArray(anim.pos, i * 3 + 3), k));
}

export function crearClip(nombre, anim, entrada, salida, adaptador) {
  const a = Math.max(0, Math.round(entrada * FPS)), b = Math.max(a + 2, Math.min(anim.n, Math.round(salida * FPS) + 1));
  const n = Math.min(b, anim.n) - a, tiempos = Array.from({ length: n }, (_, i) => i / FPS);
  const { lista, cadera } = adaptador, q = lista.map(() => new Quaternion()), p = new Vector3();
  const rot = lista.map(() => new Float32Array(n * 4)), pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (const c in anim.q) Lt[c].fromArray(anim.q[c], (a + i) * 4);
    adaptador.convertir(Lt, va.fromArray(anim.pos, (a + i) * 3), q, p);
    p.toArray(pos, i * 3);
    lista.forEach((e, j) => {
      if (i && q[j].dot(qb.fromArray(rot[j], (i - 1) * 4)) < 0) q[j].set(-q[j].x, -q[j].y, -q[j].z, -q[j].w);
      q[j].toArray(rot[j], i * 4);
    });
  }
  const pistas = [new VectorKeyframeTrack(`${cadera.name}.position`, tiempos, pos)];
  lista.forEach((e, j) => pistas.push(new QuaternionKeyframeTrack(`${e.hueso.name}.quaternion`, tiempos, rot[j])));
  return new AnimationClip(nombre, -1, pistas);
}
