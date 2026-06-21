import { Injectable } from '@nestjs/common';

/**
 * T012 — the attendance/certificate-verdict seam the required-step gate COMPOSES (the
 * 013 seam; plan "Deferred dependencies" / R7). When a required step is ATTENDANCE or
 * CERTIFICATE, the gate consults this port: ALLOWED ⇒ the step may be SATISFIED (the
 * real attendance has been finalized / certificates issued); BLOCKED ⇒ the step stays
 * PENDING and the gated action is refused (no silent skip). The default
 * {@link RecordedAttendanceVerdictAdapter} returns ALLOWED with source 'RECORDED' —
 * the EXACT value `evaluateVerdict` returned inline today, so behavior is unchanged
 * until feature 013 binds (note: the consent gate's own default source is 'ALLOWED';
 * this port preserves the 'RECORDED' attendance/certificate default).
 *
 * Feature 013 REPLACES this binding WITHOUT an interface change; its real
 * AttendanceVerdictAdapter then reports ALLOWED only once the session's attendance is
 * finalized / certificates issued, with a PII-free real-engine source
 * ('ATTENDANCE_FINALIZED' / 'CERTIFICATES_ISSUED'), without reshaping feature 011.
 */

export type AttendanceVerdictOutcome = 'ALLOWED' | 'BLOCKED';

export interface AttendanceVerdictDecision {
  readonly outcome: AttendanceVerdictOutcome;
  /** A PII-free source label recorded as the step's satisfactionSource. */
  readonly source: string;
}

export interface AttendanceVerdictPort {
  evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<AttendanceVerdictDecision>;
}

export const ATTENDANCE_VERDICT_PORT = Symbol('ATTENDANCE_VERDICT_PORT');

/**
 * Safe default: ALLOWED with source 'RECORDED' (the exact inline value 011 used before
 * 013 binds — so 011's existing behavior is unchanged). Feature 013 replaces this.
 */
@Injectable()
export class RecordedAttendanceVerdictAdapter implements AttendanceVerdictPort {
  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<AttendanceVerdictDecision> {
    void input;
    return { outcome: 'ALLOWED', source: 'RECORDED' };
  }
}
