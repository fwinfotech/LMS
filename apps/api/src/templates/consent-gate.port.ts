import { Injectable } from '@nestjs/common';

/**
 * T014 — the consent-gate seam the required-step gate COMPOSES (the 012 seam;
 * plan "Deferred dependencies"). When a required step is CONSENT, the gate consults
 * this port: ALLOWED ⇒ the consent step may be SATISFIED (after the surface showed
 * the template's niche consent notice); BLOCKED ⇒ the step stays PENDING and the
 * gated action is refused (no silent skip). The default
 * {@link AllowAfterNoticeTemplateConsentGateAdapter} returns ALLOWED — the safe
 * default so enforcement + recording hold before 012 is bound (FR-019/SC-010).
 *
 * 012 REPLACES this binding WITHOUT an interface change; the real per-participant
 * versioned consent verdict then flows into the required-step state without
 * reshaping this feature.
 */

export type TemplateConsentGateOutcome = 'ALLOWED' | 'BLOCKED';

export interface TemplateConsentGateDecision {
  readonly outcome: TemplateConsentGateOutcome;
  /** A PII-free source label recorded as the step's satisfactionSource. */
  readonly source: string;
}

export interface TemplateConsentGatePort {
  evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<TemplateConsentGateDecision>;
}

export const TEMPLATE_CONSENT_GATE_PORT = Symbol('TEMPLATE_CONSENT_GATE_PORT');

/** Safe default: ALLOWED after the niche notice is surfaced (012 replaces this). */
@Injectable()
export class AllowAfterNoticeTemplateConsentGateAdapter
  implements TemplateConsentGatePort
{
  async evaluateForRequiredStep(input: {
    meetingId: string;
    stepType: string;
  }): Promise<TemplateConsentGateDecision> {
    void input;
    return { outcome: 'ALLOWED', source: 'ALLOWED' };
  }
}
