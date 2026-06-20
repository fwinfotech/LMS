import { Injectable } from '@nestjs/common';

/**
 * The required-step gate seam (feature 011 owns enforcement). Before recording
 * starts, the recording service consults this gate for the CONSENT required step:
 * a PENDING step throws (the start is refused, 409) + is audited by 011. The
 * default {@link NoRequiredStepGateAdapter} is a no-op (a meeting created WITHOUT a
 * template has no required steps, so the gate never blocks — the no-template path
 * is unaffected). When feature 011 lands it REPLACES this binding with the
 * templates-owned adapter (backed by RequiredStepsService.requireSatisfied) WITHOUT
 * changing the interface or recording.service.ts (the FILE_LINK_PORT precedent).
 */

/** A PII-free actor for the blocked-bypass audit record (resolved from the start principal). */
export type RequiredStepGateActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

export interface RequiredStepGatePort {
  /**
   * Require `stepType` SATISFIED for the meeting before `attemptedAction`. No such
   * required step ⇒ resolves (proceed). PENDING ⇒ throws 409 REQUIRED_STEP_NOT_SATISFIED
   * (the dependent action is refused) and records template.required_step_blocked.
   */
  requireSatisfied(input: {
    organizationId: string;
    meetingId: string;
    stepType:
      | 'CONSENT'
      | 'INTAKE'
      | 'IDENTITY_CHECK'
      | 'ATTENDANCE'
      | 'CERTIFICATE'
      | 'LOCATION'
      | 'EMERGENCY_CONTACT';
    attemptedAction: string;
    actor: RequiredStepGateActor;
    correlationId: string;
  }): Promise<void>;
}

export const REQUIRED_STEP_GATE_PORT = Symbol('REQUIRED_STEP_GATE_PORT');

/** Safe default: no required steps exist (no template) ⇒ never blocks. */
@Injectable()
export class NoRequiredStepGateAdapter implements RequiredStepGatePort {
  async requireSatisfied(): Promise<void> {
    // No-op: a meeting with no template has no MeetingRequiredStep rows to gate.
  }
}
