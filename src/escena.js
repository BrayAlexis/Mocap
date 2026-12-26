import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function crearEscena(caja, personaje) {
  const r = new THREE.WebGLRenderer({ antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio, 2));
  r.shadowMap.enabled = true;
  caja.append(r.domElement);
  const escena = new THREE.Scene();
  escena.background = new THREE.Color('#9fd3c3');
  escena.fog = new THREE.Fog('#9fd3c3', 7, 16);
  const camara = new THREE.PerspectiveCamera(32, 1, 0.1, 60);
  const orbita = new OrbitControls(camara, r.domElement);
  orbita.maxPolarAngle = Math.PI * 0.53;
  orbita.minDistance = 1; orbita.maxDistance = 9;
  const encuadrar = () => { camara.position.set(0.9, 1.35, 4.6); orbita.target.set(0, 0.92, 0); orbita.update(); };
  encuadrar();

  escena.add(new THREE.HemisphereLight('#f4fff9', '#5b8f80', 1.9));
  const sol = new THREE.DirectionalLight('#fff3dd', 2.6);
  sol.position.set(2.2, 4, 3);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  sol.shadow.bias = -0.0004; sol.shadow.normalBias = 0.02;
  Object.assign(sol.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, far: 12 });
  escena.add(sol);
  const suelo = new THREE.Mesh(new THREE.CircleGeometry(16, 48), new THREE.MeshStandardMaterial({ color: '#86c2b0', roughness: 1 }));
  suelo.rotation.x = -Math.PI / 2; suelo.receiveShadow = true;
  const rejilla = new THREE.GridHelper(12, 24, '#4c8d7b', '#73b3a1');
  rejilla.position.y = 0.002;
  escena.add(suelo, rejilla);

  let lineas = null, verHuesos = false;
  // Con el esqueleto a la vista, las mallas se vuelven semitransparentes; se guarda su estado original.
  function verEsqueleto(si) {
    verHuesos = si;
    lineas.visible = si;
    for (const malla of api.personaje.mallas) for (const m of [].concat(malla.material)) {
      m.userData.original ??= { transparent: m.transparent, opacity: m.opacity };
      m.transparent = si || m.userData.original.transparent;
      m.opacity = m.userData.original.opacity * (si ? 0.45 : 1);
      m.needsUpdate = true;
    }
  }
  function cambiarPersonaje(p) {
    if (api.personaje) escena.remove(api.personaje.raiz, lineas);
    api.personaje = p;
    escena.add(p.raiz);
    lineas = new THREE.SkeletonHelper(p.raiz);
    lineas.setColors?.(new THREE.Color('#fff36b'), new THREE.Color('#ff5a3c'));
    escena.add(lineas);
    verEsqueleto(verHuesos);
  }

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = caja;
    if (!w || !h) return;
    r.setSize(w, h);
    camara.aspect = w / h;
    camara.fov = w < h * 0.62 ? 46 : 32;
    camara.updateProjectionMatrix();
  }).observe(caja);

  const api = {
    personaje: null, encuadrar, verEsqueleto, cambiarPersonaje,
    dibujar() { orbita.update(); r.render(escena, camara); },
  };
  cambiarPersonaje(personaje);
  return api;
}
