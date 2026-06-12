import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  ConsentGateDecision,
  ConsentGateInput,
  ConsentGatePort,
} from '../files/consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { subjectRoleFor } from './consent-subject.js';

/**
 * T050 — the REAL files ConsentGatePort (replaces 010's PermissiveConsentGateAdapter —
 * interface UNCHANGED). A consent-gated document exchange is BLOCKED when the meeting's
 * required file-consent policy's latest effective version is unaccepted by the applicable
 * subject (the file's owner / the person exchanging it); else ALLOWED. The no-policy path
 * returns ALLOWED (the safe default). 010 records the verdict in File.consentGateOutcome
 * (unchanged). Ambiguity ⇒ BLOCKED. Reads via the RAW global PrismaClient (no cycle).
 */
@Injectable()
export class FileConsentGateAdapter implements ConsentGatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  async evaluateForFileExchange(
    input: ConsentGateInput,
  ): Promise<ConsentGateDecision> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
    });
    if (meeting === null) {
      return { outcome: 'ALLOWED' };
    }
    const requirement = await this.requirements.forMeeting(meeting);
    if (requirement.requiredPolicyKeys.length === 0) {
      return { outcome: 'ALLOWED' };
    }

    const subjectKey = await this.fileOwnerKey(input.fileId, meeting.organizationId);
    if (subjectKey === null) {
      // The owning subject can't be resolved ⇒ default-deny (ambiguity ⇒ BLOCKED).
      return { outcome: 'BLOCKED' };
    }
    const role = subjectKey.startsWith('acct:')
      ? await subjectRoleFor(this.prisma, meeting.organizationId, subjectKey)
      : null;
    const evaluation = await this.evaluator.evaluate({
      organizationId: meeting.organizationId,
      subject: { subjectKey, role },
      requiredPolicyKeys: requirement.requiredPolicyKeys,
    });
    return { outcome: evaluation.allSatisfied ? 'ALLOWED' : 'BLOCKED' };
  }

  /** The file owner's resolved identity key ('acct:<id>' | 'guest:<id>'), or null. */
  private async fileOwnerKey(
    fileId: string,
    organizationId: string,
  ): Promise<string | null> {
    const file = await this.prisma.file.findFirst({
      where: { id: fileId, organizationId },
      select: { ownerActorType: true, ownerAccountId: true, ownerGuestId: true },
    });
    if (file === null) return null;
    if (file.ownerActorType === 'GUEST' && file.ownerGuestId !== null) {
      return `guest:${file.ownerGuestId}`;
    }
    if (file.ownerActorType === 'ACCOUNT' && file.ownerAccountId !== null) {
      return `acct:${file.ownerAccountId}`;
    }
    return null;
  }
}
