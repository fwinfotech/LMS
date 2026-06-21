import { Inject, Injectable } from '@nestjs/common';
import type { OrgRole, PrismaClient } from '@repo/conferencing-db';
import { correlationId as newCorrelationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import type { ConsentActor } from '../audit/consent-events.js';
import { ConsentEvents } from '../audit/consent-events.js';
import { PRISMA } from '../database/database.module.js';
import type {
  JoinConsentGateDecision,
  JoinConsentGatePort,
} from '../media/join-consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { parseSubjectKey, subjectRoleFor } from './consent-subject.js';
import { MinorConsentGate } from './minor-consent.gate.js';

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
    // Feature 023 — to emit consent.minor_consent_blocked when the block is specifically a
    // declared minor with no verified guardian (the 009 hash-chained recorder).
    private readonly minorGate: MinorConsentGate,
    private readonly audit: AuditRecorder,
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

    if (evaluation.allSatisfied) {
      return { outcome: 'ALLOWED', requiredPolicyVersionIds: [] };
    }

    // Feature 023 (FR-007) — if the block is SPECIFICALLY a declared minor with no verified
    // guardian for one or more of the unaccepted versions, record consent.minor_consent_blocked
    // (PII-free) through the hash-chained recorder, in addition to the join_denied the media
    // layer records. A non-minor BLOCK (a missing adult acceptance) emits nothing extra here.
    await this.recordMinorBlockIfApplicable(
      meeting.organizationId,
      input.meetingId,
      input.resolvedIdentityKey,
      evaluation.unacceptedVersionIds,
    );

    return {
      outcome: 'BLOCKED',
      requiredPolicyVersionIds: [...evaluation.unacceptedVersionIds],
    };
  }

  /** Emit consent.minor_consent_blocked iff the subject is a declared minor blocked (no verified
   * guardian) on at least one of the unaccepted versions (FR-007). PII-free; never throws. */
  private async recordMinorBlockIfApplicable(
    organizationId: string,
    meetingId: string,
    subjectKey: string,
    unacceptedVersionIds: readonly string[],
  ): Promise<void> {
    if (!(await this.minorGate.isDeclaredMinor(organizationId, subjectKey))) {
      return; // not a declared minor ⇒ the block is an ordinary adult requirement, nothing extra.
    }
    const blocked: string[] = [];
    for (const versionId of unacceptedVersionIds) {
      if (await this.minorGate.isBlockedForMinor(organizationId, subjectKey, versionId)) {
        blocked.push(versionId);
      }
    }
    if (blocked.length === 0) return;

    await this.audit.record(
      ConsentEvents.minorConsentBlocked({
        organizationId,
        actor: this.actorFor(subjectKey),
        meetingId,
        subjectKey,
        blockedPolicyVersionIds: blocked,
        correlationId: newCorrelationId(),
      }),
    );
  }

  /** A PII-free ConsentActor from the subjectKey (the data principal who was blocked). */
  private actorFor(subjectKey: string): ConsentActor {
    const parsed = parseSubjectKey(subjectKey);
    if (parsed === null) return { actorType: 'SYSTEM' };
    return parsed.type === 'ACCOUNT'
      ? { actorType: 'ACCOUNT', actorAccountId: parsed.id }
      : { actorType: 'GUEST', actorGuestId: parsed.id };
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
