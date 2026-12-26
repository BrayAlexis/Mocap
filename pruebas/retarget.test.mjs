// Comprueba que el retarget reconstruye poses conocidas a partir de sus puntos.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Retarget, alturaCadera, directa, reflejar, reflejarManos } from '../src/retarget.js';
import { poseDemo, puntosDe, tomaDemo } from '../src/demo.js';
import { AJUSTES, FPS, procesar } from '../src/animacion.js';

const centro = (r) => r.LeftUpLeg.p.clone().add(r.RightUpLeg.p).multiplyScalar(0.5);
const articulaciones = ['Head', 'LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot'];
const error = (a, b, espejo) => {
  const ca = centro(a), cb = centro(b);
  return Math.max(...articulaciones.map((n) => {
    const m = espejo ? n.replace(/Left|Right/, (s) => (s === 'Left' ? 'Right' : 'Left')) : n;
    const v = b[m].p.clone().sub(cb);
    if (espejo) v.x *= -1;
    return a[n].p.clone().sub(ca).distanceTo(v);
  }));
};
let peor = 0, peorE = 0;
for (let t = 0; t < 9.4; t += 0.05) {
  const { L } = poseDemo(t), { m } = puntosDe(L), real = directa(L);
  peor = Math.max(peor, error(directa(new Retarget().resolver(m, 0)), real));
  peorE = Math.max(peorE, error(directa(new Retarget().resolver(reflejar(m), 0)), real, true));
}
console.log(`Error máximo: ${(peor * 100).toFixed(1)} cm; en espejo: ${(peorE * 100).toFixed(1)} cm`);
assert(peor < 0.04 && peorE < 0.04);

// Dedos: con los 21 puntos de cada mano, las puntas deben caer donde estaban (medidas desde la muñeca).
const puntas = ['Left', 'Right'].flatMap((N) => ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((d) => [2, 3, 4].map((k) => `${N}Hand${d}${k}`)));
const errorDedos = (a, b, espejo) => Math.max(...puntas.map((n) => {
  const mn = espejo ? n.replace(/Left|Right/, (s) => (s === 'Left' ? 'Right' : 'Left')) : n, mano = (x) => x.replace(/Hand.*/, 'Hand');
  const v = b[mn].p.clone().sub(b[mano(mn)].p);
  if (espejo) v.x *= -1;
  return a[n].p.clone().sub(a[mano(n)].p).distanceTo(v);
}));
let peorD = 0, peorDE = 0;
for (let t = 0; t < 9.4; t += 0.05) {
  const { L } = poseDemo(t), { m, h } = puntosDe(L), real = directa(L);
  peorD = Math.max(peorD, errorDedos(directa(new Retarget().resolver(m, 0, AJUSTES, h)), real));
  peorDE = Math.max(peorDE, errorDedos(directa(new Retarget().resolver(reflejar(m), 0, AJUSTES, reflejarManos(h))), real, true));
}
console.log(`Dedos, error máximo: ${(peorD * 1000).toFixed(1)} mm; en espejo: ${(peorDE * 1000).toFixed(1)} mm`);
assert(peorD < 0.004 && peorDE < 0.004);

// Un salto debe levantar la cadera; quedarse quieto, no.
const quieto = poseDemo(0).L, base = alturaCadera(quieto), muestras = [];
for (let i = 0; i <= 90; i++) {
  const t = i / 30, h = t > 1 && t < 1.5 ? 0.3 * Math.sin(((t - 1) / 0.5) * Math.PI) : 0, p = puntosDe(quieto);
  for (let j = 0; j < 33; j++) p.i[j * 2 + 1] -= h * 0.45;
  muestras.push({ t, ...p });
}
const a = procesar({ muestras, dur: 3, aspecto: 16 / 9 }, { ...AJUSTES, suavizado: 20 });
const y = (t) => a.pos[Math.round(t * FPS) * 3 + 1] - base;
console.log(`Salto de 30 cm medido: ${(y(1.25) * 100).toFixed(1)} cm; en reposo: ${(y(0.3) * 100).toFixed(1)} cm`);
assert(y(1.25) > 0.18 && Math.abs(y(0.3)) < 0.01);

const d = procesar(tomaDemo());
for (const k in d.q) assert(d.q[k].every(Number.isFinite), k);
let salto = 0;
for (const k in d.q) for (let i = 4; i < d.q[k].length; i += 4) {
  let s = 0; for (let j = 0; j < 4; j++) s += d.q[k][i + j] * d.q[k][i + j - 4];
  salto = Math.max(salto, 2 * Math.acos(Math.min(1, Math.abs(s))) * 57.3);
}
console.log(`Giro máximo entre fotogramas: ${salto.toFixed(1)}°`);
assert(salto < 40);
console.log('Todo correcto.');
