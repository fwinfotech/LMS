import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import type { ConsentGateDecision, ConsentGatePort } from '../recording/consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { subjectRoleFor } from './consent-subject.js';

/**
 * T049 — the REAL recording ConsentGatePort (replaces 008's AllowAfterNoticeConsentGateAdapter
 * — interface UNCHANGED). Resolves the meeting's required recording-consent policy (the
 * template's consentNoticeKey → the org ConsentPolicy.key, via ConsentRequirementResolver)
 * and returns ALLOWED only when every applicable connected non-host participant has accepted
 * the latest effective version; else BLOCKED (recording-start raises 403 CONSENT_NOT_SATISFIED
 * + 008's own events). Ambiguity ⇒ BLOCKED. The no-policy path returns ALLOWED + echoes the
 * notice key (the safe default). 008's invariants hold (indicator + consent prompt surface).
 * Reads via the RAW global PrismaClient (no cycle — ConsentModule imports no consumer).
 */
@Injectable()
export class RecordingConsentGateAdapter implements ConsentGatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  async evaluateForStart(input: {
    meetingId: string;
    hostIdentity: string;
    consentNoticeKey?: string | null;
  }): Promise<ConsentGateDecision> {
    const noticeKey = input.consentNoticeKey ?? null;
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: input.meetingId },
    });
    if (meeting === null) {
      return { outcome: 'ALLOWED', consentNoticeKey: noticeKey };
    }
    const requirement = await this.requirements.forMeeting(meeting);
    if (requirement.requiredPolicyKeys.length === 0) {
      // No required consent policy ⇒ the safe default holds (consent not required).
      return { outcome: 'ALLOWED', consentNoticeKey: noticeKey };
    }

    // Every applicable CONNECTED non-host participant must have accepted the latest
    // effective version. A non-host participant who has not accepted ⇒ BLOCKED.
    const subjects = await this.applicableSubjects(input.meetingId, meeting.organizationId);
    for (const subject of subjects) {
      const role = subject.subjectKey.startsWith('acct:')
        ? await subjectRoleFor(this.prisma, meeting.organizationId, subject.subjectKey)
        : null;
      const evaluation = await this.evaluator.evaluate({
        organizationId: meeting.organizationId,
        subject: { subjectKey: subject.subjectKey, role },
        requiredPolicyKeys: requirement.requiredPolicyKeys,
      });
      if (!evaluation.allSatisfied) {
        return { outcome: 'BLOCKED', consentNoticeKey: noticeKey };
      }
    }
    return { outcome: 'ALLOWED', consentNoticeKey: noticeKey };
  }

  /**
   * The applicable subjects whose consent gates recording-start: the CONNECTED non-host
   * participants of the meeting's media session. A host token is excluded (the host is the
   * recorder, not a consent subject for recording-start — the participants consent to being
   * recorded). When no one is connected yet, there is no unaccepted subject ⇒ ALLOWED.
   */
  private async applicableSubjects(
    meetingId: string,
    organizationId: string,
  ): Promise<{ subjectKey: string }[]> {
    const session = await this.prisma.mediaSession.findFirst({
      where: { organizationId, meetingId },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    if (session === null) return [];
    const rows = await this.prisma.participantMediaState.findMany({
      where: {
        mediaSessionId: session.id,
        connectionState: { in: ['CONNECTING', 'CONNECTED', 'RECONNECTING'] },
        // Exclude the host: a member arrival that is the meeting host is the recorder.
        participantRole: { not: 'HOST' },
      },
      select: { resolvedIdentityKey: true },
    });
    return rows.map((r) => ({ subjectKey: r.resolvedIdentityKey }));
  }
}
