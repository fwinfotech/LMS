// Shared Vitest preset (Article XX). Packages spread this into their config.
export const coveragePreset = {
  provider: 'v8' as const,
  reporter: ['text', 'html', 'lcov'] as const,
  // Thresholds start at 0 on the empty skeleton; raised as features land.
  thresholds: { lines: 0, functions: 0, branches: 0, statements: 0 },
};

export const basePreset = {
  globals: true,
  environment: 'node' as const,
  coverage: coveragePreset,
  reporters: ['default'] as const,
};

export type BasePreset = typeof basePreset;
