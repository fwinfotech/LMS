import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T020 — the recording-retention-policy seam (FR-019/FR-021, C4; owned by 014). The
 * organization's configurable recording-retention window and the per-recording
 * legal-hold flag are owned by 014 (admin console). The default
 * {@link DefaultRecordingRetentionPolicyAdapter} returns the safe "meeting-end +
 * the per-vertical default window" and NO legal hold. `retainUntil` is null until
 * the meeting ends (a live recording is never due, Article X). This feature owns
 * the ENFORCEMENT (the server-side, idempotent, due-time-bucketed delete sweep);
 * it does not build the admin UI that sets the value. When 014 lands it REPLACES
 * the binding without changing the interface. Mirrors 006's retention-policy port.
 */

export interface RecordingRetentionDecision {
  /** Delete-after time = meeting endedAt + the org/per-vertical window; null until ended. */
  readonly retainUntil: Date | null;
  /** When true, retention deletion is suppressed for the recording (FR-021). */
  readonly legalHold: boolean;
}

export interface RecordingRetentionPolicyPort {
  policyFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
    /** The vertical/template key (for the per-vertical default), when known. */
    vertical?: string | null;
  }): Promise<RecordingRetentionDecision>;
}

export const RECORDING_RETENTION_POLICY_PORT = Symbol(
  'RECORDING_RETENTION_POLICY_PORT',
);

/**
 * Pure due-time computation (mirrors 006's computeRetentionDueAt): the delete-after
 * time is the policy's `retainUntil` when set, else null (a live meeting / no
 * policy is never due). No side effects — the bucketing rule the sweeper enforces
 * (Article X).
 */
export function computeRecordingRetentionDueAt(input: {
  meetingEndedAt: Date | null;
  retainUntil: Date | null;
}): Date | null {
  if (input.meetingEndedAt === null) return null; // meeting live → never due
  return input.retainUntil;
}

/**
 * Pure claim predicate (mirrors 006's isRetentionDue): a recording is due iff it is
 * FINALIZED AND its retentionDueAt is set and in the past AND it is NOT under legal
 * hold (FR-019).
 */
export function isRecordingRetentionDue(
  recording: {
    status: string;
    retentionDueAt: Date | null;
    legalHold: boolean;
  },
  now: Date,
): boolean {
  if (recording.status !== 'FINALIZED') return false;
  if (recording.legalHold) return false;
  if (recording.retentionDueAt === null) return false;
  return recording.retentionDueAt.getTime() <= now.getTime();
}

/**
 * Safe default: meeting-end + the per-vertical default window (env-driven; shorter
 * for therapy, longer for education), no legal hold (FR-019). The per-vertical map
 * overrides the base RECORDING_RETENTION_DEFAULT_DAYS when a matching key exists.
 */
@Injectable()
export class DefaultRecordingRetentionPolicyAdapter
  implements RecordingRetentionPolicyPort
{
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async policyFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
    vertical?: string | null;
  }): Promise<RecordingRetentionDecision> {
    if (input.meetingEndedAt === null) {
      // Meeting still live — never due yet (Article X, never delete prematurely).
      return { retainUntil: null, legalHold: false };
    }
    const days = this.windowDays(input.vertical ?? null);
    const retainUntil = new Date(
      input.meetingEndedAt.getTime() + days * 24 * 60 * 60 * 1000,
    );
    return { retainUntil, legalHold: false };
  }

  /** The per-vertical default window in days, falling back to the base default. */
  private windowDays(vertical: string | null): number {
    if (vertical !== null) {
      const override = this.env.recordingRetentionDefaultByVertical[vertical];
      if (typeof override === 'number') return override;
    }
    return this.env.recordingRetentionDefaultDays;
  }
}
