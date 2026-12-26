// Toma sintética: anima el esqueleto y calcula qué puntos vería MediaPipe.
// Sirve para probar la página sin cámara y para la prueba numérica del rig.
import { Quaternion, Vector3, Euler } from 'three';
import { alturaCadera, directa } from './retarget.js';

const giro = (x, y, z) => new Quaternion().setFromEuler(new Euler(x, y, z));
const rampa = (a, b, t) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };

export function poseDemo(t) {
  const saludo = rampa(0.4, 1.1, t) * (1 - rampa(3, 3.6, t)), sentadilla = rampa(3.8, 4.5, t) * (1 - rampa(4.8, 5.5, t));
  const paso = rampa(5.6, 6, t) * (1 - rampa(8.6, 9, t)), w = Math.sin((t - 5.6) * 6.3) * paso;
  const L = {};
  L.Hips = giro(0.45 * sentadilla, 0.12 * w, 0);
  L.Spine = L.Spine1 = giro(0.02, -0.06 * w, 0);
  L.Spine2 = giro(0, -0.06 * w, 0);
  L.Head = giro(-0.25 * sentadilla, 0.25 * saludo, -0.1 * saludo);
  L.RightArm = giro(0, 0, 1.3 - 1.25 * saludo).multiply(giro(-0.35 * saludo, 0.6 * w - 1.1 * sentadilla, 0));
  L.RightForeArm = giro(0, 0.3 + 1.6 * saludo + 0.35 * Math.sin(t * 9) * saludo, 0);
  if (saludo) L.RightArm = new Quaternion().slerpQuaternions(L.RightArm, giro(-1.45, 0, 0), saludo);
  L.LeftArm = giro(0, 0, -1.3).multiply(giro(0, 0.6 * w + 1.1 * sentadilla, 0));
  L.LeftForeArm = giro(0, -0.3 - 0.3 * paso, 0);
  for (const [N, s] of [['Left', 1], ['Right', -1]]) {
    const sube = Math.max(0, s * w);
    L[N + 'UpLeg'] = giro(-1.45 * sentadilla - 0.9 * sube, 0, 0);
    L[N + 'Leg'] = giro(1.7 * sentadilla + 1.2 * sube, 0, 0);
    L[N + 'Foot'] = giro(-0.7 * sentadilla - 0.15 * sube, 0, 0);
  }
  // Dedos: la izquierda cierra el puño en la sentadilla; la derecha se abre del todo al saludar.
  for (const [N, s, cierre, abre] of [['Left', 1, sentadilla, 0], ['Right', -1, 0, saludo]]) {
    ['Index', 'Middle', 'Ring', 'Pinky'].forEach((dedo, n) => {
      const flex = [0.2 + 1.25 * cierre, 0.25 + 1.45 * cierre, 0.15 + 0.95 * cierre].map((f) => f * (1 - abre));
      const sep = (n - 1.5) * 0.09 * (1 - cierre);
      flex.forEach((f, j) => {
        const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -s * f);
        L[`${N}Hand${dedo}${j + 1}`] = j ? q : q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -s * sep));
      });
    });
    [giro(0.25 * cierre, 0.5 * cierre, 0.1), giro(0, 0.6 * cierre + 0.1, 0), giro(0, 0.5 * cierre + 0.1, 0)].forEach((q, j) => {
      if (s < 0) { q.y = -q.y; q.z = -q.z; } // reflejo izquierda → derecha
      L[`${N}HandThumb${j + 1}`] = q;
    });
  }
  return { L, x: 0.25 * Math.sin((t - 5.6) * 1.6) * paso };
}

// Orden de los 21 puntos de Hand Landmarker: muñeca y, por dedo, de la base a la punta.
const MANO = ['Hand', ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((d) => [1, 2, 3, 4].map((k) => `Hand${d}${k}`))];

export function puntosDe(L, x = 0, aspecto = 16 / 9) {
  const y = alturaCadera(L), r = directa(L, new Vector3(x, y, 0));
  const de = (h, ...o) => new Vector3(...o).applyQuaternion(r[h].q).add(r[h].p);
  const P = Array.from({ length: 33 }, () => de('Head', 0, 0.083, 0.12));
  for (const [k, N, s] of [[0, 'Left', 1], [1, 'Right', -1]]) {
    P[7 + k] = de('Head', 0.11 * s, 0.1, 0);
    P[11 + k] = r[N + 'Arm'].p; P[13 + k] = r[N + 'ForeArm'].p; P[15 + k] = r[N + 'Hand'].p;
    P[17 + k] = de(N + 'Hand', 0.1 * s, 0, -0.035); P[19 + k] = de(N + 'Hand', 0.1 * s, 0, 0.035); P[21 + k] = de(N + 'Hand', 0.06 * s, 0, 0.06);
    P[23 + k] = r[N + 'UpLeg'].p; P[25 + k] = r[N + 'Leg'].p; P[27 + k] = r[N + 'Foot'].p;
    P[29 + k] = de(N + 'Foot', 0, -0.07, -0.06); P[31 + k] = de(N + 'Foot', 0, -0.07, 0.16);
  }
  const c = P[23].clone().add(P[24]).multiplyScalar(0.5), m = new Float32Array(132), i = new Float32Array(66);
  P.forEach((p, j) => {
    m.set([p.x - c.x, c.y - p.y, c.z - p.z, 1], j * 4);
    i.set([0.5 + (p.x * 0.45) / aspecto, 0.92 - p.y * 0.45], j * 2);
  });
  // Manos: cada una con origen en su propio centro, como las da Hand Landmarker.
  const h = new Float32Array(2 * 21 * 4);
  ['Left', 'Right'].forEach((N, k) => {
    const q = MANO.map((n) => r[N + n].p), cm = q.reduce((a, b) => a.clone().add(b)).divideScalar(q.length);
    q.forEach((p, j) => h.set([p.x - cm.x, cm.y - p.y, cm.z - p.z, 1], (k * 21 + j) * 4));
  });
  return { m, i, h };
}

export function tomaDemo() {
  const dur = 9.4, muestras = [];
  for (let t = 0; t <= dur; t += 1 / 30) { const { L, x } = poseDemo(t); muestras.push({ t, ...puntosDe(L, x) }); }
  return { nombre: 'Demostración', dur, aspecto: 16 / 9, muestras, video: null };
}
