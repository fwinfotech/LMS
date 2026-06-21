import { fileURLToPath } from 'node:url';
import swc from 'unplugin-swc';
import { defineConfig, type ViteUserConfig } from 'vitest/config';

/** Vitest 4 moved `poolOptions` to a TOP-LEVEL option, but its published type — as resolved
 *  under @types/node@25 in this workspace — does not expose it on the config surface even
 *  though the runtime applies it (no deprecation; the singleFork pool is honored). Declaring
 *  the one knob here keeps full type-checking everywhere else. (A dependency type-resolution
 *  gap, not a code issue.) */
type VitestConfig = ViteUserConfig & {
  poolOptions?: { forks?: { singleFork?: boolean; execArgv?: readonly string[] } };
};

const config: VitestConfig = {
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
      '@repo/conferencing-domain': fileURLToPath(
        new URL('../../packages/conferencing-domain/src/index.ts', import.meta.url),
      ),
      '@repo/conferencing-db': fileURLToPath(
        new URL('../../packages/conferencing-db/src/index.ts', import.meta.url),
      ),
    },
  },
  // Run every test file in ONE persistent fork. The forks pool otherwise spawns a
  // worker per file, and on Windows under this large suite (850+ DB-hitting tests) a
  // worker intermittently dies with "worker exited unexpectedly", flaking ~5-6 tests.
  // A single long-lived fork removes the worker-spawn-crash cycle entirely. Files run
  // sequentially (fileParallelism:false) so there is no cross-file DB race, and each spec
  // creates/tears down its own Nest app + org data, so single-process reuse is safe.
  // NOTE (Vitest 4): poolOptions is a TOP-LEVEL option now (it was removed from `test`),
  // so it lives here — under `test` it was silently ignored (the migration's pool rework).
  // ...and give that single long-lived fork a large heap: 900+ DB-integration
  // tests each spin up a Nest app + Prisma client in the SAME process, so the
  // default ~2GB old-space fills and the fork dies with "worker exited
  // unexpectedly" (an OOM, not a spawn crash). 6GB holds the full suite with
  // headroom as it grows across remaining features.
  poolOptions: { forks: { singleFork: true, execArgv: ['--max-old-space-size=6144'] } },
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
};

export default defineConfig(config);
