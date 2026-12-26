// Construye por código el personaje low-poly: malla, huesos y pesos.
import * as THREE from 'three';
import { HUESOS, POR_NOMBRE } from './esqueleto.js';

const COLOR = {
  traje: '#24383b', panel: '#d9573f', piel: '#c98d68', suela: '#e9e4d8',
  gorro: '#d9573f', borde: '#b8432f', pelo: '#2b1d18', ojo: '#15191a', marca: '#dffbf0', guante: '#182628',
};
const indice = Object.fromEntries(HUESOS.map((h, i) => [h.corto, i]));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const suave = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Pesos a lo largo de una cadena: cada articulación mezcla dos huesos en un radio r.
function cadena(huesos, eje, signo, r) {
  const s0 = huesos.map((h) => POR_NOMBRE[h].pos[eje] * signo);
  return (p) => {
    const s = p.getComponent(eje) * signo;
    const t = s0.map((j, k) => (k === 0 ? 1 : suave(j - r, j + r, s)));
    return huesos.map((h, k) => [h, t[k] - (t[k + 1] ?? 0)]).filter(([, w]) => w > 1e-4);
  };
}
const fijo = (h) => () => [[h, 1]];

class Malla {
  pos = []; col = []; si = []; sw = [];
  tri(a, b, c, color, pesos, dentro) {
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const m = a.clone().add(b).add(c).divideScalar(3).sub(dentro);
    const cl = new THREE.Color(color);
    for (const p of n.dot(m) < 0 ? [a, c, b] : [a, b, c]) {
      this.pos.push(p.x, p.y, p.z);
      this.col.push(cl.r, cl.g, cl.b);
      const w = pesos(p).sort((x, y) => y[1] - x[1]).slice(0, 4);
      const total = w.reduce((s, x) => s + x[1], 0);
      for (let k = 0; k < 4; k++) { this.si.push(w[k] ? indice[w[k][0]] : 0); this.sw.push(w[k] ? w[k][1] / total : 0); }
    }
  }
  // Une anillos elípticos: [centro, radioU, radioV, color del tramo siguiente].
  tubo(anillos, u, v, lados, pesos) {
    const aros = anillos.map(([c, ru, rv]) => Array.from({ length: lados }, (_, k) => {
      const a = ((k + 0.5) / lados) * Math.PI * 2;
      return c.clone().addScaledVector(u, Math.cos(a) * ru).addScaledVector(v, Math.sin(a) * rv);
    }));
    for (let i = 0; i < aros.length - 1; i++) {
      const medio = anillos[i][0].clone().lerp(anillos[i + 1][0], 0.5);
      for (let k = 0; k < lados; k++) {
        const k2 = (k + 1) % lados, [a, b, c, d] = [aros[i][k], aros[i][k2], aros[i + 1][k2], aros[i + 1][k]];
        this.tri(a, b, c, anillos[i][3], pesos, medio);
        this.tri(a, c, d, anillos[i][3], pesos, medio);
      }
    }
    for (const [i, j] of [[0, 1], [aros.length - 1, aros.length - 2]]) {
      const color = anillos[Math.min(i, aros.length - 2)][3];
      for (let k = 0; k < lados; k++) this.tri(anillos[i][0], aros[i][k], aros[i][(k + 1) % lados], color, pesos, anillos[j][0]);
    }
  }
  bola(c, r, color, pesos, escala = [1, 1, 1], detalle = 0) {
    const p = new THREE.IcosahedronGeometry(r, detalle).attributes.position;
    const q = Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).multiply(V(...escala)).add(c));
    for (let i = 0; i < q.length; i += 3) this.tri(q[i], q[i + 1], q[i + 2], color, pesos, c);
  }
}

function geometria() {
  const m = new Malla(), C = COLOR, X = V(1, 0, 0), Y = V(0, 1, 0), Z = V(0, 0, 1);
  const torso = cadena(['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'], 1, 1, 0.05);
  m.tubo([
    [V(0, 0.8, 0), 0.1, 0.085, C.traje], [V(0, 0.86, 0), 0.15, 0.112, C.traje], [V(0, 0.95, 0), 0.152, 0.108, C.traje],
    [V(0, 1.03, 0), 0.134, 0.096, C.traje], [V(0, 1.12, 0), 0.145, 0.1, C.traje], [V(0, 1.21, 0), 0.168, 0.112, C.panel],
    [V(0, 1.3, 0), 0.172, 0.112, C.panel], [V(0, 1.365, 0), 0.158, 0.098, C.traje], [V(0, 1.415, 0), 0.1, 0.075, C.traje],
    [V(0, 1.445, 0), 0.058, 0.058, C.traje],
  ], X, Z, 10, torso);
  m.tubo([[V(0, 1.42, 0), 0.05, 0.05, C.piel], [V(0, 1.47, 0.002), 0.047, 0.048, C.piel], [V(0, 1.53, 0.005), 0.05, 0.05, C.piel]],
    X, Z, 8, cadena(['Spine2', 'Neck', 'Head'], 1, 1, 0.03));

  // Cabeza
  const cab = fijo('Head');
  m.tubo([
    [V(0, 1.49, 0.02), 0.045, 0.055, C.piel], [V(0, 1.515, 0.015), 0.08, 0.09, C.piel], [V(0, 1.56, 0.01), 0.103, 0.112, C.piel],
    [V(0, 1.62, 0.005), 0.112, 0.118, C.piel], [V(0, 1.68, 0), 0.108, 0.114, C.piel], [V(0, 1.72, 0), 0.08, 0.085, C.piel],
  ], X, Z, 10, cab);
  m.tubo([[V(0, 1.53, -0.055), 0.08, 0.06, C.pelo], [V(0, 1.58, -0.045), 0.108, 0.085, C.pelo], [V(0, 1.67, -0.03), 0.114, 0.095, C.pelo]], X, Z, 10, cab);
  m.tubo([
    [V(0, 1.655, 0), 0.124, 0.13, C.borde], [V(0, 1.69, -0.002), 0.123, 0.128, C.gorro], [V(0, 1.735, -0.006), 0.1, 0.106, C.gorro],
    [V(0, 1.77, -0.01), 0.055, 0.06, C.gorro], [V(0, 1.785, -0.012), 0.015, 0.016, C.gorro],
  ], X, Z, 10, cab);
  m.bola(V(0, 1.565, 0.13), 0.018, C.piel, cab, [0.8, 1.1, 1]);
  for (const s of [1, -1]) {
    m.bola(V(0.042 * s, 1.605, 0.112), 0.014, C.ojo, cab, [0.85, 1.35, 0.7], 1);
    m.bola(V(0.042 * s, 1.634, 0.112), 0.017, C.pelo, cab, [1.3, 0.3, 0.7]);
    m.bola(V(0.108 * s, 1.59, 0), 0.025, C.piel, cab, [0.5, 1.1, 0.9]);
  }
  m.bola(V(0, 1.533, 0.106), 0.016, '#8d4a3b', cab, [1.5, 0.35, 0.6]);

  for (const [L, s] of [['Left', 1], ['Right', -1]]) {
    const y = 1.37;
    const brazo = cadena(['Shoulder', 'Arm', 'ForeArm', 'Hand'].map((h) => L + h), 0, s, 0.045);
    m.tubo([
      [0.08, 0.045, C.traje], [0.14, 0.055, C.traje], [0.185, 0.057, C.panel], [0.24, 0.055, C.traje], [0.29, 0.054, C.traje], [0.35, 0.052, C.traje], [0.4, 0.048, C.traje],
      [0.43, 0.048, C.traje], [0.46, 0.047, C.traje], [0.53, 0.046, C.traje], [0.61, 0.037, C.panel], [0.655, 0.035, C.panel],
    ].map(([x, r, c]) => [V(x * s, y, 0), r, r, c]), Y, Z, 8, brazo);
    m.tubo([
      [0.645, 0.022, 0.028, C.guante], [0.68, 0.022, 0.042, C.guante], [0.74, 0.021, 0.047, C.guante], [0.79, 0.017, 0.042, C.guante], [0.835, 0.01, 0.026, C.guante],
    ].map(([x, a, b, c]) => [V(x * s, y, 0), a, b, c]), Y, Z, 8, fijo(L + 'Hand'));
    m.tubo([[V(0.675 * s, y, 0.025), 0.018, 0.018, C.guante], [V(0.715 * s, y - 0.004, 0.065), 0.017, 0.017, C.guante], [V(0.745 * s, y - 0.006, 0.083), 0.01, 0.01, C.guante]],
      Y, V(0.7 * s, 0, -0.7), 6, fijo(L + 'Hand'));

    const pierna = cadena(['UpLeg', 'Leg', 'Foot'].map((h) => L + h), 1, -1, 0.055);
    const conCadera = (p) => { const k = suave(0.8, 0.94, p.y); return [...pierna(p).map(([h, w]) => [h, w * (1 - k)]), ['Hips', k]].filter((x) => x[1] > 1e-4); };
    m.tubo([
      [0.93, 0.074, C.traje], [0.86, 0.082, C.traje], [0.8, 0.084, C.traje], [0.7, 0.078, C.traje], [0.58, 0.066, C.traje], [0.53, 0.062, C.panel], [0.49, 0.061, C.panel],
      [0.45, 0.058, C.traje], [0.36, 0.06, C.traje], [0.24, 0.05, C.traje], [0.13, 0.042, C.traje], [0.08, 0.042, C.traje],
    ].map(([yy, r, c]) => [V(0.095 * s, yy, 0), r, r, c]), X, Z, 8, conCadera);
    const pie = cadena([L + 'Foot', L + 'ToeBase'], 2, 1, 0.03);
    const zapato = (alto, color, extra) => [[-0.068, 0.034, 0.62], [-0.04, 0.047, 0.95], [0.03, 0.05, 1], [0.1, 0.054, 0.72], [0.15, 0.046, 0.55], [0.178, 0.026, 0.38]]
      .map(([z, r, h]) => [V(0.095 * s, extra + (alto * h) / 2, z), r, (alto * h) / 2, color]);
    m.tubo(zapato(0.1, C.panel, 0.012), X, Y, 8, pie);
    m.tubo([[-0.076, 0.03], [-0.045, 0.053], [0.03, 0.054], [0.1, 0.06], [0.15, 0.052], [0.186, 0.026]].map(([z, r]) => [V(0.095 * s, 0.012, z), r, 0.012, C.suela]), X, Y, 8, pie);

    // Marcas reflectantes, como en un traje de captura
    for (const [h, x, yy, z] of [['Arm', 0.21, 1.42, 0.02], ['ForeArm', 0.44, 1.37, -0.05], ['Hand', 0.67, 1.395, 0], ['UpLeg', 0.165, 0.84, 0.05], ['Leg', 0.095, 0.49, 0.062], ['Foot', 0.14, 0.1, 0]])
      m.bola(V(x * s, yy, z), 0.015, C.marca, fijo(L + h), [1, 1, 1], 1);
  }
  m.bola(V(0, 1.3, 0.112), 0.016, C.marca, fijo('Spine2'), [1, 1, 1], 1);
  m.bola(V(0, 1.72, 0.118), 0.016, C.marca, cab, [1, 1, 1], 1);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(m.col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(m.si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(m.sw, 4));
  g.computeVertexNormals(); // vértices sin compartir = caras planas, también en el .glb
  return g;
}

export function crearPersonaje() {
  const huesos = {};
  const lista = HUESOS.map((h) => {
    const b = new THREE.Bone();
    b.name = h.nombre;
    b.position.set(...h.local);
    huesos[h.corto] = b;
    if (h.padre) huesos[h.padre].add(b);
    return b;
  });
  const malla = new THREE.SkinnedMesh(geometria(), new THREE.MeshStandardMaterial({ name: 'Personaje', vertexColors: true, roughness: 0.78, metalness: 0 }));
  malla.name = 'Cuerpo';
  malla.castShadow = true;
  malla.frustumCulled = false;
  const raiz = new THREE.Group();
  raiz.name = 'Personaje';
  raiz.add(huesos.Hips, malla);
  raiz.updateMatrixWorld(true);
  malla.bind(new THREE.Skeleton(lista));
  return { raiz, malla, huesos };
}
