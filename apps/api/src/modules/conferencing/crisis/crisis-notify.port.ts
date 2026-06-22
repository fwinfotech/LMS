import { Injectable } from '@nestjs/common';

/**
 * Feature 031 — the CRISIS-NOTIFY seam (FR-008, flagged follow-up). On an escalation the service
 * invokes this port to page/SMS a duty officer. The actual live paging/SMS is the DEFERRED
 * media/external slice (binds to the 025 multichannel notification plane later); the mock adapter
 * here records ONLY the attempt (a PII-free fact — NEVER the responder note / location / phone).
 * A live adapter rebinds this with NO interface change (the FILE_LINK_PORT / IDENTITY_PROOFING
 * precedent).
 */

export interface CrisisNotifyInput {
  readonly organizationId: string;
  readonly meetingId: string;
  readonly crisisEventId: string;
  readonly subjectKey: string | null;
  readonly escalationKind: string;
  readonly severity: string;
  readonly correlationId: string;
}

export interface CrisisNotifyResult {
  /** True when a delivery attempt was recorded (the mock always records; a live adapter sends). */
  readonly attempted: boolean;
}

export interface CrisisNotifyPort {
  notifyDutyOfficer(input: CrisisNotifyInput): Promise<CrisisNotifyResult>;
}

export const CRISIS_NOTIFY_PORT = Symbol('CRISIS_NOTIFY_PORT');

/**
 * The deterministic mock (NO live paging). Records the attempt; never touches a live SMS/page
 * provider and carries NO PII. The deferred live adapter (025 binding) replaces this with no
 * interface change.
 */
@Injectable()
export class NoopCrisisNotifyAdapter implements CrisisNotifyPort {
  async notifyDutyOfficer(input: CrisisNotifyInput): Promise<CrisisNotifyResult> {
    void input;
    return { attempted: true };
  }
}
