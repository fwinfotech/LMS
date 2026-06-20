import { Injectable } from '@nestjs/common';

/**
 * Feature 033 — the AI-PROCESSING consent gate seam (FR-001/FR-002/FR-003, the headline
 * behavior). Whether AI transcription may start depends on a DISTINCT AI-consent decision
 * (a separate ConsentPolicy.key resolved from the snapshot path `ai.consentNoticeKey` —
 * NOT recording's `recording.consentNoticeKey`, so accepting recording-consent does NOT
 * grant AI-consent, FR-002).
 *
 * DEFAULT-DENY DIRECTION (the OPPOSITE of recording 008): AI is OPT-IN. Unlike recording
 * (no-policy ⇒ ALLOWED), AI's no-policy / unaccepted / ambiguous path ⇒ BLOCKED (FR-003).
 * The {@link BlockedByDefaultAiConsentGateAdapter} enforces this stance pre-bind: until the
 * real ConsentEvaluator-backed adapter is bound by ConsentModule, EVERY start is BLOCKED.
 * The real adapter still returns BLOCKED whenever any applicable connected non-host
 * participant has not accepted the latest effective AI-consent version.
 */

export type AiConsentGateOutcome = 'ALLOWED' | 'BLOCKED';

export interface AiConsentGateDecision {
  readonly outcome: AiConsentGateOutcome;
  /** The niche-aware AI-consent-notice i18n key to surface (null when none applies). */
  readonly consentNoticeKey: string | null;
}

export interface AiConsentGatePort {
  /**
   * Evaluate AI-consent for a transcription start over a meeting's media session. Returns
   * ALLOWED only when EVERY applicable connected non-host participant has accepted the
   * latest effective AI-consent version; BLOCKED otherwise (the AI-opt-in default-deny).
   */
  evaluateForStart(input: {
    meetingId: string;
    /** The resolved host identity key ('acct:<id>') requesting the start. */
    hostIdentity: string;
  }): Promise<AiConsentGateDecision>;

  /**
   * Re-check AI-consent for a still-applicable transcript (the summary-generation gate,
   * FR-007): a withdraw-after-transcript flips this to BLOCKED so summarization refuses.
   * Same default-deny direction.
   */
  evaluateForSummary(input: {
    meetingId: string;
  }): Promise<AiConsentGateDecision>;
}

export const AI_CONSENT_GATE_PORT = Symbol('AI_CONSENT_GATE_PORT');

/**
 * The default-deny pre-bind stance: AI is OPT-IN, so with no real gate bound EVERY start /
 * summary is BLOCKED (the OPPOSITE of recording's safe-ALLOWED default). ConsentModule
 * `useExisting`-repoints AI_CONSENT_GATE_PORT to the real evaluator-backed adapter; this
 * class remains the documented default that can never accidentally permit AI processing.
 */
@Injectable()
export class BlockedByDefaultAiConsentGateAdapter implements AiConsentGatePort {
  async evaluateForStart(_input: {
    meetingId: string;
    hostIdentity: string;
  }): Promise<AiConsentGateDecision> {
    void _input;
    return { outcome: 'BLOCKED', consentNoticeKey: null };
  }

  async evaluateForSummary(_input: {
    meetingId: string;
  }): Promise<AiConsentGateDecision> {
    void _input;
    return { outcome: 'BLOCKED', consentNoticeKey: null };
  }
}
