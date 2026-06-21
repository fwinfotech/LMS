import { Inject, Injectable } from '@nestjs/common';
import type { Meeting, PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';

/** A meeting's resolved consent requirement (the keys the join/action gates evaluate). */
export interface MeetingConsentRequirement {
  readonly meeting: Meeting;
  /** The ACTIVE ConsentPolicy keys this meeting requires (may be empty ⇒ not gated). */
  readonly requiredPolicyKeys: readonly string[];
}

/**
 * Resolves the set of ConsentPolicy keys a meeting requires (data-model §8 step 1), used by
 * the join gate (004) and the three per-action adapters (008/010/011). A meeting requires a
 * consent policy when its template declares consent — either a `CONSENT` entry in the
 * meeting's `requiredSteps[]` (the template-declared list) / a `MeetingRequiredStep(CONSENT)`
 * row, OR a `recording.consentNoticeKey` in the snapshot that resolves to an ACTIVE
 * ConsentPolicy. The required key is the meeting's `appliedTemplateConfig.recording.
 * consentNoticeKey` (the org links a template to a policy by setting consentNoticeKey to the
 * policy's `key` — the join point, data-model §2 notes). No template / no matching policy ⇒
 * empty ⇒ the safe default (consent not required ⇒ not blocked). Reads via the RAW global
 * PrismaClient scoped by org (the 004/006/008/010/011 split — no cycle).
 */
@Injectable()
export class ConsentRequirementResolver {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Resolve by an already-loaded meeting (the adapters that already have it). */
  async forMeeting(meeting: Meeting): Promise<MeetingConsentRequirement> {
    const consentNoticeKey = this.noticeKeyOf(meeting);
    if (consentNoticeKey === null) {
      return { meeting, requiredPolicyKeys: [] };
    }
    // The meeting must actually require consent (a CONSENT step) AND name a policy whose
    // key matches an ACTIVE ConsentPolicy. If the snapshot key does not match any ACTIVE
    // policy, there is no enforceable requirement (the safe default holds).
    if (!(await this.requiresConsent(meeting))) {
      return { meeting, requiredPolicyKeys: [] };
    }
    const policy = await this.prisma.consentPolicy.findFirst({
      where: {
        organizationId: meeting.organizationId,
        key: consentNoticeKey,
        status: 'ACTIVE',
      },
      select: { key: true },
    });
    return {
      meeting,
      requiredPolicyKeys: policy !== null ? [policy.key] : [],
    };
  }

  /** Resolve by meeting id + org (the join gate / public-keyed paths). Null when absent. */
  async forMeetingId(
    organizationId: string,
    meetingId: string,
  ): Promise<MeetingConsentRequirement | null> {
    const meeting = await this.prisma.meeting.findFirst({
      where: { id: meetingId, organizationId },
    });
    if (meeting === null) return null;
    return this.forMeeting(meeting);
  }

  /**
   * Feature 033 — resolve the meeting's required AI-PROCESSING-consent policy from the DISTINCT
   * snapshot path `appliedTemplateConfig.ai.consentNoticeKey` (NOT recording's path, so an
   * accepted recording-consent does NOT satisfy AI-consent, FR-002). Returns the matching ACTIVE
   * ConsentPolicy key, or empty. The AI gate's DEFAULT-DENY direction (no-policy ⇒ BLOCKED, the
   * opt-in stance) lives in the gate adapter, NOT here — this resolver only reports the required
   * key. No `requiresConsent(meeting)` CONSENT-step coupling: an AI-consent policy is its OWN
   * opt-in declaration (a meeting need not also list a CONSENT required step to gate AI).
   */
  async forMeetingAi(meeting: Meeting): Promise<MeetingConsentRequirement> {
    const consentNoticeKey = this.aiNoticeKeyOf(meeting);
    if (consentNoticeKey === null) {
      return { meeting, requiredPolicyKeys: [] };
    }
    const policy = await this.prisma.consentPolicy.findFirst({
      where: {
        organizationId: meeting.organizationId,
        key: consentNoticeKey,
        status: 'ACTIVE',
      },
      select: { key: true },
    });
    return {
      meeting,
      requiredPolicyKeys: policy !== null ? [policy.key] : [],
    };
  }

  /** The template-snapshot consent-notice key (the policy join key), or null. */
  private noticeKeyOf(meeting: Meeting): string | null {
    return this.noticeKeyUnder(meeting, 'recording');
  }

  /**
   * Feature 033 — the DISTINCT AI-processing consent-notice key from
   * `appliedTemplateConfig.ai.consentNoticeKey`. A SEPARATE namespace from `recording` so an
   * accepted recording-consent can never satisfy AI-consent (FR-002).
   */
  private aiNoticeKeyOf(meeting: Meeting): string | null {
    return this.noticeKeyUnder(meeting, 'ai');
  }

  /** Read `appliedTemplateConfig.<section>.consentNoticeKey`, or null. */
  private noticeKeyUnder(meeting: Meeting, section: string): string | null {
    const config = meeting.appliedTemplateConfig;
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      return null;
    }
    const node = (config as Record<string, unknown>)[section];
    if (node === null || typeof node !== 'object' || Array.isArray(node)) {
      return null;
    }
    const key = (node as Record<string, unknown>)['consentNoticeKey'];
    return typeof key === 'string' && key.length > 0 ? key : null;
  }

  /** True when the meeting declares a CONSENT required step (template list or a state row). */
  private async requiresConsent(meeting: Meeting): Promise<boolean> {
    if (meeting.requiredSteps.includes('CONSENT')) return true;
    const step = await this.prisma.meetingRequiredStep.findFirst({
      where: {
        organizationId: meeting.organizationId,
        meetingId: meeting.id,
        stepType: 'CONSENT',
      },
      select: { id: true },
    });
    return step !== null;
  }
}
