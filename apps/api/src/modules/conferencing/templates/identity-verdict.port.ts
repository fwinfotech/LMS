import { Injectable } from '@nestjs/common';

/**
 * Feature 029 — the IDENTITY_CHECK verdict seam the required-step gate COMPOSES (the
 * ATTENDANCE_VERDICT_PORT precedent, byte-for-byte). When a required step is
 * IDENTITY_CHECK, the gate consults this port: ALLOWED ⇒ the step may be SATISFIED (at
 * least one required subject is VERIFIED); BLOCKED ⇒ the step stays PENDING and the gated
 * action is refused (403 REQUIRED_STEP_BYPASS_DENIED — no silent skip). The default
 * {@link RecordedIdentityVerdictAdapter} returns ALLOWED with source 'RECORDED' — the EXACT
 * value `evaluateVerdict` returned inline for IDENTITY_CHECK before 029 binds, so behavior is
 * unchanged until VerifiedIdentityModule rebinds it.
 *
 * Feature 029 REPLACES this binding WITHOUT an interface change; its real
 * IdentityVerdictAdapter then reports ALLOWED only once the meeting has a standing VERIFIED
 * IdentityVerification (the SAME hasVerified check the media join NO-ADMIT gate reads, so the
 * host-checklist verdict and the participant join-gate AGREE), with a PII-free real-engine
 * source ('IDENTITY_VERIFIED'), without reshaping feature 011.
 */

export type IdentityVerdictOutcome = 'ALLOWED' | 'BLOCKED';

export interface IdentityVerdictDecision {
  readonly outcome: IdentityVerdictOutcome;
  /** A PII-free source label recorded as the step's satisfactionSource. */
  readonly source: string;
}

export interface IdentityVerdictPort {
  evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<IdentityVerdictDecision>;
}

export const IDENTITY_VERDICT_PORT = Symbol('IDENTITY_VERDICT_PORT');

/**
 * Safe default: ALLOWED with source 'RECORDED' (the exact inline value 011 used for
 * IDENTITY_CHECK before 029 binds — so 011's existing behavior is unchanged; a meeting
 * without a real verification engine bound is NOT identity-gated). Feature 029 replaces this.
 */
@Injectable()
export class RecordedIdentityVerdictAdapter implements IdentityVerdictPort {
  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<IdentityVerdictDecision> {
    void input;
    return { outcome: 'ALLOWED', source: 'RECORDED' };
  }
}
