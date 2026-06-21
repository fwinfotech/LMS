import { Inject, Injectable } from '@nestjs/common';
import type { Meeting, PrismaClient } from '@repo/database';
import { PRISMA } from '../database/database.module.js';
import type {
  AiConsentGateDecision,
  AiConsentGatePort,
} from '../transcription/ai-consent-gate.port.js';
import { ConsentEvaluator } from './consent-evaluator.service.js';
import { ConsentRequirementResolver } from './consent-requirement.resolver.js';
import { subjectRoleFor } from './consent-subject.js';

/**
 * Feature 033 — the REAL AI-consent gate (replaces the default
 * BlockedByDefaultAiConsentGateAdapter — interface UNCHANGED). Resolves the meeting's required
 * AI-consent policy from the DISTINCT snapshot path `ai.consentNoticeKey`
 * (ConsentRequirementResolver.forMeetingAi → the org ConsentPolicy.key, FR-002) and returns
 * ALLOWED only when EVERY applicable connected non-host participant has accepted the latest
 * effective AI-consent version.
 *
 * DEFAULT-DENY DIRECTION (the OPPOSITE of recording 008 — the headline behavior): AI is OPT-IN.
 *   - NO required AI-policy ⇒ BLOCKED (recording would ALLOW here; AI does NOT — FR-003).
 *   - Any applicable participant who has not accepted ⇒ BLOCKED (FR-001).
 *   - Ambiguity / a missing meeting ⇒ BLOCKED (default-deny, Article I).
 * ALLOWED only when a required AI-policy EXISTS and every applicable subject has accepted it.
 *
 * Reuses 012's ConsentEvaluator UNCHANGED over the RAW global PrismaClient (the
 * 004/006/008/010/011 split — ConsentModule imports no consumer, so no cycle).
 */
@Injectable()
export class AiConsentGateAdapter implements AiConsentGatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly evaluator: ConsentEvaluator,
    private readonly requirements: ConsentRequirementResolver,
  ) {}

  async evaluateForStart(input: {
    meetingId: string;
    hostIdentity: string;
  }): Promise<AiConsentGateDecision> {
    return this.evaluateOverConnected(input.meetingId);
  }

  async evaluateForSummary(input: {
    meetingId: string;
  }): Promise<AiConsentGateDecision> {
    // The summary-generation re-check (FR-007): identical opt-in evaluation, so a
    // withdraw-after-transcript flips ALLOWED → BLOCKED and summarization refuses.
    return this.evaluateOverConnected(input.meetingId);
  }

  /**
   * The shared AI-opt-in evaluation: BLOCKED unless a required AI-policy exists AND every
   * applicable connected non-host participant has accepted its latest effective version.
   */
  private async evaluateOverConnected(
    meetingId: string,
  ): Promise<AiConsentGateDecision> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
    });
    if (meeting === null) {
      // Ambiguity ⇒ default-deny (AI is opt-in).
      return { outcome: 'BLOCKED', consentNoticeKey: null };
    }
    const requirement = await this.requirements.forMeetingAi(meeting);
    const noticeKey = this.aiNoticeKeyOf(meeting);
    if (requirement.requiredPolicyKeys.length === 0) {
      // No required AI-consent policy ⇒ BLOCKED (the AI-opt-in default — the OPPOSITE of
      // recording's ALLOWED default). AI processing requires an explicit opt-in policy.
      return { outcome: 'BLOCKED', consentNoticeKey: noticeKey };
    }

    const subjects = await this.applicableSubjects(
      meetingId,
      meeting.organizationId,
    );
    if (subjects.length === 0) {
      // A required AI-policy exists but NO connected non-host participant has yet consented
      // (nobody to be the data principal). AI is opt-in ⇒ there is no granted consent ⇒ BLOCKED.
      return { outcome: 'BLOCKED', consentNoticeKey: noticeKey };
    }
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
   * The applicable subjects whose AI-consent gates a transcription start: the CONNECTED
   * non-host participants of the meeting's media session (the recording-gate precedent — the
   * host is the operator, the participants are the data principals being transcribed).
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
        participantRole: { not: 'HOST' },
      },
      select: { resolvedIdentityKey: true },
    });
    return rows.map((r) => ({ subjectKey: r.resolvedIdentityKey }));
  }

  /** The DISTINCT AI-consent-notice key from `appliedTemplateConfig.ai.consentNoticeKey`, or null. */
  private aiNoticeKeyOf(meeting: Meeting): string | null {
    const config = meeting.appliedTemplateConfig;
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }
    const ai = (config as Record<string, unknown>)['ai'];
    if (ai === null || typeof ai !== 'object' || Array.isArray(ai)) {
      return null;
    }
    const key = (ai as Record<string, unknown>)['consentNoticeKey'];
    return typeof key === 'string' && key.length > 0 ? key : null;
  }
}
