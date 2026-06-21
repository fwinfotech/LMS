import { Injectable } from '@nestjs/common';

/**
 * Feature 029 — the ADDITIVE join-identity seam (the JOIN_CONSENT_GATE_PORT precedent,
 * byte-for-byte). 004 had NO identity seam (built before 029). This is the smallest additive
 * change that makes the media admission boundary identity-aware: a meeting carrying an
 * IDENTITY_CHECK required step MUST NOT admit a subject without a standing VERIFIED
 * IdentityVerification (NO-ADMIT-WITHOUT-VERIFIED-IDENTITY, FR-001).
 *
 * `mintToken` consults this AFTER its existing `requireConsent`: a BLOCKED verdict raises 403
 * IDENTITY_REQUIRED (records identity_verification.join_denied) BEFORE any credential is minted;
 * the no-required-identity path (or the safe-default adapter) returns ALLOWED so a meeting
 * without an IDENTITY_CHECK step is NOT gated. The `mintToken` response shape + the media model
 * are UNCHANGED. 029 repoints the binding to its real JoinIdentityGateAdapter, which reads the
 * SAME hasVerified check as the host required-step verdict (the two seams AGREE).
 */

export interface JoinIdentityGateDecision {
  readonly outcome: 'ALLOWED' | 'BLOCKED';
}

export interface JoinIdentityGatePort {
  evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    /** 'acct:<id>' | 'guest:<id>' — matches IdentityVerification.subjectKey. */
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinIdentityGateDecision>;
}

export const JOIN_IDENTITY_GATE_PORT = Symbol('JOIN_IDENTITY_GATE_PORT');

/** Safe default: ALLOWED (the join is not identity-gated before 029 binds). */
@Injectable()
export class AllowAllJoinIdentityGateAdapter implements JoinIdentityGatePort {
  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinIdentityGateDecision> {
    void input;
    return { outcome: 'ALLOWED' };
  }
}
