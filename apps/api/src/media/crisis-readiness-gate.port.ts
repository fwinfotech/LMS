import { Injectable } from '@nestjs/common';

/**
 * Feature 031 — the ADDITIVE crisis-readiness seam (the JOIN_IDENTITY_GATE_PORT precedent,
 * byte-for-byte). 004 had NO crisis seam (built before 031). This is the smallest additive
 * change that makes the media admission boundary crisis-safety-aware: a THERAPY-template meeting
 * (carrying LOCATION + EMERGENCY_CONTACT required steps) MUST NOT admit a PARTICIPANT until BOTH
 * the patient's physical location and an emergency contact are captured (FR-003).
 *
 * `mintToken` consults this AFTER its existing `requireConsent` (and `requireVerifiedIdentity`):
 * a BLOCKED verdict raises 403 CRISIS_SAFETY_REQUIRED (records crisis.readiness_blocked) BEFORE
 * any credential is minted; the no-crisis-step path (or the safe-default adapter) returns ALLOWED
 * so a meeting without those steps is NOT gated. The HOST token is NEVER gated (the clinician must
 * join to triage) — enforced in the real adapter via `isHostToken`. The `mintToken` response shape
 * + the media model are UNCHANGED. 031 repoints the binding to its real CrisisReadinessGateAdapter,
 * which reads the SAME MeetingRequiredStep state the host checklist reads (the two seams AGREE).
 */

export interface CrisisReadinessGateDecision {
  readonly outcome: 'ALLOWED' | 'BLOCKED';
  /** The unsatisfied safety step types (for the participant prompt). Empty when ALLOWED. */
  readonly unsatisfiedStepTypes: string[];
}

export interface CrisisReadinessGatePort {
  evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    /** 'acct:<id>' | 'guest:<id>' — matches PatientSafetyContext.subjectKey. */
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<CrisisReadinessGateDecision>;
}

export const CRISIS_READINESS_GATE_PORT = Symbol('CRISIS_READINESS_GATE_PORT');

/** Safe default: ALLOWED (the join is not crisis-gated before 031 binds). */
@Injectable()
export class AllowAllCrisisReadinessGateAdapter implements CrisisReadinessGatePort {
  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<CrisisReadinessGateDecision> {
    void input;
    return { outcome: 'ALLOWED', unsatisfiedStepTypes: [] };
  }
}
