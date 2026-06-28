import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Frontend fold-in (D1): apps/web tests import the conferencing/novaflow fold-in barrels through bare
// specifiers (typed by ambient shims). The inline `unit` project runs under THIS root config, so the
// alias must resolve here too (apps/web/vite.config.ts carries the same alias for dev/build).
const fold = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

// NOTE: a root-level `resolve.alias` is NOT inherited by inline `test.projects` — each project gets
// its own config — so the fold-in aliases must be set ON each inline project that may import a barrel.
const foldAlias = {
  'conferencing-foldin': fold('./apps/conferencing-web/src/foldin.tsx'),
  'conferencing-screens': fold('./apps/conferencing-web/src/foldin-screens.tsx'),
  'workspace-foldin': fold('./apps/novaflow-web/src/foldin.tsx'),
  'workspace-screens': fold('./apps/novaflow-web/src/foldin-screens.tsx'),
};

// Repo-wide test projects. Per-package suites are picked up by the globs below.
// - unit:       fast, pure tests (domain rules, use-cases, utilities)
// - integration: repositories, SQL, job handlers, adapter boundaries (*.integration.test.ts)
// - invariants:  the Article-II safety-invariant gate (*.invariant.test.ts), wired here, populated by
//                011/015/018/020/009. CI fails closed once these exist.
//
// Consolidation note (M2.5): the merged VideoMeet web/admin apps run their React + jsdom suites
// under THEIR OWN vite config (jsdom env + MSW/jest-dom setupFiles in src/test/setup.ts). They are
// referenced below as standalone Vitest projects ('apps/conferencing-web' / 'apps/conferencing-admin'),
// which load each app's vite.config.ts. They are therefore EXCLUDED from the inline node-env
// unit/integration/invariants projects so their tests are not also run bare in node (where
// `document is not defined`). conferencing-mobile is a bare React Native app on JEST (jest.config.js),
// NOT Vitest — it is excluded from every Vitest project (its suite runs via `jest`, exactly like
// Lumen's own apps/mobile, whose RN/Jest-shaped tests are not part of the Vitest gate either).
const NON_VITEST_OR_OWN_PROJECT = [
  'apps/conferencing-web/**',
  'apps/conferencing-admin/**',
  'apps/conferencing-mobile/**',
  // NovaFlow web runs its React + jsdom suite as a standalone project (below); novaflow-mobile is a
  // bare React Native app (Jest, not Vitest) — both excluded from the inline node-env projects.
  'apps/novaflow-web/**',
  'apps/novaflow-mobile/**',
];

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: foldAlias },
        test: {
          name: 'unit',
          include: ['packages/**/*.test.{ts,tsx}', 'apps/**/*.test.{ts,tsx}'],
          exclude: [
            '**/*.integration.test.ts',
            '**/*.invariant.test.ts',
            '**/node_modules/**',
            ...NON_VITEST_OR_OWN_PROJECT,
          ],
        },
      },
      {
        resolve: { alias: foldAlias },
        test: {
          name: 'integration',
          include: ['packages/**/*.integration.test.ts', 'apps/**/*.integration.test.ts'],
          exclude: ['**/node_modules/**', ...NON_VITEST_OR_OWN_PROJECT],
        },
      },
      {
        resolve: { alias: foldAlias },
        test: {
          name: 'invariants',
          include: ['packages/**/*.invariant.test.ts', 'apps/**/*.invariant.test.ts'],
          exclude: ['**/node_modules/**', ...NON_VITEST_OR_OWN_PROJECT],
        },
      },
      // Standalone app projects: load each app's own vite.config.ts (jsdom + setupFiles).
      'apps/conferencing-web',
      'apps/conferencing-admin',
      'apps/novaflow-web',
    ],
  },
});
