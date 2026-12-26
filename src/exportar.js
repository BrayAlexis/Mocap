import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

// raiz debe ser un personaje nuevo (personaje.nuevo()) para que el archivo conserve la pose de reposo.
export async function crearGLB(raiz, clips) {
  const datos = await new GLTFExporter().parseAsync(raiz, { binary: true, animations: clips, onlyVisible: false });
  return new Blob([datos], { type: 'model/gltf-binary' });
}

export function descargar(blob, nombre) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export const nombreArchivo = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'toma';
