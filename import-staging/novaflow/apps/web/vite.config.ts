import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Workspace packages (@novaflow/*) resolve via pnpm symlinks to their built dist (turbo builds
// deps first). The React plugin provides Fast Refresh + the automatic JSX runtime.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: { outDir: 'dist', sourcemap: true },
});
