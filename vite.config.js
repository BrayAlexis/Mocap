import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // 'mpa': si falta un modelo, el servidor responde 404 en vez de devolver index.html.
  appType: 'mpa',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
