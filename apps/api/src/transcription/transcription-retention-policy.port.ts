import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Feature 033 — the transcription-retention-policy seam (FR-006, C4; the 008
 * RecordingRetentionPolicyPort precedent). The org's configurable transcript/summary retention
 * window is owned by the admin console (014); this feature owns the ENFORCEMENT (the
 * server-side, idempotent, due-time-bucketed delete sweep). The default
 * {@link DefaultTranscriptionRetentionPolicyAdapter} returns "transcription-end + the
 * per-vertical default window" and NO legal hold. `retainUntil` is null until the session is
 * FINALIZED (a live transcription is never due, Article X).
 */

export interface TranscriptionRetentionDecision {
  /** Delete-after time = finalizedAt + the per-vertical window; null until finalized. */
  readonly retainUntil: Date | null;
  /** When true, retention deletion is suppressed (FR-006). */
  readonly legalHold: boolean;
}

export interface TranscriptionRetentionPolicyPort {
  policyFor(input: {
    meetingId: string;
    finalizedAt: Date | null;
    /** The vertical/template key (for the per-vertical default), when known. */
    vertical?: string | null;
  }): Promise<TranscriptionRetentionDecision>;
}

export const TRANSCRIPTION_RETENTION_POLICY_PORT = Symbol(
  'TRANSCRIPTION_RETENTION_POLICY_PORT',
);

/**
 * Pure due-time computation (mirrors 008's computeRecordingRetentionDueAt): the delete-after
 * time is the policy's `retainUntil` when set, else null (a live / not-finalized transcription
 * is never due). No side effects.
 */
export function computeTranscriptionRetentionDueAt(input: {
  finalizedAt: Date | null;
  retainUntil: Date | null;
}): Date | null {
  if (input.finalizedAt === null) return null;
  return input.retainUntil;
}

/**
 * Pure claim predicate (mirrors 008's isRecordingRetentionDue): a transcription is due iff it
 * is FINALIZED AND its retentionDueAt is set and in the past AND it is NOT under legal hold.
 */
export function isTranscriptionRetentionDue(
  session: {
    status: string;
    retentionDueAt: Date | null;
    legalHold: boolean;
  },
  now: Date,
): boolean {
  if (session.status !== 'FINALIZED') return false;
  if (session.legalHold) return false;
  if (session.retentionDueAt === null) return false;
  return session.retentionDueAt.getTime() <= now.getTime();
}

/**
 * Safe default: finalize + the per-vertical default window (env-driven; shorter for therapy,
 * longer for education), no legal hold. The per-vertical map overrides the base
 * TRANSCRIPTION_RETENTION_DEFAULT_DAYS when a matching key exists.
 */
@Injectable()
export class DefaultTranscriptionRetentionPolicyAdapter
  implements TranscriptionRetentionPolicyPort
{
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async policyFor(input: {
    meetingId: string;
    finalizedAt: Date | null;
    vertical?: string | null;
  }): Promise<TranscriptionRetentionDecision> {
    if (input.finalizedAt === null) {
      return { retainUntil: null, legalHold: false };
    }
    const days = this.windowDays(input.vertical ?? null);
    const retainUntil = new Date(
      input.finalizedAt.getTime() + days * 24 * 60 * 60 * 1000,
    );
    return { retainUntil, legalHold: false };
  }

  private windowDays(vertical: string | null): number {
    if (vertical !== null) {
      const override = this.env.transcriptionRetentionDefaultByVertical[vertical];
      if (typeof override === 'number') return override;
    }
    return this.env.transcriptionRetentionDefaultDays;
  }
}
