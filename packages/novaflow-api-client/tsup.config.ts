import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  // Browser + Node: the client runs in the web SPA and the RN app.
  target: 'es2022',
});
