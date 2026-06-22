import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

const base = (name: string, suffix: string) => ({
  plugins: [tsconfigPaths()],
  test: {
    name,
    include: [`{packages,apps}/*/src/**/*.${suffix}.test.{ts,tsx}`],
    environment: 'node' as const,
    // Enables @testing-library/react's automatic cleanup between tests (jsdom files set their
    // environment per-file via a // @vitest-environment pragma).
    globals: true,
    passWithNoTests: true,
  },
});

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    passWithNoTests: true,
    projects: [base('unit', 'unit'), base('integration', 'integration'), base('invariants', 'invariant')],
  },
});
