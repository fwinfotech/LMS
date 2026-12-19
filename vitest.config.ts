import { defineConfig } from 'vitest/config';

// Repo-wide test projects. Per-package suites are picked up by the globs below.
// - unit:       fast, pure tests (domain rules, use-cases, utilities)
// - integration: repositories, SQL, job handlers, adapter boundaries (*.integration.test.ts)
// - invariants:  the Article-II safety-invariant gate (*.invariant.test.ts), wired here, populated by
//                011/015/018/020/009. CI fails closed once these exist.

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/**/*.test.{ts,tsx}', 'apps/**/*.test.{ts,tsx}'],
          exclude: ['**/*.integration.test.ts', '**/*.invariant.test.ts', '**/node_modules/**'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['packages/**/*.integration.test.ts', 'apps/**/*.integration.test.ts'],
          exclude: ['**/node_modules/**'],
        },
      },
      {
        test: {
          name: 'invariants',
          include: ['packages/**/*.invariant.test.ts', 'apps/**/*.invariant.test.ts'],
          exclude: ['**/node_modules/**'],
        },
      },
    ],
  },
});
