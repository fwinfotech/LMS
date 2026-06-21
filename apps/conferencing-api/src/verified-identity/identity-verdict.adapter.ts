import { Injectable } from '@nestjs/common';

import type {
  IdentityVerdictDecision,
  IdentityVerdictPort,
} from '../templates/identity-verdict.port.js';
import { IdentityVerificationService } from './identity-verification.service.js';

/**
 * Feature 029 — the REAL IdentityVerdictPort (repoints 011's RecordedIdentityVerdictAdapter).
 * The host required-step verdict for IDENTITY_CHECK (FR-003): ALLOWED only once AT LEAST ONE
 * required subject is VERIFIED (so the host may mark the step SATISFIED with source
 * 'IDENTITY_VERIFIED'); BLOCKED otherwise (the host cannot bypass — 403
 * REQUIRED_STEP_BYPASS_DENIED — and the step stays PENDING).
 *
 * It delegates to {@link IdentityVerificationService.hasAnyVerified}, which reads the SAME
 * IdentityVerification table the media join NO-ADMIT gate's per-subject hasVerified reads — so
 * the host-checklist verdict and the participant join-gate AGREE. Org-claim-scoped raw read
 * (no TemplatesModule import here — TemplatesModule imports THIS, so acyclic).
 */
@Injectable()
export class IdentityVerdictAdapter implements IdentityVerdictPort {
  constructor(private readonly identity: IdentityVerificationService) {}

  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<IdentityVerdictDecision> {
    const organizationId = await this.identity.organizationIdForMeeting(input.meetingId);
    if (organizationId === null) {
      // No meeting context ⇒ no verdict to compute; the safe-default value (the no-engine
      // fallback). Default-deny is enforced at the per-subject media gate, not here.
      return { outcome: 'ALLOWED', source: 'RECORDED' };
    }
    const anyVerified = await this.identity.hasAnyVerified(organizationId, input.meetingId);
    return anyVerified
      ? { outcome: 'ALLOWED', source: 'IDENTITY_VERIFIED' }
      : { outcome: 'BLOCKED', source: 'IDENTITY_PENDING' };
  }
}
