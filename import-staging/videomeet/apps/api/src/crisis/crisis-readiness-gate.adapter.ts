import { Injectable } from '@nestjs/common';
import type {
  CrisisReadinessGateDecision,
  CrisisReadinessGatePort,
} from '../media/crisis-readiness-gate.port.js';
import { CrisisSafetyService } from './crisis-safety.service.js';

/**
 * Feature 031 — the REAL CrisisReadinessGatePort (repoints 004's AllowAllCrisisReadinessGateAdapter).
 * The participant CRISIS-SAFETY enforcement (FR-003). It reads the meeting's org from the service
 * (raw, org-claim-scoped — no MediaModule import, so acyclic) and computes:
 *  - the HOST token is NEVER gated (the clinician must join to triage) ⇒ ALLOWED;
 *  - the meeting carries NO unsatisfied LOCATION/EMERGENCY_CONTACT step ⇒ ALLOWED (a meeting
 *    without those steps — a non-therapy meeting — is NOT crisis-gated; the safe default + the real
 *    adapter agree, the backward-compat guarantee keeping the media suite green);
 *  - it does, for a PARTICIPANT, and either step is still unsatisfied ⇒ BLOCKED (default-deny).
 *
 * It reads the SAME MeetingRequiredStep state the host checklist reads (via the SAME service), so
 * the host-checklist view and the participant join-gate AGREE.
 */
@Injectable()
export class CrisisReadinessGateAdapter implements CrisisReadinessGatePort {
  constructor(private readonly safety: CrisisSafetyService) {}

  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<CrisisReadinessGateDecision> {
    // The HOST is never crisis-gated (FR-003) — the clinician must join to triage.
    if (input.isHostToken) {
      return { outcome: 'ALLOWED', unsatisfiedStepTypes: [] };
    }

    const organizationId = await this.safety.organizationIdForMeeting(input.meetingId);
    if (organizationId === null) {
      // No meeting context ⇒ no crisis requirement to evaluate here (the media path already
      // default-denies a non-ADMITTED identity); not gated on crisis grounds.
      return { outcome: 'ALLOWED', unsatisfiedStepTypes: [] };
    }

    // A meeting without the LOCATION/EMERGENCY_CONTACT steps (a non-therapy meeting) yields an
    // EMPTY unsatisfied set ⇒ ALLOWED (the backward-compat guarantee — existing meetings unaffected).
    const unsatisfied = await this.safety.unsatisfiedSafetySteps(
      organizationId,
      input.meetingId,
    );
    if (unsatisfied.length === 0) {
      return { outcome: 'ALLOWED', unsatisfiedStepTypes: [] };
    }
    return { outcome: 'BLOCKED', unsatisfiedStepTypes: unsatisfied };
  }
}
