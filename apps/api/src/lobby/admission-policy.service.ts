import { Injectable } from '@nestjs/common';
import type { AutoAdmitOutcome, InviteStatus, OrgRole } from '@repo/database';

/**
 * T028 — the PURE admission engine (R3/C1/FR-003). Side-effect-free: no DB, no
 * injection of the tenant client, so it is exercised by a fast unit test. The
 * deterministic precedence (every cell decided) is:
 *
 *   meeting admissionPolicy = OPEN  → PROCEED_OPEN  (no waiting room, FR-003)
 *   else room locked                → REFUSE_LOCKED (lock > everything, FR-015)
 *   else a matching HOLD rule        → HOLD          (deny/hold > admit, FR-018)
 *   else a matching ADMIT rule       → AUTO_ADMIT    (FR-016)
 *   else                             → HOLD          (default-deny, FR-017)
 */
export type AdmissionDecision =
  | 'PROCEED_OPEN'
  | 'HOLD'
  | 'AUTO_ADMIT'
  | 'REFUSE_LOCKED';

/** The arrival facts the engine matches on (no PII). */
export interface ArrivalFacts {
  /** The arriving member's role, or null for a guest/link-holder. */
  readonly role: OrgRole | null;
  readonly inviteStatus: InviteStatus;
}

/** The room facts the engine matches on. */
export interface RoomFacts {
  readonly admissionPolicy: string; // "WAITING_ROOM" | "OPEN"
  readonly locked: boolean;
}

/** A single auto-admit rule (precedence is in code, not stored). */
export interface RuleFacts {
  readonly matchRole: OrgRole | null;
  readonly matchInviteStatus: InviteStatus | null;
  readonly outcome: AutoAdmitOutcome;
  readonly enabled: boolean;
}

function ruleMatches(rule: RuleFacts, arrival: ArrivalFacts): boolean {
  if (!rule.enabled) return false;
  // A rule matches when every specified condition matches (AND); a rule with no
  // condition is rejected at the boundary, so at least one is always present.
  if (rule.matchRole !== null && rule.matchRole !== arrival.role) return false;
  if (
    rule.matchInviteStatus !== null &&
    rule.matchInviteStatus !== arrival.inviteStatus
  ) {
    return false;
  }
  return rule.matchRole !== null || rule.matchInviteStatus !== null;
}

@Injectable()
export class AdmissionPolicyService {
  evaluate(
    arrival: ArrivalFacts,
    room: RoomFacts,
    rules: readonly RuleFacts[],
  ): AdmissionDecision {
    // OPEN policy short-circuits — no waiting room (FR-003).
    if (room.admissionPolicy === 'OPEN') return 'PROCEED_OPEN';

    // Lock dominates everything else (FR-015/C1).
    if (room.locked) return 'REFUSE_LOCKED';

    // Any matching HOLD wins over any matching ADMIT (FR-018).
    const matching = rules.filter((rule) => ruleMatches(rule, arrival));
    if (matching.some((rule) => rule.outcome === 'HOLD')) return 'HOLD';
    if (matching.some((rule) => rule.outcome === 'ADMIT')) return 'AUTO_ADMIT';

    // Default-deny (FR-017).
    return 'HOLD';
  }
}
