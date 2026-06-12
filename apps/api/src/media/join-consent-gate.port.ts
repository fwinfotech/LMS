import { Injectable } from '@nestjs/common';

/**
 * The ADDITIVE join-consent seam (owned-by-004 seam, authored here by feature 012,
 * contracts/port-adapters.md §4). 004 had NO consent seam (built before 012). This is the
 * smallest additive change that makes the join gate server-authoritative (research R3),
 * mirroring how 008 added REQUIRED_STEP_GATE_PORT to recording.
 *
 * `mintToken` consults this AFTER its existing `requireAdmitted` default-deny: a BLOCKED
 * verdict raises 403 CONSENT_REQUIRED (records consent.join_denied) BEFORE any credential is
 * minted; the no-required-consent path (or the safe-default adapter) returns ALLOWED so a
 * meeting without a consent policy is NOT gated. The `mintToken` response shape + the media
 * model are UNCHANGED. 012 repoints the binding to its real JoinConsentGateAdapter.
 */

export interface JoinConsentGateDecision {
  readonly outcome: 'ALLOWED' | 'BLOCKED';
  /** The version ids still unaccepted (for the client prompt). Empty when ALLOWED. */
  readonly requiredPolicyVersionIds: string[];
}

export interface JoinConsentGatePort {
  evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    /** 'acct:<id>' | 'guest:<id>' — matches ConsentRecord.subjectKey. */
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinConsentGateDecision>;
}

export const JOIN_CONSENT_GATE_PORT = Symbol('JOIN_CONSENT_GATE_PORT');

/** Safe default: ALLOWED (the join is not consent-gated before 012 binds). */
@Injectable()
export class AllowAllJoinConsentGateAdapter implements JoinConsentGatePort {
  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinConsentGateDecision> {
    void input;
    return { outcome: 'ALLOWED', requiredPolicyVersionIds: [] };
  }
}
