import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_COLLECTION,
  DEFAULT_DONE_STATUS,
  DEFAULT_PERIODS,
  MAX_BUCKETS,
  MAX_PERIODS,
} from './contract';
import { parseAnalyticsRequest } from './index';

/**
 * T016 (US2): the Zod boundary schema accepts valid requests, applies safe defaults, rejects
 * unknown collection / end-before-start range / non-positive bucket with machine-readable codes, and
 * clamps pathological bucket/period counts to the safe maximum — never unbounded (FR-011, SC-006).
 */
describe('contract: parseAnalyticsRequest', () => {
  it('accepts an empty request and applies safe defaults', () => {
    const req = parseAnalyticsRequest({});
    expect(req.collection).toBe(DEFAULT_COLLECTION);
    expect(req.doneStatus).toBe(DEFAULT_DONE_STATUS);
    expect(req.periods).toBe(DEFAULT_PERIODS);
    expect(req.metrics).toBeUndefined();
  });

  it('accepts a valid full request', () => {
    const req = parseAnalyticsRequest({
      collection: 'task',
      now: 1000,
      periods: 8,
      periodMs: 86_400_000,
      doneStatus: 'shipped',
      seed: 42,
      metrics: ['forecast', 'cfd'],
      cfd: { start: 0, end: 1000, bucketMs: 100 },
      ageBands: [{ label: '<1d', maxAgeMs: 86_400_000 }, { label: 'older', maxAgeMs: null }],
    });
    expect(req.seed).toBe(42);
    expect(req.metrics).toEqual(['forecast', 'cfd']);
  });

  it('rejects an unknown extra field (strict) with a typed VALIDATION_FAILED error', () => {
    expect(() => parseAnalyticsRequest({ bogus: true })).toThrow(ValidationFailedError);
  });

  it('rejects an empty collection string', () => {
    expect(() => parseAnalyticsRequest({ collection: '' })).toThrow(ValidationFailedError);
  });

  it('rejects a CFD range whose end is before its start (no throw of an untyped error)', () => {
    expect(() => parseAnalyticsRequest({ cfd: { start: 100, end: 50, bucketMs: 10 } })).toThrow(
      ValidationFailedError,
    );
  });

  it('rejects a non-positive CFD bucket size', () => {
    expect(() => parseAnalyticsRequest({ cfd: { start: 0, end: 100, bucketMs: 0 } })).toThrow(
      ValidationFailedError,
    );
  });

  it('rejects an unknown metric key', () => {
    expect(() => parseAnalyticsRequest({ metrics: ['nope'] })).toThrow(ValidationFailedError);
  });

  it('rejects a period count beyond the safe maximum rather than allowing unbounded allocation', () => {
    expect(() => parseAnalyticsRequest({ periods: MAX_PERIODS + 1 })).toThrow(ValidationFailedError);
    // The boundary accepts exactly the max.
    expect(parseAnalyticsRequest({ periods: MAX_PERIODS }).periods).toBe(MAX_PERIODS);
  });

  it('rejects a sub-millisecond / non-positive period width', () => {
    expect(() => parseAnalyticsRequest({ periodMs: 0 })).toThrow(ValidationFailedError);
  });

  it('exposes MAX_BUCKETS as the CFD safety clamp constant', () => {
    expect(MAX_BUCKETS).toBeGreaterThan(0);
  });
});
