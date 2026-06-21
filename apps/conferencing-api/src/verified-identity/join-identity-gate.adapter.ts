import { Injectable } from '@nestjs/common';

import type {
  JoinIdentityGateDecision,
  JoinIdentityGatePort,
} from '../media/join-identity-gate.port.js';
import { IdentityVerificationService } from './identity-verification.service.js';

/**
 * Feature 029 — the REAL JoinIdentityGatePort (repoints 004's AllowAllJoinIdentityGateAdapter).
 * The participant NO-ADMIT enforcement (FR-001/FR-007). It reads the meeting's org from the
 * service (raw, org-claim-scoped — no MediaModule import, so acyclic) and computes:
 *  - the meeting carries NO IDENTITY_CHECK required step ⇒ ALLOWED (a meeting without the step is
 *    NOT identity-gated; the safe default + the real adapter agree, FR-008);
 *  - it does, and the subject has a standing VERIFIED IdentityVerification ⇒ ALLOWED;
 *  - it does, and the subject is PENDING / REJECTED / has no record ⇒ BLOCKED (default-deny).
 *
 * It delegates to the SAME {@link IdentityVerificationService.hasVerified} check the host
 * required-step verdict reads — so the two enforcement seams AGREE.
 */
@Injectable()
export class JoinIdentityGateAdapter implements JoinIdentityGatePort {
  constructor(private readonly identity: IdentityVerificationService) {}

  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinIdentityGateDecision> {
    const organizationId = await this.identity.organizationIdForMeeting(input.meetingId);
    if (organizationId === null) {
      // No meeting context ⇒ no identity requirement to evaluate here (the media path already
      // default-denies a non-ADMITTED identity); not gated on identity grounds.
      return { outcome: 'ALLOWED' };
    }

    // A meeting without an IDENTITY_CHECK step is NOT identity-gated (FR-008) — existing
    // behavior unchanged.
    if (!(await this.identity.meetingRequiresIdentity(organizationId, input.meetingId))) {
      return { outcome: 'ALLOWED' };
    }

    // Default-deny: only a standing VERIFIED record for THIS subject admits.
    const verified = await this.identity.hasVerified(
      organizationId,
      input.meetingId,
      input.resolvedIdentityKey,
    );
    return { outcome: verified ? 'ALLOWED' : 'BLOCKED' };
  }
}
