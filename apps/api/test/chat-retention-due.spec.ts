/**
 * T058 — pure unit test for the retention due-time computation + claim predicate
 * (SC-008, FR-016/FR-017). No DB. Pins the bucketing rule so a long-running
 * meeting's chat is not tombstoned prematurely (Edge Cases) and the missing-policy
 * safe default is explicit (Article X).
 */
import { describe, expect, it } from 'vitest';
import {
  computeRetentionDueAt,
  isRetentionDue,
} from '../src/chat/retention-policy.port.js';

describe('computeRetentionDueAt (T058, SC-008)', () => {
  it('null endedAt (meeting live) → not due (null)', () => {
    expect(
      computeRetentionDueAt({ meetingEndedAt: null, retainUntil: new Date() }),
    ).toBeNull();
  });

  it('ended meeting → the policy retainUntil (meeting-end + org window)', () => {
    const ended = new Date('2026-06-01T10:00:00Z');
    const retainUntil = new Date('2026-07-01T10:00:00Z');
    expect(
      computeRetentionDueAt({ meetingEndedAt: ended, retainUntil }),
    ).toEqual(retainUntil);
  });
});

describe('isRetentionDue (T058, FR-017/FR-019)', () => {
  const now = new Date('2026-06-15T00:00:00Z');
  const past = new Date('2026-06-01T00:00:00Z');
  const future = new Date('2026-07-01T00:00:00Z');

  it('ACTIVE + retentionDueAt in the past + no hold → due', () => {
    expect(
      isRetentionDue(
        { state: 'ACTIVE', retentionDueAt: past, legalHold: false },
        now,
      ),
    ).toBe(true);
  });

  it('retentionDueAt in the future → not due (never tombstone prematurely)', () => {
    expect(
      isRetentionDue(
        { state: 'ACTIVE', retentionDueAt: future, legalHold: false },
        now,
      ),
    ).toBe(false);
  });

  it('null retentionDueAt (no policy / live meeting) → not due', () => {
    expect(
      isRetentionDue(
        { state: 'ACTIVE', retentionDueAt: null, legalHold: false },
        now,
      ),
    ).toBe(false);
  });

  it('legalHold → never due even when past (FR-019)', () => {
    expect(
      isRetentionDue(
        { state: 'ACTIVE', retentionDueAt: past, legalHold: true },
        now,
      ),
    ).toBe(false);
  });

  it('already TOMBSTONED → not due (idempotent, no re-tombstone)', () => {
    expect(
      isRetentionDue(
        { state: 'TOMBSTONED', retentionDueAt: past, legalHold: false },
        now,
      ),
    ).toBe(false);
  });
});
