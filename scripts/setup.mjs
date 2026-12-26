// Copia el motor de MediaPipe y descarga los modelos de Google.
// Se puede ejecutar varias veces: solo baja lo que falta.
import { access, copyFile, mkdir, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const origenWasm = join(raiz, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasm = join(raiz, 'public/wasm');
const modelos = join(raiz, 'public/models');
const BASE = 'https://storage.googleapis.com/mediapipe-models';
const MODELOS = [
  ...['lite', 'full', 'heavy'].map((n) => [`pose_landmarker_${n}.task`, `${BASE}/pose_landmarker/pose_landmarker_${n}/float16/1/pose_landmarker_${n}.task`]),
  ['hand_landmarker.task', `${BASE}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`],
];

const existe = (f) => access(f).then(() => true, () => false);

// Un .task es un zip, aunque los de Google llevan un par de bytes antes de la firma "PK".
// Así se detecta una descarga rota o una página de error guardada como modelo.
async function esValido(f) {
  if (!(await existe(f))) return false;
  const h = await open(f);
  const { buffer } = await h.read(Buffer.alloc(16), 0, 16, 0);
  await h.close();
  return buffer.includes('PK\x03\x04');
}

await mkdir(wasm, { recursive: true });
await mkdir(modelos, { recursive: true });

if (!(await existe(origenWasm))) {
  console.error('Falta MediaPipe. Ejecuta primero:  npm install');
  process.exit(1);
}
for (const f of await readdir(origenWasm)) {
  if (f.startsWith('vision_')) await copyFile(join(origenWasm, f), join(wasm, f));
}

let fallos = 0;
for (const [nombre, url] of MODELOS) {
  const destino = join(modelos, nombre);
  if (await esValido(destino)) continue;
  process.stdout.write(`Descargando ${nombre}... `);
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const datos = Buffer.from(await r.arrayBuffer());
    await writeFile(destino + '.tmp', datos);
    if (!(await esValido(destino + '.tmp'))) throw new Error('el archivo recibido no es un modelo');
    await rename(destino + '.tmp', destino);
    console.log(`listo (${(datos.length / 1e6).toFixed(1)} MB)`);
  } catch (e) {
    await rm(destino + '.tmp', { force: true });
    fallos++;
    console.log(`falló: ${e.cause?.code ?? e.message}`);
    console.log(`  Puedes bajarlo a mano de ${url}\n  y guardarlo en public/models/`);
  }
}
console.log(fallos ? `Faltan ${fallos} modelo(s). La página abrirá, pero no podrá usarlos.` : 'MediaPipe está listo.');
