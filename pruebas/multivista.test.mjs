// Comprueba la sincronización, la calibración y la fusión con cámaras simuladas alrededor de la demo.
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { directa, cambiarLados } from '../src/retarget.js';
import { poseDemo, puntosDe } from '../src/demo.js';
import { FOCO } from '../src/animacion.js';
import { calibrar, fusionar, sincronizar } from '../src/multivista.js';

// Cámara a un ángulo alrededor de la persona, a 3 m, mirándola. Coordenadas de MediaPipe de la principal.
const centro = new Vector3(0, 0, 3);
function camara(grados) {
  const a = (grados * Math.PI) / 180, z = new Vector3(-Math.sin(a), 0, Math.cos(a)), y = new Vector3(0, 1, 0), x = y.clone().cross(z);
  const q = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
  return { q, T: centro.clone().add(new Vector3(Math.sin(a), 0, -Math.cos(a)).multiplyScalar(3)) };
}
const camaras = [camara(0), camara(70), camara(-110)];
const aspecto = 16 / 9;
let semilla = 7;
const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647 - 0.5; };

// Lo que vería cada cámara: esqueleto girado a sus ejes con error en SU profundidad, e imagen en perspectiva.
function ver(t, k) {
  const { L, x } = poseDemo(t), r = directa(L, new Vector3(x, 0.92, 0));
  const { m: m0 } = puntosDe(L, x);
  const abs = (p) => new Vector3(p.x, 1.0 - p.y, 3 - p.z); // de personaje a cámara principal (cámara a 1 m de alto)
  const P = Array.from({ length: 33 }, (_, j) => new Vector3(m0[j * 4], m0[j * 4 + 1], m0[j * 4 + 2]));
  const cadera = abs(r.LeftUpLeg.p.clone().add(r.RightUpLeg.p).multiplyScalar(0.5));
  const { q, T } = camaras[k], inv = q.clone().invert();
  const m = new Float32Array(132), i = new Float32Array(66);
  P.forEach((p, j) => {
    const c = p.clone().applyQuaternion(inv);
    const err = 0.06 * Math.sin(t * 1.3 + j + k * 2) + 0.04 * azar(); // la profundidad es lo que peor mide
    m.set([c.x, c.y, c.z + err, 1], j * 4);
    const a = p.clone().add(cadera).sub(T).applyQuaternion(inv);
    i.set([0.5 + (FOCO * a.x) / a.z / aspecto, 0.5 + (FOCO * a.y) / a.z], j * 2);
  });
  return { m, i, h: null, hi: null, real: P };
}

const dur = 9.4, retraso = 0.8, real = [];
const vistas = camaras.map((_, k) => ({ muestras: [], aspecto, desfase: 0 }));
for (let t = 0; t <= dur; t += 1 / 30) {
  for (let k = 0; k < 3; k++) {
    const s = ver(t, k);
    if (k === 0) real.push(s.real);
    if (k === 2 && t > 5 && t < 6) s.m = cambiarLados(s.m); // la de atrás confunde los lados un rato
    // La cámara 1 empezó a grabar 0,8 s tarde: en su vídeo todo pasa antes.
    vistas[k].muestras.push({ t: k === 1 ? t - retraso : t, m: s.m, i: s.i, h: null, hi: null });
  }
}
vistas[1].muestras = vistas[1].muestras.filter((s) => s.t >= 0);

// 1. Sincronización
const sinc = sincronizar(vistas);
console.log(`Desfase real −0,80 s; medido ${sinc[1].desfase.toFixed(2)} s y ${sinc[2].desfase.toFixed(2)} s`);
assert(Math.abs(sinc[1].desfase + retraso) <= 1 / 30 + 1e-6 && Math.abs(sinc[2].desfase) <= 1 / 30 + 1e-6);
sinc.forEach((s, k) => { vistas[k].desfase = s.desfase; });

// 2. Calibración
const calib = calibrar(vistas);
const angulo = (k) => new Quaternion(...calib.R[k]).angleTo(camaras[k].q) * 57.3;
const lugar = (k) => new Vector3(...calib.T[k]).distanceTo(camaras[k].T);
console.log(`Calibración: giro ${angulo(1).toFixed(1)}° y ${angulo(2).toFixed(1)}°; posición ${(lugar(1) * 100).toFixed(0)} cm y ${(lugar(2) * 100).toFixed(0)} cm`);
assert(angulo(1) < 3 && angulo(2) < 3 && lugar(1) < 0.3 && lugar(2) < 0.3);

// 3. Fusión: la profundidad debe mejorar mucho frente a una sola cámara.
const fus = fusionar(vistas, calib, dur);
let una = 0, todas = 0, n = 0;
fus.forEach((s, f) => {
  if (!s.m || !real[f]) return;
  const sola = vistas[0].muestras[f].m;
  for (const j of [13, 14, 15, 16, 25, 26, 27, 28]) {
    una += Math.abs(sola[j * 4 + 2] - real[f][j].z); todas += Math.abs(s.m[j * 4 + 2] - real[f][j].z); n++;
  }
});
console.log(`Error de profundidad medio: una cámara ${(una / n * 100).toFixed(1)} cm, tres cámaras ${(todas / n * 100).toFixed(1)} cm`);
assert(todas / n < 0.4 * (una / n));
console.log('Todo correcto.');
