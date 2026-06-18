import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

const base = (name: string, suffix: string) => ({
  plugins: [tsconfigPaths()],
  test: {
    name,
    include: [`{packages,apps}/*/src/**/*.${suffix}.test.{ts,tsx}`],
    environment: 'node' as const,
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
