import { Injectable } from '@nestjs/common';

/**
 * T094 — the attendance retention seam (FR-034; owned by 014). Attendance records,
 * certificates, and export artifacts are EVIDENCE/credentials, so the safe default does
 * NOT auto-delete them prematurely; any retention action is RECORDED. The
 * retention-value/legal-hold administration remains feature 014's (this feature does not
 * build that admin UI). When 014 lands it REPLACES the binding without changing the
 * interface (mirrors recording-retention-policy.port.ts).
 */

export interface AttendanceRetentionDecision {
  /** Delete-after time; null = never due (the safe default — evidence is retained). */
  readonly retainUntil: Date | null;
  /** When true, retention deletion is suppressed (legal hold). */
  readonly legalHold: boolean;
}

export interface AttendanceRetentionPort {
  policyFor(input: {
    organizationId: string;
    meetingId: string;
  }): Promise<AttendanceRetentionDecision>;
}

export const ATTENDANCE_RETENTION_PORT = Symbol('ATTENDANCE_RETENTION_PORT');

/**
 * Safe default: NEVER prematurely deletes attendance/certificates/artifacts (they are
 * evidence) — `retainUntil` is null (never due) and no legal hold. 014 replaces this with
 * the real org-configured value + legal-hold administration.
 */
@Injectable()
export class NoPrematureDeletionRetentionAdapter implements AttendanceRetentionPort {
  async policyFor(input: {
    organizationId: string;
    meetingId: string;
  }): Promise<AttendanceRetentionDecision> {
    void input;
    return { retainUntil: null, legalHold: false };
  }
}
