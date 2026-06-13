import { Injectable } from '@nestjs/common';
import type { NotificationKind } from '@repo/database';

/**
 * T020 — communication-preference / consent honoring (FR-028, build-order forward
 * dep on 012 which OWNS capture later). Safe default: no preference recorded → ALL
 * types allowed. The OPTIONAL-kind suppression path is wired + tested with a stub:
 * an OPTIONAL kind (feedback request, no-show follow-up) under a "do not contact"
 * preference is SUPPRESSED-with-reason; a REQUIRED/compliance kind is never silently
 * dropped (it still delivers — the documented safe default for required notices).
 */
export interface CommunicationPreferenceQuery {
  readonly organizationId: string;
  readonly kind: NotificationKind;
  readonly recipientAccountId?: string | null | undefined;
  readonly recipientGuestId?: string | null | undefined;
}

export interface CommunicationPreferenceDecision {
  /** false ⇒ suppress this send (only ever for OPTIONAL kinds). */
  readonly allowed: boolean;
  /** A PII-light reason when suppressed (e.g. "comm_preference"). */
  readonly reason?: string | undefined;
}

export interface CommunicationPreferencePort {
  evaluate(
    query: CommunicationPreferenceQuery,
  ): Promise<CommunicationPreferenceDecision>;
}

export const COMMUNICATION_PREFERENCE_PORT = Symbol(
  'COMMUNICATION_PREFERENCE_PORT',
);

/** Safe default: allow everything (no preference store exists yet — 012 owns it). */
@Injectable()
export class DefaultCommunicationPreferenceAdapter
  implements CommunicationPreferencePort
{
  async evaluate(): Promise<CommunicationPreferenceDecision> {
    return { allowed: true };
  }
}
