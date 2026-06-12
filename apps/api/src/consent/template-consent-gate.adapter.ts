import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  TemplateConsentGateDecision,
  TemplateConsentGatePort,
} from '../templates/consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';

/**
 * T051 — the REAL template CONSENT-step ConsentGatePort (replaces 011's
 * AllowAfterNoticeTemplateConsentGateAdapter — interface UNCHANGED). A template CONSENT
 * required step is ALLOWED only when the meeting's required CONSENT policy's latest effective
 * version has a GENUINE acceptance (at least one applicable subject accepted); BLOCKED
 * otherwise (011's satisfy refuses 403 REQUIRED_STEP_BYPASS_DENIED + records
 * template.required_step_blocked). `source` is a PII-free label ('CONSENT_ACCEPTED:v<N>' /
 * 'CONSENT_REQUIRED'). The no-CONSENT-step / no-policy path returns ALLOWED (the safe
 * default). Reads via the RAW global PrismaClient (no cycle — ConsentModule does not import
 * TemplatesModule for this port).
 */
@Injectable()
export class TemplateConsentGateAdapter implements TemplateConsentGatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<TemplateConsentGateDecision> {
    // Only the CONSENT step is consent-gated; any other step type is not our concern.
    if (input.stepType !== 'CONSENT') {
      return { outcome: 'ALLOWED', source: 'ALLOWED' };
    }
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
    });
    if (meeting === null) {
      return { outcome: 'ALLOWED', source: 'ALLOWED' };
    }
    const requirement = await this.requirements.forMeeting(meeting);
    if (requirement.requiredPolicyKeys.length === 0) {
      // No required consent policy ⇒ the safe default holds (the step is satisfiable).
      return { outcome: 'ALLOWED', source: 'NO_POLICY' };
    }

    // The step is satisfied only on a GENUINE acceptance of the latest effective version
    // of each required policy (at least one applicable subject accepted each).
    for (const policyKey of requirement.requiredPolicyKeys) {
      const policy = await this.prisma.consentPolicy.findFirst({
        where: {
          organizationId: meeting.organizationId,
          key: policyKey,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      if (policy === null) continue;
      const effective = await this.evaluator.currentlyEffectiveVersion(
        meeting.organizationId,
        policy.id,
        new Date(),
      );
      if (effective === null) continue; // no effective version ⇒ no requirement yet.
      const accepted = await this.hasOutstandingAccept(
        meeting.organizationId,
        effective.id,
      );
      if (!accepted) {
        return { outcome: 'BLOCKED', source: 'CONSENT_REQUIRED' };
      }
      return { outcome: 'ALLOWED', source: `CONSENT_ACCEPTED:v${effective.version}` };
    }
    return { outcome: 'ALLOWED', source: 'NO_POLICY' };
  }

  /**
   * True when at least one subject has a latest decision of ACCEPT for this version (a
   * genuine acceptance). A DECLINE/WITHDRAW that supersedes an ACCEPT for the same subject
   * no longer counts; another subject's standing ACCEPT does. Default-deny: no accept ⇒
   * BLOCKED.
   */
  private async hasOutstandingAccept(
    organizationId: string,
    policyVersionId: string,
  ): Promise<boolean> {
    const records = await this.prisma.consentRecord.findMany({
      where: { organizationId, policyVersionId },
      orderBy: { createdAt: 'desc' },
      select: { subjectKey: true, decision: true },
    });
    const seen = new Set<string>();
    for (const r of records) {
      if (seen.has(r.subjectKey)) continue; // only the LATEST per subject governs.
      seen.add(r.subjectKey);
      if (r.decision === 'ACCEPT') return true;
    }
    return false;
  }
}
