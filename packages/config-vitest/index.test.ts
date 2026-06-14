import { describe, expect, it } from 'vitest';

import { basePreset, coveragePreset } from './index.js';

describe('@repo/config-vitest', () => {
  it('exposes a v8 coverage preset', () => {
    expect(coveragePreset.provider).toBe('v8');
    expect(coveragePreset.thresholds.lines).toBeGreaterThanOrEqual(0);
  });

  it('exposes a node base preset with coverage wired', () => {
    expect(basePreset.environment).toBe('node');
    expect(basePreset.coverage).toBe(coveragePreset);
  });
});
