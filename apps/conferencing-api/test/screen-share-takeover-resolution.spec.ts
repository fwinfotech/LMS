/**
 * T028 — US6 (SC-005, FR-014): the pure, side-effect-free one-active-share
 * resolver. Given (callerIsHost, activeCount, maxConcurrentShares, takeoverPolicy)
 * it returns the deterministic outcome (START | TAKEOVER | REPLACE | REFUSE). No
 * DB, no SDK — pins the contention matrix so a future N>1 change is explicit.
 */
import { describe, expect, it } from 'vitest';

import { resolveShareStart } from '../src/media/screen-share.mappers.js';

describe('resolveShareStart (T028, FR-014)', () => {
  it('idle + under limit → START (no replacement)', () => {
    expect(
      resolveShareStart({
        callerIsHost: false,
        activeCount: 0,
        maxConcurrentShares: 1,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('START');
    expect(
      resolveShareStart({
        callerIsHost: true,
        activeCount: 0,
        maxConcurrentShares: 1,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('START');
  });

  it('host + at limit (active) → TAKEOVER (host always wins)', () => {
    expect(
      resolveShareStart({
        callerIsHost: true,
        activeCount: 1,
        maxConcurrentShares: 1,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('TAKEOVER');
  });

  it('non-host + at limit + policy=refuse → REFUSE', () => {
    expect(
      resolveShareStart({
        callerIsHost: false,
        activeCount: 1,
        maxConcurrentShares: 1,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('REFUSE');
  });

  it('non-host + at limit + policy=replace → REPLACE', () => {
    expect(
      resolveShareStart({
        callerIsHost: false,
        activeCount: 1,
        maxConcurrentShares: 1,
        takeoverPolicy: 'replace',
      }),
    ).toBe('REPLACE');
  });

  it('N>1: non-host under a higher limit → START (model accommodates N>1)', () => {
    expect(
      resolveShareStart({
        callerIsHost: false,
        activeCount: 1,
        maxConcurrentShares: 3,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('START');
    expect(
      resolveShareStart({
        callerIsHost: false,
        activeCount: 3,
        maxConcurrentShares: 3,
        takeoverPolicy: 'refuse',
      }),
    ).toBe('REFUSE');
  });
});
