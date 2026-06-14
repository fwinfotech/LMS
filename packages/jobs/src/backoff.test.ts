import { describe, expect, it } from 'vitest';

import { backoffDelayMs, DEFAULT_BACKOFF, shouldRetry } from './backoff';

describe('backoff', () => {
  it('grows exponentially and caps at maxDelayMs', () => {
    expect(backoffDelayMs(1)).toBe(1_000);
    expect(backoffDelayMs(2)).toBe(2_000);
    expect(backoffDelayMs(3)).toBe(4_000);
    expect(backoffDelayMs(100)).toBe(DEFAULT_BACKOFF.maxDelayMs);
  });

  it('applies bounded jitter', () => {
    expect(backoffDelayMs(1, DEFAULT_BACKOFF, 0.5)).toBe(1_500);
    expect(backoffDelayMs(1, DEFAULT_BACKOFF, 2)).toBe(2_000); // clamped to 1
  });

  it('retries until maxAttempts then routes to DLQ', () => {
    expect(shouldRetry(4)).toBe(true);
    expect(shouldRetry(5)).toBe(false);
  });
});
