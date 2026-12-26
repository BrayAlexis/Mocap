// Traduce las rotaciones de nuestro esqueleto (reposo nulo, pose T) a los huesos de un personaje
// cualquiera, que tendrá sus propios ejes de reposo. Con el personaje básico no cambia nada.
//
// Para cada hueso: mundo = nuestraRotaciónDeMundo · corrección · reposoDeMundoDelModelo,
// y la local sale de dividir por la del padre. La corrección alinea brazos y piernas con
// nuestra pose T, así que un modelo en pose A también sirve.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { HUESOS, POR_NOMBRE } from './esqueleto.js';

export const ANIMADOS = HUESOS.filter((h) => !h.fin);
export const esDedo = (corto) => /Hand(Thumb|Index|Middle|Ring|Pinky)\d$/.test(corto);
// Hueso cuya dirección de reposo se alinea con la nuestra. Los pies no: su ángulo depende
// de la altura del tobillo de cada modelo, y alinearlos levantaría las puntas del suelo.
const SIGUIENTE = { Shoulder: 'Arm', Arm: 'ForeArm', ForeArm: 'Hand', Hand: 'HandMiddle1', UpLeg: 'Leg', Leg: 'Foot' };
for (const d of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) for (let k = 1; k <= 3; k++) SIGUIENTE[`Hand${d}${k}`] = `Hand${d}${k + 1}`;
const ALTURA_CADERA = POR_NOMBRE.Hips.pos[1];
const uno = new Quaternion();

export class Adaptador {
  // raiz: el grupo del personaje, en metros. huesos: nombre corto → Bone.
  constructor(raiz, huesos) {
    raiz.updateMatrixWorld(true);
    const inv = raiz.matrixWorld.clone().invert(), m = new Matrix4();
    const reposo = (o) => { const p = new Vector3(), q = new Quaternion(); m.multiplyMatrices(inv, o.matrixWorld).decompose(p, q, new Vector3()); return { p, q }; };
    // Los dedos son opcionales: un modelo sin ellos simplemente no los mueve.
    const presentes = ANIMADOS.filter((h) => huesos[h.corto]);
    const corto = new Map(presentes.map((h) => [huesos[h.corto], h.corto]));
    this.lista = presentes.map((h) => {
      const hueso = huesos[h.corto], r = reposo(hueso);
      // Ancestro animado más cercano y el giro de reposo que hay entre él y el padre directo.
      let a = hueso.parent;
      while (a && a !== raiz && !corto.has(a)) a = a.parent;
      const anc = a && corto.has(a) ? corto.get(a) : null;
      const qa = anc ? reposo(huesos[anc]).q : new Quaternion();
      const rel = qa.invert().multiply(hueso.parent === raiz ? new Quaternion() : reposo(hueso.parent).q);
      return { corto: h.corto, padre: h.padre, hueso, anc, rel, c: this._correccion(h, huesos, r.p, reposo), r: r.q };
    });
    this.cadera = huesos.Hips;
    const r = reposo(this.cadera);
    this.base = r.p;
    this.escala = r.p.y / ALTURA_CADERA; // un personaje más alto da pasos más largos
    this.aPadre = m.multiplyMatrices(inv, this.cadera.parent.matrixWorld).clone().invert();
    this.M = {}; this.W = {};
    for (const h of ANIMADOS) { this.M[h.corto] = new Quaternion(); this.W[h.corto] = new Quaternion(); }
  }

  _correccion(h, huesos, p, reposo) {
    const tipo = h.corto.replace(/^(Left|Right)/, ''), lado = h.corto.startsWith('Left') ? 'Left' : 'Right';
    const sig = SIGUIENTE[tipo] && huesos[lado + SIGUIENTE[tipo]];
    if (!sig) return new Quaternion();
    const suya = reposo(sig).p.sub(p).normalize();
    // La mano se orienta hacia el dedo corazón, que en nuestro esqueleto sale recto por X.
    const nuestra = tipo === 'Hand' ? new Vector3(lado === 'Left' ? 1 : -1, 0, 0) : new Vector3(...POR_NOMBRE[lado + SIGUIENTE[tipo]].local).normalize();
    return new Quaternion().setFromUnitVectors(suya, nuestra);
  }

  // L: rotaciones locales de nuestro esqueleto. pos: cadera en metros. Rellena q (una por hueso) y p.
  convertir(L, pos, q, p) {
    const { M, W } = this;
    for (const h of ANIMADOS) {
      const l = L[h.corto] ?? uno;
      h.padre ? M[h.corto].multiplyQuaternions(M[h.padre], l) : M[h.corto].copy(l);
    }
    for (const e of this.lista) W[e.corto].multiplyQuaternions(M[e.corto], e.c).multiply(e.r);
    this.lista.forEach((e, i) => {
      (e.anc ? q[i].copy(W[e.anc]).multiply(e.rel) : q[i].copy(e.rel)).invert().multiply(W[e.corto]);
    });
    p.set(this.base.x + pos.x * this.escala, pos.y * this.escala, this.base.z + pos.z * this.escala).applyMatrix4(this.aPadre);
  }

  aplicar(L, pos) {
    this._q ??= this.lista.map(() => new Quaternion());
    this._p ??= new Vector3();
    this.convertir(L, pos, this._q, this._p);
    this.lista.forEach((e, i) => e.hueso.quaternion.copy(this._q[i]));
    this.cadera.position.copy(this._p);
  }
}
