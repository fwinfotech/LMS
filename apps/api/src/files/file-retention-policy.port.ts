import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T017 — the file-retention-policy seam (FR-020/FR-022, owned by 014; mirrors
 * recording-retention-policy.port.ts). The org's configurable file-retention value
 * + the per-file legal-hold flag are owned by 014 (admin console). The default
 * {@link DefaultFileRetentionPolicyAdapter} returns the safe expiry default
 * (createdAt + FILE_RETENTION_DEFAULT_DAYS) and NO legal hold. This feature owns the
 * ENFORCEMENT (the server-side, idempotent, due-time-bucketed delete sweep honoring
 * the hold); it does not build the admin UI that sets the value. When 014 lands it
 * REPLACES the binding without an interface change.
 */

export interface FileRetentionDecision {
  /** Delete-after time = the policy's retainUntil; null = no policy window. */
  readonly retainUntil: Date | null;
  /** When true, retention/expiry deletion is suppressed for the file (FR-022). */
  readonly legalHold: boolean;
}

export interface FileRetentionPolicyPort {
  policyFor(fileId: string): Promise<FileRetentionDecision>;
}

export const FILE_RETENTION_POLICY_PORT = Symbol('FILE_RETENTION_POLICY_PORT');

/**
 * Pure due-time computation (mirrors recording's computeRecordingRetentionDueAt):
 * the delete-after time is the EARLIEST of the file's own expiresAt and the policy
 * retainUntil (the safe default when both null). No side effects — the bucketing
 * rule the sweeper enforces (Article X).
 */
export function computeFileRetentionDueAt(input: {
  expiresAt: Date | null;
  retainUntil: Date | null;
}): Date | null {
  const candidates = [input.expiresAt, input.retainUntil].filter(
    (d): d is Date => d !== null,
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((earliest, d) =>
    d.getTime() < earliest.getTime() ? d : earliest,
  );
}

/**
 * Pure claim predicate (mirrors recording's isRecordingRetentionDue): a file is due
 * iff it is ACTIVE AND its retentionDueAt is set and in the past AND it is NOT under
 * legal hold (FR-020/FR-022).
 */
export function isFileRetentionDue(
  file: {
    lifecycleState: string;
    retentionDueAt: Date | null;
    legalHold: boolean;
  },
  now: Date,
): boolean {
  if (file.lifecycleState !== 'ACTIVE') return false;
  if (file.legalHold) return false;
  if (file.retentionDueAt === null) return false;
  return file.retentionDueAt.getTime() <= now.getTime();
}

/**
 * Safe default: the createdAt + FILE_RETENTION_DEFAULT_DAYS window, no legal hold
 * (FR-020). 014 REPLACES the binding without an interface change. The createdAt is
 * resolved by the caller (the finalize path passes the file's createdAt as the
 * window base via the env days here).
 */
@Injectable()
export class DefaultFileRetentionPolicyAdapter implements FileRetentionPolicyPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async policyFor(fileId: string): Promise<FileRetentionDecision> {
    void fileId;
    // The window base (createdAt) is applied by the caller via File.expiresAt; the
    // safe default policy supplies no separate retainUntil and no hold. The file's
    // own expiresAt (createdAt + the env window) drives computeFileRetentionDueAt.
    return { retainUntil: null, legalHold: false };
  }

  /** The safe-default expiry window in days (createdAt + N). */
  get defaultDays(): number {
    return this.env.fileRetentionDefaultDays;
  }
}
