// Definición del esqueleto: pose T, unidades en metros, el personaje mira hacia +Z.
// Los nombres siguen la convención de Mixamo. Todos los huesos tienen rotación
// de reposo nula, así que la rotación de cada hueso se lee directamente.
const P = 'mixamorig';
const centro = [
  ['Hips', null, [0, 0.92, 0]],
  ['Spine', 'Hips', [0, 1.0, 0]],
  ['Spine1', 'Spine', [0, 1.12, 0]],
  ['Spine2', 'Spine1', [0, 1.24, 0]],
  ['Neck', 'Spine2', [0, 1.42, 0]],
  ['Head', 'Neck', [0, 1.49, 0]],
  ['HeadTop_End', 'Head', [0, 1.77, 0]],
];
const lado = [
  ['Shoulder', 'Spine2', [0.05, 1.37, 0]],
  ['Arm', 'Shoulder', [0.18, 1.37, 0]],
  ['ForeArm', 'Arm', [0.43, 1.37, 0]],
  ['Hand', 'ForeArm', [0.66, 1.37, 0]],
  ['UpLeg', 'Hips', [0.095, 0.88, 0]],
  ['Leg', 'UpLeg', [0.095, 0.49, 0]],
  ['Foot', 'Leg', [0.095, 0.09, 0]],
  ['ToeBase', 'Foot', [0.095, 0.03, 0.1]],
  ['Toe_End', 'ToeBase', [0.095, 0.03, 0.17]],
];

// Dedos de la mano izquierda: base respecto a la muñeca y largo de las tres falanges.
// Los cuatro dedos salen rectos por +X; el pulgar, en diagonal hacia delante y abajo.
// El corazón y el punto medio de las bases del índice y el meñique quedan sobre el eje X: así la
// palma medida con Hand Landmarker y la dirección de la mano coinciden con el reposo.
export const PULGAR = [0.735, -0.443, 0.513];
const DEDOS = [
  ['Thumb', [0.025, -0.01, 0.025], [0.04, 0.032, 0.026], PULGAR],
  ['Index', [0.095, 0, 0.03], [0.045, 0.028, 0.022], [1, 0, 0]],
  ['Middle', [0.095, 0, 0], [0.05, 0.032, 0.024], [1, 0, 0]],
  ['Ring', [0.09, 0, -0.015], [0.045, 0.03, 0.022], [1, 0, 0]],
  ['Pinky', [0.083, 0, -0.03], [0.035, 0.024, 0.018], [1, 0, 0]],
];
const mano = lado.find(([n]) => n === 'Hand')[2];
for (const [dedo, base, largos, d] of DEDOS) {
  let p = base.map((v, i) => v + mano[i]);
  for (let k = 1; k <= 4; k++) {
    lado.push([`Hand${dedo}${k}`, k === 1 ? 'Hand' : `Hand${dedo}${k - 1}`, p]);
    p = p.map((v, i) => v + d[i] * (largos[k - 1] ?? 0));
  }
}

// fin: punta sin rotación propia (no se anima).
export const HUESOS = centro.map(([n, p, pos]) => ({ corto: n, nombre: P + n, padre: p, pos, fin: n.endsWith('_End') }));
for (const [s, signo] of [['Left', 1], ['Right', -1]]) {
  for (const [n, p, [x, y, z]] of lado) {
    const padre = p === 'Spine2' || p === 'Hips' ? p : s + p;
    HUESOS.push({ corto: s + n, nombre: P + s + n, padre, pos: [x * signo, y, z], fin: n.endsWith('_End') || n.endsWith('4') });
  }
}
export const POR_NOMBRE = Object.fromEntries(HUESOS.map((h) => [h.corto, h]));
for (const h of HUESOS) {
  const b = h.padre ? POR_NOMBRE[h.padre].pos : [0, 0, 0];
  h.local = h.pos.map((v, i) => v - b[i]);
}
