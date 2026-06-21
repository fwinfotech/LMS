import { Injectable } from '@nestjs/common';

/**
 * T021 — the consent-gate seam (FR-006/FR-007/FR-008, C1; owned by 012). Whether
 * recording may start depends on the consent gate (012). The default
 * {@link AllowAfterNoticeConsentGateAdapter} returns the safe NOTICE-SHOWN/ALLOWED
 * verdict (so recording is exercisable now and the indicator + consent-prompt flow
 * exist) together with the niche-aware consent-notice key. This feature SURFACES
 * the consent notice and CONSULTS + RECORDS the gate outcome at every start, and
 * HONORS the gate's verdict (proceed/block/hold) when 012 supplies one — it never
 * decides decline policy itself. When 012 lands it REPLACES the binding to enforce
 * real per-participant consent WITHOUT reshaping this feature.
 */

export type ConsentGateOutcome = 'ALLOWED' | 'BLOCKED' | 'HOLD';

export interface ConsentGateDecision {
  readonly outcome: ConsentGateOutcome;
  /** The niche-aware consent-notice i18n key to surface (null when none applies). */
  readonly consentNoticeKey: string | null;
}

export interface ConsentGatePort {
  evaluateForStart(input: {
    meetingId: string;
    /** The resolved host identity key ('acct:<id>') requesting the start. */
    hostIdentity: string;
    /** The niche-aware consent-notice key from the template seam, if any. */
    consentNoticeKey?: string | null;
  }): Promise<ConsentGateDecision>;
}

export const CONSENT_GATE_PORT = Symbol('CONSENT_GATE_PORT');

/** Safe default: notice-shown / allowed — recording proceeds after the notice. */
@Injectable()
export class AllowAfterNoticeConsentGateAdapter implements ConsentGatePort {
  async evaluateForStart(input: {
    meetingId: string;
    hostIdentity: string;
    consentNoticeKey?: string | null;
  }): Promise<ConsentGateDecision> {
    return {
      outcome: 'ALLOWED',
      consentNoticeKey: input.consentNoticeKey ?? null,
    };
  }
}
