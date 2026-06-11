import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    // GOTCHA: Nest decorators need emitDecoratorMetadata, which esbuild (the
    // default vitest transformer) does not support. unplugin-swc (Rollup
    // plugin form, mirrors .swcrc) compiles tests so DI metadata works.
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        parser: { syntax: 'typescript', tsx: false, decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
        target: 'es2022',
        keepClassNames: true,
      },
    }),
  ],
  resolve: {
    // Resolve workspace deps to TypeScript sources so tests run on a fresh
    // clone without building dist first.
    alias: {
      '@repo/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url),
      ),
      '@repo/database': fileURLToPath(
        new URL('../../packages/database/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    setupFiles: ['./test/setup.ts'],
    // Integration suites share the dev Postgres — run files sequentially so
    // sweepers/lockouts/audit assertions never race across workers.
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
