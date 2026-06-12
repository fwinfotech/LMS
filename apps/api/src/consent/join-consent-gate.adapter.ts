import { Inject, Injectable } from '@nestjs/common';
import type { OrgRole, PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  JoinConsentGateDecision,
  JoinConsentGatePort,
} from '../media/join-consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { subjectRoleFor } from './consent-subject.js';

/**
 * T024 — the REAL JoinConsentGatePort (repoints 004's AllowAllJoinConsentGateAdapter).
 * Computes from the single ConsentEvaluator over the meeting's required policy set: ALLOWED
 * when no required policy applies or the subject (`resolvedIdentityKey`) has accepted every
 * required latest-effective version; else BLOCKED with the unaccepted version ids (for the
 * client prompt). Reads via the RAW global PrismaClient scoped by the meeting's org (the
 * 004/006/008/010/011 split — ConsentModule does NOT import MediaModule, so acyclic).
 *
 * Default-deny: any ambiguity ⇒ BLOCKED (the evaluator returns REQUIRED on an
 * unknown/missing decision). The host-token path is ALLOWED unless a policy explicitly
 * scopes to the host role (the requirement resolver + audienceRole filtering decide that).
 */
@Injectable()
export class JoinConsentGateAdapter implements JoinConsentGatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  async evaluateForJoin(input: {
    meetingId: string;
    occurrenceId: string | null;
    resolvedIdentityKey: string;
    isHostToken: boolean;
  }): Promise<JoinConsentGateDecision> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
    });
    if (meeting === null) {
      // No meeting context ⇒ no consent requirement to evaluate here (the media path
      // already default-denies a non-ADMITTED identity); not gated on consent grounds.
      return { outcome: 'ALLOWED', requiredPolicyVersionIds: [] };
    }
    const requirement = await this.requirements.forMeeting(meeting);
    if (requirement.requiredPolicyKeys.length === 0) {
      return { outcome: 'ALLOWED', requiredPolicyVersionIds: [] };
    }

    const role = await this.roleFor(
      meeting.organizationId,
      input.resolvedIdentityKey,
      input.isHostToken,
    );
    const evaluation = await this.evaluator.evaluate({
      organizationId: meeting.organizationId,
      subject: { subjectKey: input.resolvedIdentityKey, role },
      requiredPolicyKeys: requirement.requiredPolicyKeys,
    });

    return {
      outcome: evaluation.allSatisfied ? 'ALLOWED' : 'BLOCKED',
      requiredPolicyVersionIds: [...evaluation.unacceptedVersionIds],
    };
  }

  /** The subject's role for audienceRole filtering: HOST for a host token; the account's
   * membership role for a member; null for a guest. */
  private async roleFor(
    organizationId: string,
    resolvedIdentityKey: string,
    isHostToken: boolean,
  ): Promise<OrgRole | null> {
    if (isHostToken) return 'HOST';
    return subjectRoleFor(this.prisma, organizationId, resolvedIdentityKey);
  }
}
