import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Workspace packages (@repo/*) resolve via pnpm symlinks to their built dist (turbo builds
// deps first). The React plugin provides Fast Refresh + the automatic JSX runtime.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  build: { outDir: 'dist', sourcemap: true },
  test: {
    // Standalone Vitest project (`--project novaflow-web`); jsdom env for the React component
    // suite. No jest-dom setup needed — the suite uses plain @testing-library/react assertions.
    // Excluded from the root node-env unit/integration/invariants projects (see vitest.config.ts).
    name: 'novaflow-web',
    environment: 'jsdom',
    // globals:true lets @testing-library/react auto-register afterEach(cleanup) so the jsdom DOM is
    // reset between tests (focus-trap / role queries otherwise see stale mounted trees). Matches the
    // setup NovaFlow's own root vitest config used.
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
