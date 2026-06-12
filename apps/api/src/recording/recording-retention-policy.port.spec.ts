import { describe, expect, it } from 'vitest';
import {
  computeRecordingRetentionDueAt,
  DefaultRecordingRetentionPolicyAdapter,
  isRecordingRetentionDue,
} from './recording-retention-policy.port.js';
import type { ApiEnv } from '../config/env.js';

/**
 * T023 — PURE retention-predicate unit tests (no HTTP/SFU/DB, the 006 pattern). The
 * due-time computation + the legal-hold-aware claim predicate + the per-vertical
 * default window. These guard the rule the sweeper enforces (Article X).
 */

const past = new Date('2026-01-01T00:00:00.000Z');
const future = new Date('2030-01-01T00:00:00.000Z');
const now = new Date('2026-06-12T00:00:00.000Z');

describe('computeRecordingRetentionDueAt (pure)', () => {
  it('returns null while the meeting is live (a live recording is never due)', () => {
    expect(
      computeRecordingRetentionDueAt({ meetingEndedAt: null, retainUntil: future }),
    ).toBeNull();
  });

  it('returns retainUntil once the meeting has ended', () => {
    const ended = new Date('2026-06-11T10:00:00.000Z');
    expect(
      computeRecordingRetentionDueAt({ meetingEndedAt: ended, retainUntil: future }),
    ).toBe(future);
  });
});

describe('isRecordingRetentionDue (pure)', () => {
  it('is true only when FINALIZED + retentionDueAt set + in the past + NOT legalHold', () => {
    expect(
      isRecordingRetentionDue(
        { status: 'FINALIZED', retentionDueAt: past, legalHold: false },
        now,
      ),
    ).toBe(true);
  });

  it('is false for non-FINALIZED statuses (ACTIVE/PENDING/FAILED/DELETED_BY_RETENTION)', () => {
    for (const status of ['ACTIVE', 'PENDING', 'FAILED', 'DELETED_BY_RETENTION']) {
      expect(
        isRecordingRetentionDue({ status, retentionDueAt: past, legalHold: false }, now),
      ).toBe(false);
    }
  });

  it('is false while under legal hold (the hold suppresses the claim)', () => {
    expect(
      isRecordingRetentionDue(
        { status: 'FINALIZED', retentionDueAt: past, legalHold: true },
        now,
      ),
    ).toBe(false);
  });

  it('is false when retentionDueAt is null or in the future', () => {
    expect(
      isRecordingRetentionDue(
        { status: 'FINALIZED', retentionDueAt: null, legalHold: false },
        now,
      ),
    ).toBe(false);
    expect(
      isRecordingRetentionDue(
        { status: 'FINALIZED', retentionDueAt: future, legalHold: false },
        now,
      ),
    ).toBe(false);
  });
});

describe('DefaultRecordingRetentionPolicyAdapter (per-vertical default)', () => {
  function adapterWith(
    defaultDays: number,
    byVertical: Record<string, number>,
  ): DefaultRecordingRetentionPolicyAdapter {
    const env = {
      recordingRetentionDefaultDays: defaultDays,
      recordingRetentionDefaultByVertical: byVertical,
    } as unknown as ApiEnv;
    return new DefaultRecordingRetentionPolicyAdapter(env);
  }

  it('returns null retainUntil + no hold while the meeting is live', async () => {
    const decision = await adapterWith(30, {}).policyFor({
      meetingId: 'm1',
      meetingEndedAt: null,
    });
    expect(decision.retainUntil).toBeNull();
    expect(decision.legalHold).toBe(false);
  });

  it('uses the base default window when no vertical override matches', async () => {
    const ended = new Date('2026-06-11T00:00:00.000Z');
    const decision = await adapterWith(30, { therapy: 7 }).policyFor({
      meetingId: 'm1',
      meetingEndedAt: ended,
      vertical: 'education',
    });
    expect(decision.retainUntil?.getTime()).toBe(
      ended.getTime() + 30 * 24 * 60 * 60 * 1000,
    );
    expect(decision.legalHold).toBe(false);
  });

  it('picks the per-vertical window (therapy shorter, education longer)', async () => {
    const ended = new Date('2026-06-11T00:00:00.000Z');
    const byVertical = { therapy: 7, education: 180 };
    const therapy = await adapterWith(30, byVertical).policyFor({
      meetingId: 'm1',
      meetingEndedAt: ended,
      vertical: 'therapy',
    });
    const education = await adapterWith(30, byVertical).policyFor({
      meetingId: 'm2',
      meetingEndedAt: ended,
      vertical: 'education',
    });
    expect(therapy.retainUntil?.getTime()).toBe(
      ended.getTime() + 7 * 24 * 60 * 60 * 1000,
    );
    expect(education.retainUntil?.getTime()).toBe(
      ended.getTime() + 180 * 24 * 60 * 60 * 1000,
    );
    // therapy retains for a SHORTER window than education.
    expect(therapy.retainUntil!.getTime()).toBeLessThan(
      education.retainUntil!.getTime(),
    );
  });
});
