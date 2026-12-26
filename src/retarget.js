// Convierte los 33 puntos de MediaPipe en rotaciones locales de los huesos.
// Entrada m: Float32Array de 33×4 (x, y, z, visibilidad) en metros, con el origen
// en la cadera; y apunta hacia abajo y z se aleja de la cámara.
import { Quaternion, Vector3, Matrix4 } from 'three';
import { HUESOS, POR_NOMBRE, PULGAR } from './esqueleto.js';

export const PUNTO = { nariz: 0, orejaI: 7, orejaD: 8, hombro: 11, codo: 13, muneca: 15, menique: 17, indice: 19, cadera: 23, rodilla: 25, tobillo: 27, talon: 29, punta: 31 };
const PARES = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], ...[11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31].map((i) => [i, i + 1])];
const suave = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ejeZ = new Vector3(0, 0, 1), ejeX = new Vector3(1, 0, 0);

// Intercambia las etiquetas de izquierda y derecha sin mover los puntos.
export function cambiarLados(m) {
  const r = m.slice();
  for (const [a, b] of PARES) for (let k = 0; k < 4; k++) { const t = r[a * 4 + k]; r[a * 4 + k] = r[b * 4 + k]; r[b * 4 + k] = t; }
  return r;
}
// Intercambia izquierda y derecha para que el personaje actúe como un espejo.
export function reflejar(m) {
  const r = cambiarLados(m);
  for (let i = 0; i < 33; i++) r[i * 4] = -r[i * 4];
  return r;
}

function base(x, y) { // x manda; y se corrige para ser perpendicular
  const X = x.clone().normalize(), Z = X.clone().cross(y).normalize(), Y = Z.clone().cross(X);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(X, Y, Z));
}
// Gira q lo mínimo para que su eje de reposo r apunte a d.
function apuntar(q, r, d) {
  const actual = r.clone().applyQuaternion(q);
  return new Quaternion().setFromUnitVectors(actual, d.clone().normalize()).multiply(q);
}
// Orientación exacta a partir de la dirección del hueso y el eje de la bisagra.
function porBisagra(r, nReposo, d, n) {
  const A = new Matrix4().makeBasis(r, nReposo, r.clone().cross(nReposo));
  const D = d.clone().normalize(), N = n.clone().addScaledVector(D, -n.dot(D)).normalize();
  const B = new Matrix4().makeBasis(D, N, D.clone().cross(N));
  return new Quaternion().setFromRotationMatrix(B.multiply(A.transpose()));
}
// Parte de la rotación q que ocurre alrededor de un eje.
function torsion(q, eje) {
  const p = q.x * eje.x + q.y * eje.y + q.z * eje.z;
  const t = new Quaternion(eje.x * p, eje.y * p, eje.z * p, q.w);
  return t.lengthSq() < 1e-8 ? new Quaternion() : t.normalize();
}

/* ---------- Manos (Hand Landmarker) ----------
   h: Float32Array(2·21·4). Hueco 0 = mano izquierda de la persona (junto a la muñeca 15 de la
   pose), hueco 1 = derecha. Cada punto: x, y, z en metros (origen en la mano) y confianza. */
export const PUNTOS_MANO = 21;
export function reflejarManos(h) {
  if (!h) return h;
  const r = new Float32Array(h.length), n = PUNTOS_MANO * 4;
  r.set(h.subarray(n, 2 * n), 0); r.set(h.subarray(0, n), n);
  for (let i = 0; i < r.length; i += 4) r[i] = -r[i];
  return r;
}
const DEDO = { Thumb: [1, 2, 3, 4], Index: [5, 6, 7, 8], Middle: [9, 10, 11, 12], Ring: [13, 14, 15, 16], Pinky: [17, 18, 19, 20] };
// Flexión (hacia la palma) y separación permitidas por articulación, en radianes.
const LIMITE = [{ flex: [-0.35, 1.65], sep: 0.35 }, { flex: [0, 1.9], sep: 0 }, { flex: [-0.05, 1.45], sep: 0 }];
const LIMITE_PULGAR = [1.1, 1.1, 1.4];
// Postura relajada cuando no se ve la mano: los dedos algo curvados.
const RELAJADA = [0.2, 0.25, 0.15];
const ejeY = new Vector3(0, 1, 0), pulgarReposo = new Vector3(...PULGAR);
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));

// Orientación de la palma con el mismo criterio que la mano de la pose: X hacia los nudillos
// (con el signo del lado), Z del meñique al índice. En reposo da la rotación nula.
function palma(P, s) {
  const D = P[5].clone().add(P[17]).multiplyScalar(0.5).sub(P[0]).normalize();
  const Z = P[5].clone().sub(P[17]);
  Z.addScaledVector(D, -Z.dot(D)).normalize();
  const X = D.multiplyScalar(s);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(X, Z.clone().cross(X), Z));
}

// Rotaciones locales de las falanges, calculadas como si fuera la mano izquierda (dedos por +X).
// Para la derecha se refleja el resultado: (x, y, z, w) → (x, −y, −z, w).
function dedos(P, Q, s, salida, N) {
  const inv = Q.clone().invert();
  const dir = (a, b) => { const v = P[b].clone().sub(P[a]).applyQuaternion(inv); v.x *= s; return v.normalize(); };
  const guardar = (nombre, q) => { if (s < 0) { q.y = -q.y; q.z = -q.z; } salida[N + nombre] = q; };
  for (const [dedo, idx] of Object.entries(DEDO)) {
    const F = new Quaternion(); // marco del hueso padre, en espacio de la palma
    for (let k = 0; k < 3; k++) {
      const d = dir(idx[k], idx[k + 1]).applyQuaternion(F.clone().invert());
      let q;
      if (dedo === 'Thumb') {
        // El pulgar no es una bisagra limpia: giro mínimo desde su reposo, con un tope.
        q = new Quaternion().setFromUnitVectors(pulgarReposo, d);
        const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
        if (ang > LIMITE_PULGAR[k]) q = new Quaternion().slerp(q, LIMITE_PULGAR[k] / ang);
      } else {
        const L = LIMITE[k];
        const flex = limitar(Math.atan2(-d.y, d.x), ...L.flex), sep = limitar(Math.asin(limitar(d.z, -1, 1)), -L.sep, L.sep);
        q = new Quaternion().setFromAxisAngle(ejeZ, -flex).multiply(new Quaternion().setFromAxisAngle(ejeY, -sep));
      }
      F.multiply(q);
      guardar(`Hand${dedo}${k + 1}`, q);
    }
  }
}

const HOLGURA = { I: new Quaternion().setFromAxisAngle(ejeZ, -1.35), D: new Quaternion().setFromAxisAngle(ejeZ, 1.35) };
const INCLINACION_NARIZ = new Quaternion().setFromAxisAngle(ejeX, -0.14);

export class Retarget {
  constructor() { this.reiniciar(); }
  reiniciar() { this.pesos = {}; this.dedos = {}; this.t = null; }

  // Si una extremidad deja de verse, vuelve poco a poco a una postura natural.
  _peso(clave, visible, dt) {
    const meta = visible > 0.45 ? 1 : 0;
    const previo = this.pesos[clave] ?? meta;
    return (this.pesos[clave] = previo + (meta - previo) * (1 - Math.exp(-dt / 0.12)));
  }

  // h: manos (ver PUNTOS_MANO) o null. Sin ellas, los dedos quedan relajados.
  resolver(m, t, { piernas = true, manos = true } = {}, h = null) {
    const dt = this.t === null ? 0 : Math.max(0, t - this.t);
    this.t = t;
    const p = (i) => new Vector3(m[i * 4], -m[i * 4 + 1], -m[i * 4 + 2]);
    const mano = (k) => {
      const o = k * PUNTOS_MANO * 4;
      if (!manos || !h || h[o + 3] < 0.5) return null;
      return Array.from({ length: PUNTOS_MANO }, (_, j) => new Vector3(h[o + j * 4], -h[o + j * 4 + 1], -h[o + j * 4 + 2]));
    };
    const vis = (...ii) => Math.min(...ii.map((i) => m[i * 4 + 3]));
    const medio = (a, b) => p(a).add(p(b)).multiplyScalar(0.5);
    const M = {}, L = {}; // rotaciones de mundo y locales

    const arriba = medio(11, 12).sub(medio(23, 24));
    const pecho = base(p(11).sub(p(12)), arriba);
    const wCadera = piernas ? this._peso('cadera', vis(23, 24), dt) : 0;
    const frente = ejeZ.clone().applyQuaternion(pecho);
    const erguida = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(frente.x, frente.z) * 0.6);
    const cadera = erguida.slerp(base(p(23).sub(p(24)), arriba), wCadera);
    M.Hips = cadera;
    M.Spine = cadera.clone().slerp(pecho, 0.33);
    M.Spine1 = cadera.clone().slerp(pecho, 0.67);
    M.Spine2 = pecho;

    const orejas = medio(7, 8);
    const X = p(7).sub(p(8)).normalize(), F = p(0).sub(orejas);
    F.addScaledVector(X, -F.dot(X)).normalize();
    const cabeza = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(X, F.clone().cross(X), F)).multiply(INCLINACION_NARIZ);
    const wCab = this._peso('cabeza', vis(0, 7, 8), dt);
    M.Head = pecho.clone().slerp(cabeza, wCab);
    M.Neck = pecho.clone().slerp(M.Head, 0.4);

    for (const [N, k, s] of [['Left', 0, 1], ['Right', 1, -1]]) {
      const eje = new Vector3(s, 0, 0), bisagra = new Vector3(0, -s, 0);
      const H = p(11 + k), C = p(13 + k), W = p(15 + k);
      const d1 = C.clone().sub(H).normalize(), d2 = W.clone().sub(C).normalize();
      // La clavícula acompaña cuando el brazo sube por encima del hombro.
      const alto = d1.clone().applyQuaternion(pecho.clone().invert()).y;
      const wB = this._peso(N + 'brazo', vis(11 + k, 13 + k, 15 + k), dt);
      L[N + 'Shoulder'] = new Quaternion().setFromAxisAngle(ejeZ, s * Math.max(0, Math.asin(Math.min(1, Math.max(-1, alto)))) * 0.25 * wB);
      M[N + 'Shoulder'] = pecho.clone().multiply(L[N + 'Shoulder']);
      // Con el codo doblado, el plano del codo da el giro del brazo. Estirado, se usa el giro mínimo.
      let q = apuntar(pecho, eje, d1);
      const n = d1.clone().cross(d2), seno = n.length();
      if (seno > 0.1) q = q.slerp(porBisagra(eje, bisagra, d1, n), suave(0.12, 0.45, seno));
      let a = apuntar(q, eje, d2);
      // Mano: dirección hacia los nudillos y plano de la palma; el antebrazo toma media torsión.
      // Si Hand Landmarker ve la mano, su palma (21 puntos) es mucho más fiable que los 3 de la pose.
      const P = mano(k), wD = this._peso(N + 'dedos', P ? 1 : 0, dt);
      const nud = medio(17 + k, 19 + k).sub(W), ancho = p(19 + k).sub(p(17 + k));
      let mano3 = a.clone();
      if (P || (nud.lengthSq() > 1e-6 && ancho.lengthSq() > 1e-6)) {
        let medida;
        if (P) medida = palma(P, s);
        else {
          const D = nud.normalize(), Zm = ancho.addScaledVector(D, -ancho.dot(D)).normalize(), Xm = D.clone().multiplyScalar(s);
          medida = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(Xm, Zm.clone().cross(Xm), Zm));
        }
        const rel = a.clone().invert().multiply(medida), ang = 2 * Math.acos(Math.min(1, Math.abs(rel.w)));
        const wM = this._peso(N + 'mano', P ? 1 : vis(15 + k, 17 + k, 19 + k), dt) * Math.min(1, 1.9 / Math.max(ang, 1e-3));
        const rel2 = new Quaternion().slerp(rel, wM);
        const media = new Quaternion().slerp(torsion(rel2, ejeX), 0.5);
        mano3 = a.clone().multiply(rel2);
        a = a.clone().multiply(media);
      }
      const lB = M[N + 'Shoulder'].clone().invert().multiply(q), lA = q.clone().invert().multiply(a), lM = a.clone().invert().multiply(mano3);
      L[N + 'Arm'] = HOLGURA[s > 0 ? 'I' : 'D'].clone().slerp(lB, wB);
      L[N + 'ForeArm'] = new Quaternion().slerp(lA, wB);
      L[N + 'Hand'] = new Quaternion().slerp(lM, wB);
      // Dedos: relativos a la palma medida, así no dependen de cómo se orientó el brazo.
      const medidos = {};
      if (P) dedos(P, palma(P, s), s, medidos, N);
      for (const dedo of Object.keys(DEDO)) for (let j = 1; j <= 3; j++) {
        const c = `${N}Hand${dedo}${j}`;
        const rel = dedo === 'Thumb' ? new Quaternion() : new Quaternion().setFromAxisAngle(ejeZ, -s * RELAJADA[j - 1]);
        if (medidos[c]) this.dedos[c] = medidos[c];
        L[c] = this.dedos[c] ? rel.slerp(this.dedos[c], wD) : rel; // al perder la mano, vuelve poco a poco
      }

      const bajo = new Vector3(0, -1, 0);
      const A = p(23 + k), R = p(25 + k), T = p(27 + k);
      const e1 = R.clone().sub(A).normalize(), e2 = T.clone().sub(R).normalize();
      let u = apuntar(cadera, bajo, e1);
      const nr = e1.clone().cross(e2), sr = nr.length();
      const acuerdo = sr > 1e-4 ? nr.clone().divideScalar(sr).dot(ejeX.clone().applyQuaternion(u)) : 0;
      if (sr > 0.1) u = u.slerp(porBisagra(bajo, ejeX, e1, nr), suave(0.15, 0.5, sr) * suave(0, 0.5, acuerdo));
      const g = apuntar(u, bajo, e2);
      const f = apuntar(g, ejeZ, p(31 + k).sub(p(29 + k)));
      const wP = piernas ? this._peso(N + 'pierna', vis(23 + k, 25 + k, 27 + k), dt) : 0;
      const wF = piernas ? this._peso(N + 'pie', vis(27 + k, 29 + k, 31 + k), dt) : 0;
      L[N + 'UpLeg'] = new Quaternion().slerp(cadera.clone().invert().multiply(u), wP);
      L[N + 'Leg'] = new Quaternion().slerp(u.clone().invert().multiply(g), wP);
      L[N + 'Foot'] = new Quaternion().slerp(g.clone().invert().multiply(f), wP * wF);
      L[N + 'ToeBase'] = new Quaternion();
    }
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) {
      const padre = POR_NOMBRE[n].padre;
      L[n] = padre ? M[padre].clone().invert().multiply(M[n]) : M[n].clone();
    }
    return L;
  }
}

// Cinemática directa: posición y rotación de mundo de cada hueso.
export function directa(L, cadera = new Vector3()) {
  const r = {};
  for (const h of HUESOS) {
    const q = L[h.corto] ?? new Quaternion();
    if (!h.padre) { r[h.corto] = { p: cadera.clone(), q: q.clone() }; continue; }
    const P = r[h.padre];
    r[h.corto] = { p: new Vector3(...h.local).applyQuaternion(P.q).add(P.p), q: P.q.clone().multiply(q) };
  }
  return r;
}

// Altura de cadera que deja el punto más bajo de los zapatos justo en el suelo.
export function alturaCadera(L) {
  const r = directa(L);
  let min = Infinity;
  for (const N of ['Left', 'Right'])
    for (const [h, o] of [['Foot', [0, -0.09, -0.07]], ['Foot', [0, -0.09, 0.1]], ['ToeBase', [0, -0.03, 0.08]]])
      min = Math.min(min, new Vector3(...o).applyQuaternion(r[N + h].q).add(r[N + h].p).y);
  return -min;
}
