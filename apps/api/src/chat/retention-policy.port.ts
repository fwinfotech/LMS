import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T018 — the retention-policy seam (FR-016/FR-019, C2; owned by 014). The
 * organization's configurable **chat** retention window (per data class) and the
 * per-session **legal-hold** flag are owned by 014 (admin console). The default
 * {@link DefaultRetentionPolicyAdapter} returns the safe "retain until meeting-end
 * + CHAT_RETENTION_DEFAULT_DAYS" window and NO legal hold. `retainUntil` is null
 * until the meeting ends (a live meeting's chat is never due). This feature owns
 * the ENFORCEMENT (the server-side, idempotent, due-time-bucketed tombstone sweep,
 * Article X); it does not build the admin UI that sets the value. When 014 lands it
 * REPLACES the binding without changing the interface.
 */

export interface RetentionDecision {
  /** Tombstone-after time = meeting endedAt + the org window; null until ended (FR-016). */
  readonly retainUntil: Date | null;
  /** When true, retention deletion is suppressed for the session (FR-019). */
  readonly legalHold: boolean;
}

export interface RetentionPolicyPort {
  retentionFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
  }): Promise<RetentionDecision>;
}

export const RETENTION_POLICY_PORT = Symbol('RETENTION_POLICY_PORT');

/**
 * Pure due-time computation (T058): the tombstone-after time is the policy's
 * `retainUntil` when set, else null (a live meeting / no policy is never due). No
 * side effects — the bucketing rule the sweeper enforces (Article X).
 */
export function computeRetentionDueAt(input: {
  meetingEndedAt: Date | null;
  retainUntil: Date | null;
}): Date | null {
  if (input.meetingEndedAt === null) return null; // meeting live → never due
  return input.retainUntil;
}

/**
 * Pure claim predicate (T058): a message is due iff it is ACTIVE AND its
 * retentionDueAt is set and in the past AND it is NOT under legal hold (FR-019).
 */
export function isRetentionDue(
  message: {
    state: 'ACTIVE' | 'TOMBSTONED';
    retentionDueAt: Date | null;
    legalHold: boolean;
  },
  now: Date,
): boolean {
  if (message.state !== 'ACTIVE') return false;
  if (message.legalHold) return false;
  if (message.retentionDueAt === null) return false;
  return message.retentionDueAt.getTime() <= now.getTime();
}

/** Safe default: meeting-end + CHAT_RETENTION_DEFAULT_DAYS; no legal hold (FR-016). */
@Injectable()
export class DefaultRetentionPolicyAdapter implements RetentionPolicyPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async retentionFor(input: {
    meetingId: string;
    meetingEndedAt: Date | null;
  }): Promise<RetentionDecision> {
    if (input.meetingEndedAt === null) {
      // Meeting still live — not due yet (Article X, never tombstone prematurely).
      return { retainUntil: null, legalHold: false };
    }
    const retainUntil = new Date(
      input.meetingEndedAt.getTime() +
        this.env.chatRetentionDefaultDays * 24 * 60 * 60 * 1000,
    );
    return { retainUntil, legalHold: false };
  }
}
