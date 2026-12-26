// Personajes: el básico, hecho por código, o uno propio (.fbx o .glb con esqueleto de Mixamo).
// Todos ofrecen lo mismo: raiz, huesos (nombre corto → Bone), mallas, adaptador y nuevo(),
// que devuelve otra copia en reposo para exportar.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { Adaptador, ANIMADOS, esDedo } from './adaptador.js';
import { crearPersonaje } from './personaje.js';

export function personajeBasico() {
  const p = crearPersonaje();
  return { ...p, nombre: 'Básico', mallas: [p.malla], adaptador: new Adaptador(p.raiz, p.huesos), nuevo: personajeBasico };
}

// Busca los huesos por su nombre de Mixamo; acepta prefijos como «mixamorig:» o «mixamorig1».
function buscarHuesos(modelo) {
  const todos = [];
  modelo.traverse((o) => { if (o.isBone) todos.push(o); });
  const limpio = (n) => n.replace(/[^A-Za-z0-9_]/g, '');
  const huesos = {}, faltan = [];
  // Puntas de los dedos (…4): no se animan, pero sirven para saber hacia dónde apunta la última falange.
  for (const corto of [...ANIMADOS.map((h) => h.corto), ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((d) => ['Left', 'Right'].map((s) => `${s}Hand${d}4`))]) {
    const b = todos.find((o) => limpio(o.name) === 'mixamorig' + corto) ?? todos.find((o) => limpio(o.name).endsWith(corto));
    if (b) huesos[corto] = b;
    else if (!esDedo(corto)) faltan.push(corto);
  }
  if (faltan.length) throw new Error(`Este modelo no tiene un esqueleto de Mixamo completo. Faltan: ${faltan.join(', ')}.`);
  return huesos;
}

// Materiales de iluminación física, como el resto de la escena y el .glb.
function material(a) {
  if (a.isMeshStandardMaterial) return a;
  const datos = { name: a.name, color: a.color, map: a.map, normalMap: a.normalMap, emissive: a.emissive, emissiveMap: a.emissiveMap, alphaMap: a.alphaMap, transparent: a.transparent, opacity: a.opacity, side: a.side };
  return new THREE.MeshStandardMaterial({ ...Object.fromEntries(Object.entries(datos).filter(([, v]) => v != null)), roughness: 0.7, metalness: 0 });
}

function preparar(obj) {
  // Algunos FBX repiten huesos en cadena con el mismo nombre; se renombran para que la animación
  // vaya al primero y el .glb no tenga nombres ambiguos.
  const vistos = new Map();
  obj.traverse((o) => {
    if (o.isBone) { const n = vistos.get(o.name) ?? 0; vistos.set(o.name, n + 1); if (n) o.name = `${o.name}_${n}`; }
    if (o.isMesh) {
      o.material = Array.isArray(o.material) ? o.material.map(material) : material(o.material);
      o.castShadow = true;
      o.frustumCulled = false; // la caja de la malla no sigue a los huesos
    }
  });
  obj.animations = [];
}

export async function cargarModelo(datos, nombre) {
  const buf = await datos.arrayBuffer();
  const obj = /\.fbx$/i.test(nombre) ? new FBXLoader().parse(buf, '') : (await new GLTFLoader().parseAsync(buf, '')).scene;
  preparar(obj);
  buscarHuesos(obj); // falla aquí, antes de cambiar de personaje, si no sirve

  const crear = () => {
    const modelo = clone(obj), raiz = new THREE.Group();
    raiz.name = 'Personaje';
    raiz.add(modelo);
    const huesos = buscarHuesos(modelo);
    // Mixamo suele venir en centímetros: se pasa a metros mirando la altura de la cadera.
    raiz.updateMatrixWorld(true);
    const y = huesos.Hips.getWorldPosition(new THREE.Vector3()).y;
    if (y > 5) modelo.scale.multiplyScalar(0.01);
    const mallas = [];
    modelo.traverse((o) => { if (o.isMesh) mallas.push(o); });
    return { raiz, huesos, mallas, nombre, dedos: !!huesos.LeftHandIndex1, adaptador: new Adaptador(raiz, huesos), nuevo: crear };
  };
  return crear();
}
