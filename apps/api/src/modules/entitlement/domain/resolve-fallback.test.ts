import { describe, expect, it } from 'vitest';

import { resolveFallback } from './resolve-fallback';

describe('resolveFallback truth table (035, FR-003)', () => {
  it('defaults: production fails closed (deny), every other env allows', () => {
    expect(resolveFallback('production')).toBe('deny');
    expect(resolveFallback('development')).toBe('allow');
    expect(resolveFallback('test')).toBe('allow');
    expect(resolveFallback('staging')).toBe('allow');
  });

  it('an operator override wins in both directions', () => {
    // Force-allow in production (e.g. an early free-tier prod deployment).
    expect(resolveFallback('production', 'allow')).toBe('allow');
    // Force-deny in development (e.g. to exercise the paywall locally).
    expect(resolveFallback('development', 'deny')).toBe('deny');
    expect(resolveFallback('test', 'deny')).toBe('deny');
  });
});
