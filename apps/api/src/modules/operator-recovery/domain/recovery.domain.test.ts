import { describe, expect, it } from 'vitest';

import {
  InvalidRecoveryStateError,
  RecoveryForbiddenError,
  RecoveryNotFoundError,
  RecoveryValidationError,
} from './errors';
import {
  BulkCeiling,
  isRetryableRequestState,
  mapRequestState,
  ParkedAge,
  ResendPace,
} from './recovery';

describe('BulkCeiling.assertWithinCeiling', () => {
  it('passes at the ceiling', () => {
    expect(() => BulkCeiling.assertWithinCeiling(100, 100)).not.toThrow();
    expect(() => BulkCeiling.assertWithinCeiling(1, 100)).not.toThrow();
  });

  it('refuses at ceiling+1 with a validation error before any work (FR-016)', () => {
    expect(() => BulkCeiling.assertWithinCeiling(101, 100)).toThrow(RecoveryValidationError);
  });

  it('refuses an empty bulk action', () => {
    expect(() => BulkCeiling.assertWithinCeiling(0, 100)).toThrow(RecoveryValidationError);
  });
});

describe('ResendPace.intervalMs', () => {
  it('derives 200ms at the default 5/s', () => {
    expect(ResendPace.intervalMs(5)).toBe(200);
  });

  it('derives 1000ms at 1/s', () => {
    expect(ResendPace.intervalMs(1)).toBe(1000);
  });

  it('refuses a non-positive rate', () => {
    expect(() => ResendPace.intervalMs(0)).toThrow(RecoveryValidationError);
  });
});

describe('ParkedAge.of', () => {
  it('derives elapsed ms since the parked time', () => {
    const since = new Date('2026-06-01T00:00:00.000Z');
    const now = new Date('2026-06-01T00:00:10.000Z');
    expect(ParkedAge.of(now, since)).toBe(10_000);
  });

  it('clamps a future parked time to zero', () => {
    const since = new Date('2026-06-02T00:00:00.000Z');
    const now = new Date('2026-06-01T00:00:00.000Z');
    expect(ParkedAge.of(now, since)).toBe(0);
  });
});

describe('mapRequestState / isRetryableRequestState', () => {
  it('maps every documented source status', () => {
    expect(mapRequestState('pending')).toBe('in_progress');
    expect(mapRequestState('processing')).toBe('in_progress');
    expect(mapRequestState('completed')).toBe('complete');
    expect(mapRequestState('held')).toBe('held');
    expect(mapRequestState('failed')).toBe('set_aside');
    expect(mapRequestState('cancelled')).toBe('set_aside');
    expect(mapRequestState('dead')).toBe('set_aside');
  });

  it('maps an unknown status to set_aside (fail-visible, never hidden)', () => {
    expect(mapRequestState('weird')).toBe('set_aside');
  });

  it('marks only set-aside requests retryable (FR-009)', () => {
    expect(isRetryableRequestState('failed')).toBe(true);
    expect(isRetryableRequestState('dead')).toBe(true);
    expect(isRetryableRequestState('completed')).toBe(false);
    expect(isRetryableRequestState('held')).toBe(false);
    expect(isRetryableRequestState('processing')).toBe(false);
  });
});

describe('recovery typed errors carry machine-readable codes', () => {
  it('each error has its stable code and kind', () => {
    expect(new RecoveryForbiddenError().code).toBe('RECOVERY_FORBIDDEN');
    expect(new RecoveryForbiddenError().kind).toBe('forbidden');
    expect(new RecoveryNotFoundError().code).toBe('RECOVERY_NOT_FOUND');
    expect(new RecoveryNotFoundError().kind).toBe('not_found');
    expect(new InvalidRecoveryStateError().code).toBe('INVALID_RECOVERY_STATE');
    expect(new InvalidRecoveryStateError().kind).toBe('conflict');
    expect(new RecoveryValidationError().code).toBe('RECOVERY_VALIDATION_FAILED');
    expect(new RecoveryValidationError().kind).toBe('validation_failed');
  });
});
