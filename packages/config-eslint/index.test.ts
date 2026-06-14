import { describe, expect, it } from 'vitest';

import config from './index.js';

// Self-test: the shared config must forbid `any` (Art. XVII) and sort imports.
describe('@repo/config-eslint', () => {
  it('is a non-empty flat-config array', () => {
    expect(Array.isArray(config)).toBe(true);
    expect(config.length).toBeGreaterThan(0);
  });

  it('forbids explicit any', () => {
    const hasNoAny = config.some(
      (block) => block.rules?.['@typescript-eslint/no-explicit-any'] === 'error',
    );
    expect(hasNoAny).toBe(true);
  });

  it('enforces import sorting', () => {
    const hasSort = config.some((block) => block.rules?.['simple-import-sort/imports'] === 'error');
    expect(hasSort).toBe(true);
  });
});
