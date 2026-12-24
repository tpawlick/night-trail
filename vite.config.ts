import { defineConfig } from 'vite';

declare const process: { env: Record<string, string | undefined> };

export default defineConfig({
  // The tests' server keeps its prepared packages apart from the one somebody may be playing on.
  cacheDir: process.env.NO_HMR ? 'node_modules/.vite-test' : undefined,
  // Works from any folder of any site.
  base: './',
  // NO_HMR=1 is used by the screenshot tooling so that edits never reload a page mid-capture.
  // An address of its own, never another one: on 5173 and 5174 the older games may be running.
  server: { port: 5200, strictPort: true, hmr: process.env.NO_HMR ? false : undefined },
  // Some addons (GLTFLoader) import bare `three`; point them at the WebGPU build so
  // the bundle only ever contains one copy of every class.
  resolve: { alias: [{ find: /^three$/, replacement: 'three/webgpu' }] },
  // Prepared together at start: found one by one, they would each bring their own copy of three.
  optimizeDeps: { include: ['three/webgpu', 'three/addons/tsl/display/BloomNode.js', 'three/addons/tsl/display/FXAANode.js'] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
});
