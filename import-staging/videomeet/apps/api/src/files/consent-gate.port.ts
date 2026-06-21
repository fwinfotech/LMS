import { Injectable } from '@nestjs/common';

/**
 * T016 — the consent-before-file seam (owned by 012). Where a workflow requires
 * consent before a document is exchanged (tele-therapy intake), the consent state
 * is consumed from 012 via this port. The default
 * {@link PermissiveConsentGateAdapter} returns ALLOWED (the file workflow is not
 * blocked before 012 lands); this feature consults it at upload-authorize and
 * honors a BLOCKED verdict, recording the outcome in File.consentGateOutcome. This
 * feature authors/stores no consent records. When 012 lands it REPLACES the binding
 * without an interface change; 011 composes the real consent-before-file step.
 */

export interface ConsentGateInput {
  readonly meetingId: string;
  readonly fileId: string;
}

export interface ConsentGateDecision {
  readonly outcome: 'ALLOWED' | 'BLOCKED';
}

export interface ConsentGatePort {
  evaluateForFileExchange(input: ConsentGateInput): Promise<ConsentGateDecision>;
}

export const CONSENT_GATE_PORT = Symbol('CONSENT_GATE_PORT');

/** Safe default: ALLOWED (the file workflow is not blocked before 012 lands). */
@Injectable()
export class PermissiveConsentGateAdapter implements ConsentGatePort {
  async evaluateForFileExchange(
    input: ConsentGateInput,
  ): Promise<ConsentGateDecision> {
    void input;
    return { outcome: 'ALLOWED' };
  }
}
