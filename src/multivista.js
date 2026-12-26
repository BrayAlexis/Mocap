// Varias cámaras: sincronización, calibración y fusión de lo que ve cada una.
//
// Todo va en coordenadas de cámara de MediaPipe (x a la derecha, y hacia abajo, z alejándose)
// y referido a la cámara principal (vista 0). La calibración no necesita tablero: compara tu
// esqueleto visto por cada cámara. Al fusionar, cada cámara pesa mucho en lo que ve de frente
// (x, y) y poco en su profundidad (z), que es lo que peor estima: la de lado corrige la profundidad
// de la de frente y al revés.
//
// calib = { R: [[x, y, z, w], …], T: [[x, y, z], …], calidad: [{ grados, cm, cuadros }, …] }
// R[k] gira de la cámara k a la principal y T[k] es dónde está la cámara k vista desde la principal.
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { FOCO, escalaProfundidad } from './animacion.js';
import { PUNTOS_MANO, cambiarLados } from './retarget.js';

const FIABLES = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const PROFUNDIDAD = 0.15; // cuánto se fía cada cámara de su propia z frente a su x, y
const MANO = PUNTOS_MANO * 4;

/* ---------- Muestras en un instante ---------- */

// Muestra de una vista en el tiempo t: interpola entre las dos más cercanas si ambas tienen pose.
export function muestraEn(muestras, t, tolerancia = 0.12) {
  let a = 0, b = muestras.length - 1;
  if (b < 0 || t < muestras[0].t - tolerancia || t > muestras[b].t + tolerancia) return null;
  while (b - a > 1) { const c = (a + b) >> 1; if (muestras[c].t <= t) a = c; else b = c; }
  const A = muestras[a], B = muestras[b];
  if (A.m && B.m && B.t > A.t && t >= A.t && t <= B.t && B.t - A.t < 2 * tolerancia) {
    const f = (t - A.t) / (B.t - A.t);
    const mezcla = (x, y) => x.map((v, j) => v + (y[j] - v) * f);
    return { m: mezcla(A.m, B.m), i: mezcla(A.i, B.i), h: f < 0.5 ? A.h : B.h, hi: f < 0.5 ? A.hi : B.hi };
  }
  const C = Math.abs(A.t - t) <= Math.abs(B.t - t) ? A : B;
  return C.m && Math.abs(C.t - t) <= tolerancia ? C : null;
}

/* ---------- Rotación entre dos esqueletos (método de Horn) ---------- */

// Rotación q que mejor lleva los puntos b sobre los a: a ≈ q·b. Devuelve también el error medio.
function rotacionHorn(a, b, w) {
  const S = Array.from({ length: 3 }, () => [0, 0, 0]);
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += w[i];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r][c] += w[i] * b[i].getComponent(r) * a[i].getComponent(c);
  }
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, -xx - yy + zz],
  ];
  // Autovector del mayor autovalor por iteración de potencia (desplazada para que sea positiva).
  const d = N.flat().reduce((s, v) => s + Math.abs(v), 0) + 1e-9;
  let v = [1, 0, 0, 0];
  for (let it = 0; it < 80; it++) {
    const n = N.map((fila, r) => fila.reduce((s, x, c) => s + x * v[c], 0) + d * v[r]);
    const l = Math.hypot(...n);
    v = n.map((x) => x / l);
  }
  const q = new Quaternion(v[1], v[2], v[3], v[0]).normalize();
  let err = 0;
  for (let i = 0; i < a.length; i++) err += w[i] * b[i].clone().applyQuaternion(q).distanceTo(a[i]);
  return { q, err: total > 0 ? err / total : Infinity };
}

const puntos = (m, idx = FIABLES) => idx.map((j) => new Vector3(m[j * 4], m[j * 4 + 1], m[j * 4 + 2]));
const pesos = (ma, mb, idx = FIABLES) => idx.map((j) => Math.min(ma[j * 4 + 3], mb[j * 4 + 3]));

// Rotación de b a a probando también con izquierda y derecha cambiadas (las cámaras de lado se confunden).
function alinear(ma, mb) {
  const w = pesos(ma, mb);
  if (w.reduce((s, x) => s + x, 0) < 3) return null;
  const A = puntos(ma), r1 = rotacionHorn(A, puntos(mb), w), r2 = rotacionHorn(A, puntos(cambiarLados(mb)), w);
  return r2.err < r1.err * 0.8 ? { ...r2, cambiada: true } : { ...r1, cambiada: false };
}

// Media robusta de rotaciones: descarta las que se alejan mucho y vuelve a promediar.
function mediaRotaciones(qs) {
  const media = (lista) => {
    const s = [0, 0, 0, 0];
    for (const q of lista) {
      const signo = q.x * lista[0].x + q.y * lista[0].y + q.z * lista[0].z + q.w * lista[0].w < 0 ? -1 : 1;
      s[0] += q.x * signo; s[1] += q.y * signo; s[2] += q.z * signo; s[3] += q.w * signo;
    }
    return new Quaternion(...s).normalize();
  };
  let m = media(qs);
  for (let it = 0; it < 2; it++) {
    const ang = qs.map((q) => q.angleTo(m)), corte = Math.max(0.17, 2.5 * [...ang].sort((a, b) => a - b)[ang.length >> 1]);
    const buenas = qs.filter((_, i) => ang[i] <= corte);
    if (buenas.length) m = media(buenas);
  }
  return { q: m, dispersion: [...qs.map((q) => q.angleTo(m))].sort((a, b) => a - b)[qs.length >> 1] };
}

/* ---------- Posición de la persona vista desde una cámara ---------- */

// Cadera en coordenadas de la cámara, en metros. Lo lateral es fiable; la profundidad, aproximada.
export function raizCamara(m, i, aspecto) {
  const e = escalaProfundidad(m, i, aspecto);
  if (!e) return null;
  const u = (i[46] + i[48]) / 2, v = (i[47] + i[49]) / 2;
  return new Vector3((u - 0.5) * aspecto * e, (v - 0.5) * e, FOCO * e);
}

/* ---------- Calibración ---------- */

// vistas: [{ muestras, aspecto, desfase }]. La 0 es la principal. Necesita unos segundos en los
// que todas las cámaras te vean entero y te muevas (brazos, un paso, un giro).
export function calibrar(vistas, fps = 15) {
  const R = [[0, 0, 0, 1]], T = [[0, 0, 0]], calidad = [{ grados: 0, cm: 0, cuadros: 0 }];
  const ref = vistas[0], fin = ref.muestras.at(-1)?.t ?? 0;
  for (let k = 1; k < vistas.length; k++) {
    const v = vistas[k], pares = [];
    for (let t = 0; t <= fin; t += 1 / fps) {
      const a = muestraEn(ref.muestras, t), b = muestraEn(v.muestras, t + (v.desfase ?? 0));
      if (!a?.m || !b?.m) continue;
      const r = alinear(a.m, b.m);
      if (r) pares.push({ a, b, ...r });
    }
    if (pares.length < 5) { R.push(null); T.push(null); calidad.push({ grados: null, cm: null, cuadros: pares.length }); continue; }
    const { q, dispersion } = mediaRotaciones(pares.map((p) => p.q));
    // Dónde está la cámara: media de (cadera vista por la principal − cadera vista por esta, girada).
    const suma = new Vector3();
    let n = 0, err = 0;
    for (const p of pares) {
      const pa = raizCamara(p.a.m, p.a.i, ref.aspecto), pb = raizCamara(p.b.m, p.b.i, v.aspecto);
      if (!pa || !pb) continue;
      suma.add(pa.sub(pb.applyQuaternion(q))); n++;
    }
    const t = n ? suma.divideScalar(n) : new Vector3();
    for (const p of pares) err += p.err;
    R.push(q.toArray()); T.push(t.toArray());
    calidad.push({ grados: Math.round(dispersion * 573) / 10, cm: Math.round((err / pares.length) * 1000) / 10, cuadros: pares.length });
  }
  return { R, T, calidad };
}

// Resumen para la interfaz: buena, regular o mala.
export function nota(c) {
  if (!c || c.grados === null) return { nivel: 'mala', texto: 'No se pudo calibrar: la cámara no te vio el tiempo suficiente.' };
  if (c.grados < 6 && c.cm < 6) return { nivel: 'buena', texto: `Calibración buena (±${c.grados}°).` };
  if (c.grados < 14 && c.cm < 12) return { nivel: 'regular', texto: `Calibración regular (±${c.grados}°). Repítela moviéndote más.` };
  return { nivel: 'mala', texto: `Calibración dudosa (±${c.grados}°). Asegúrate de que la cámara te vea entero.` };
}

/* ---------- Fusión ---------- */

// W = R · diag(1, 1, λ) · Rᵀ: cuánto se fía de cada dirección una cámara girada con q.
function informacion(q, lambda) {
  const R = new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(q)), D = new Matrix3().set(1, 0, 0, 0, 1, 0, 0, 0, lambda);
  return R.clone().multiply(D).multiply(R.clone().transpose());
}

export class Fusion {
  constructor(calib) {
    this.R = calib.R.map((r) => (r ? new Quaternion(...r) : null));
    this.T = calib.T.map((t) => (t ? new Vector3(...t) : null));
    this.W = this.R.map((q) => (q ? informacion(q, PROFUNDIDAD) : null));
    this.Wr = this.R.map((q) => (q ? informacion(q, 0.1) : null));
    this.previo = null;
  }
  reiniciar() { this.previo = null; }

  // cuadros[k] = { m, i, h, hi, aspecto } o null, ya alineados en el tiempo.
  // Devuelve una muestra en el formato de siempre, más r: la cadera en metros vista desde la principal.
  fusionar(cuadros) {
    const vistas = [];
    cuadros.forEach((c, k) => {
      if (!c?.m || !this.R[k]) return;
      let m = c.m, h = c.h, cambiada = false;
      const base = this.previo ?? (k ? cuadros[0]?.m : null);
      if (base) {
        // Si esta cámara confundió izquierda y derecha, se nota al compararla con lo anterior.
        const girar = (x) => puntos(x).map((p) => p.applyQuaternion(this.R[k]));
        const B = puntos(base), err = (P) => P.reduce((s, p, i) => s + p.distanceTo(B[i]), 0);
        if (err(girar(cambiarLados(m))) < 0.7 * err(girar(m))) { m = cambiarLados(m); cambiada = true; }
      }
      if (cambiada && h) { h = new Float32Array(h.length); h.set(c.h.subarray(MANO, 2 * MANO), 0); h.set(c.h.subarray(0, MANO), MANO); }
      vistas.push({ k, m, h, i: c.i, hi: c.hi, aspecto: c.aspecto });
    });
    if (!vistas.length) return { m: null, i: null, h: null, hi: null, r: null };

    const m = new Float32Array(132), A = new Matrix3(), b = new Vector3(), p = new Vector3(), tmp = new Matrix3();
    for (let j = 0; j < 33; j++) {
      A.set(0, 0, 0, 0, 0, 0, 0, 0, 0); b.set(0, 0, 0);
      let vis = 0, total = 0;
      for (const v of vistas) {
        const w = Math.max(0.02, v.m[j * 4 + 3]);
        p.set(v.m[j * 4], v.m[j * 4 + 1], v.m[j * 4 + 2]).applyQuaternion(this.R[v.k]);
        tmp.copy(this.W[v.k]).multiplyScalar(w);
        for (let e = 0; e < 9; e++) A.elements[e] += tmp.elements[e];
        b.add(p.applyMatrix3(tmp));
        vis = Math.max(vis, v.m[j * 4 + 3]); total += w;
      }
      const x = A.determinant() > 1e-9 ? b.applyMatrix3(A.invert()) : b.divideScalar(total);
      m.set([x.x, x.y, x.z, vis], j * 4);
    }
    // MediaPipe pone el origen en el centro de la cadera: se mantiene tras fusionar.
    const cx = (m[92] + m[96]) / 2, cy = (m[93] + m[97]) / 2, cz = (m[94] + m[98]) / 2;
    for (let j = 0; j < 33; j++) { m[j * 4] -= cx; m[j * 4 + 1] -= cy; m[j * 4 + 2] -= cz; }
    this.previo = m;

    // Cadera en la sala, con el mismo reparto de confianza.
    A.set(0, 0, 0, 0, 0, 0, 0, 0, 0); b.set(0, 0, 0);
    let hay = 0;
    for (const v of vistas) {
      const q = raizCamara(v.m, v.i, v.aspecto);
      if (!q) continue;
      q.applyQuaternion(this.R[v.k]).add(this.T[v.k]);
      for (let e = 0; e < 9; e++) A.elements[e] += this.Wr[v.k].elements[e];
      b.add(q.applyMatrix3(this.Wr[v.k])); hay++;
    }
    const r = hay && A.determinant() > 1e-9 ? Float32Array.from(b.applyMatrix3(A.invert()).toArray()) : null;

    // Manos: de la principal si las ve; si no, de la primera cámara que las vea, girada.
    let h = null;
    for (let s = 0; s < 2; s++) {
      const v = vistas.find((x) => x.h?.[s * MANO + 3] >= 0.5);
      if (!v) continue;
      h ??= new Float32Array(2 * MANO);
      for (let j = 0; j < PUNTOS_MANO; j++) {
        const o = s * MANO + j * 4;
        p.set(v.h[o], v.h[o + 1], v.h[o + 2]).applyQuaternion(this.R[v.k]);
        h.set([p.x, p.y, p.z, v.h[o + 3]], o);
      }
    }
    const principal = vistas.find((v) => v.k === 0);
    return { m, i: principal?.i ?? null, h, hi: principal?.hi ?? null, r };
  }
}

// Toma completa: una muestra fusionada cada 1/fps sobre la duración de la vista principal.
export function fusionar(vistas, calib, dur, fps = 30) {
  const f = new Fusion(calib), salida = [];
  let ultimaI = null;
  for (let n = 0; n <= Math.round(dur * fps); n++) {
    const t = n / fps;
    const cuadros = vistas.map((v, k) => { const s = muestraEn(v.muestras, t + (k ? v.desfase ?? 0 : 0)); return s && { ...s, aspecto: v.aspecto }; });
    const s = f.fusionar(cuadros);
    // Sin la principal, se conservan sus últimos puntos de imagen (sirven para el suelo y los saltos).
    if (s.m) { s.i ??= ultimaI ?? cuadros.find((c) => c?.i)?.i ?? null; ultimaI = s.i; }
    salida.push({ t, ...(s.m && s.i ? s : { m: null, i: null, h: null, hi: null, r: null }) });
  }
  return salida;
}

/* ---------- Sincronización ---------- */

// Cuánto se mueve el cuerpo en cada instante. No depende del ángulo de la cámara, así que
// sirve para comparar vistas. También se dibuja en la línea de tiempo.
export function energia(muestras, dur, fps = 30) {
  const n = Math.max(1, Math.round(dur * fps) + 1), e = new Float32Array(n);
  let previo = null;
  for (let i = 0; i < n; i++) {
    const s = muestraEn(muestras, i / fps, 0.2);
    if (s?.m && previo) for (const j of FIABLES) e[i] += Math.hypot(s.m[j * 4] - previo[j * 4], s.m[j * 4 + 1] - previo[j * 4 + 1], s.m[j * 4 + 2] - previo[j * 4 + 2]);
    previo = s?.m ?? null;
  }
  return e;
}

// Desfase de cada vista respecto a la principal, buscando dónde se parecen más sus movimientos.
// Funciona mejor si al empezar das una palmada o un salto.
export function sincronizar(vistas, fps = 30, maximo = 10) {
  const normal = (e) => {
    const m = e.reduce((s, x) => s + x, 0) / e.length, d = Math.sqrt(e.reduce((s, x) => s + (x - m) ** 2, 0) / e.length) || 1;
    return e.map((x) => (x - m) / d);
  };
  const durar = (v) => v.muestras.at(-1)?.t ?? 0;
  const e0 = normal(energia(vistas[0].muestras, durar(vistas[0]), fps));
  return vistas.map((v, k) => {
    if (!k) return { desfase: 0, parecido: 1 };
    const ek = normal(energia(v.muestras, durar(v), fps));
    let mejor = 0, valor = -Infinity;
    const lim = Math.round(maximo * fps);
    for (let L = -lim; L <= lim; L++) {
      let s = 0, n = 0;
      for (let i = Math.max(0, -L); i < e0.length && i + L < ek.length; i++) { s += e0[i] * ek[i + L]; n++; }
      if (n > fps * 2 && s / n > valor) { valor = s / n; mejor = L; }
    }
    return { desfase: mejor / fps, parecido: Math.max(0, valor) };
  });
}
