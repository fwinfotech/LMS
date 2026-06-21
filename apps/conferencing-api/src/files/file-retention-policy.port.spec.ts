import { describe, expect, it } from 'vitest';

import { computeFileRetentionDueAt, isFileRetentionDue } from './file-retention-policy.port.js';

/**
 * T019 — PURE retention predicate unit tests (no HTTP/storage/DB — the 008
 * recording-retention-policy.port.spec.ts pattern). The due-time is the EARLIEST of
 * the file's own expiresAt and the policy retainUntil; a file is due only when ACTIVE
 * + retentionDueAt set + in the past + NOT held.
 */
describe('computeFileRetentionDueAt (T019, pure)', () => {
  const past = new Date('2026-01-01T00:00:00Z');
  const future = new Date('2027-01-01T00:00:00Z');

  it('returns the earliest of expiresAt / retainUntil', () => {
    expect(computeFileRetentionDueAt({ expiresAt: past, retainUntil: future })).toEqual(past);
    expect(computeFileRetentionDueAt({ expiresAt: future, retainUntil: past })).toEqual(past);
  });

  it('returns the only set value when one is null', () => {
    expect(computeFileRetentionDueAt({ expiresAt: future, retainUntil: null })).toEqual(future);
    expect(computeFileRetentionDueAt({ expiresAt: null, retainUntil: past })).toEqual(past);
  });

  it('returns null (safe default) when both are null', () => {
    expect(computeFileRetentionDueAt({ expiresAt: null, retainUntil: null })).toBeNull();
  });
});

describe('isFileRetentionDue (T019, pure)', () => {
  const now = new Date('2026-06-12T00:00:00Z');
  const past = new Date('2026-06-11T00:00:00Z');
  const future = new Date('2026-06-13T00:00:00Z');

  it('is true only for an ACTIVE file with a past retentionDueAt and no legal hold', () => {
    expect(
      isFileRetentionDue({ lifecycleState: 'ACTIVE', retentionDueAt: past, legalHold: false }, now),
    ).toBe(true);
  });

  it('is false while under legal hold (the hold delays, never cancels)', () => {
    expect(
      isFileRetentionDue({ lifecycleState: 'ACTIVE', retentionDueAt: past, legalHold: true }, now),
    ).toBe(false);
  });

  it('is false when retentionDueAt is null or in the future', () => {
    expect(
      isFileRetentionDue({ lifecycleState: 'ACTIVE', retentionDueAt: null, legalHold: false }, now),
    ).toBe(false);
    expect(
      isFileRetentionDue(
        { lifecycleState: 'ACTIVE', retentionDueAt: future, legalHold: false },
        now,
      ),
    ).toBe(false);
  });

  it('is false for non-ACTIVE lifecycle states (PENDING_UPLOAD / QUARANTINED / EXPIRED_DELETED)', () => {
    for (const lifecycleState of ['PENDING_UPLOAD', 'QUARANTINED', 'EXPIRED_DELETED']) {
      expect(
        isFileRetentionDue({ lifecycleState, retentionDueAt: past, legalHold: false }, now),
      ).toBe(false);
    }
  });
});
