// Guarda las tomas y el personaje propio en este navegador (IndexedDB) para que sigan ahí al volver.
const abrir = () => new Promise((ok, mal) => {
  const r = indexedDB.open('mocap', 2);
  r.onupgradeneeded = () => {
    for (const n of ['tomas', 'modelos']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: 'id' });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => mal(r.error);
});
async function usar(almacen, modo, f) {
  const db = await abrir();
  try {
    return await new Promise((ok, mal) => {
      const tx = db.transaction(almacen, modo), r = f(tx.objectStore(almacen));
      tx.oncomplete = () => ok(r.result);
      tx.onerror = tx.onabort = () => mal(tx.error);
    });
  } finally { db.close(); }
}
export const leerTomas = () => usar('tomas', 'readonly', (s) => s.getAll());
export const guardarToma = (t) => usar('tomas', 'readwrite', (s) => s.put(t));
export const borrarToma = (id) => usar('tomas', 'readwrite', (s) => s.delete(id));
// Un solo personaje propio: { id: 'propio', nombre, datos: Blob, activo }.
export const leerModelo = () => usar('modelos', 'readonly', (s) => s.get('propio'));
export const guardarModelo = (m) => usar('modelos', 'readwrite', (s) => s.put(m));
