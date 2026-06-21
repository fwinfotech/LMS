import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Resolve workspace deps to TypeScript sources so dev server, tests and
    // builds all work without pre-building the packages.
    alias: {
      '@repo/conferencing-api-client': fileURLToPath(
        new URL('../../packages/conferencing-api-client/src/index.ts', import.meta.url),
      ),
      '@repo/conferencing-domain': fileURLToPath(
        new URL('../../packages/conferencing-domain/src/index.ts', import.meta.url),
      ),
    },
  },
  server: {
    port: 5174,
  },
  test: {
    // Named so the root vitest.config can reference this app as a standalone Vitest project
    // (`--project conferencing-admin`); jsdom + MSW/jest-dom setup live here, not in the root node-env projects.
    name: 'conferencing-admin',
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
