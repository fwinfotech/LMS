import type {
  ChecklistDto,
  ChecklistItemDto,
  HealthDetailDto,
} from './dto/compliance.dto.js';

/**
 * T043/T046 — the PURE compliance computation (no HTTP, no DB). The checklist verdict
 * rules + the `computeHealthScore()` formula are extracted here so they are unit-testable
 * directly (SC-009). DEFAULT-DENY on "compliant": an unavailable/unknown signal yields
 * ATTENTION, NEVER a false PASS. The service gathers the live signals and calls these.
 */

/** The gathered signals (all server-side; never client-supplied). */
export interface ComplianceSignals {
  /** Whether every data class has a configured-or-safe retention value. */
  readonly retentionConfigured: boolean;
  /** Whether a current consent policy exists (012). `null` = could not be confirmed. */
  readonly consentPolicyCurrent: boolean | null;
  /** Whether all Owner/Admin members have MFA enabled (001). `null` = unconfirmed. */
  readonly mfaPrivilegedEnforced: boolean | null;
  /** Whether the 009 chain verification result is intact. `null` = unconfirmed. */
  readonly auditTrailIntact: boolean | null;
  /** Whether the org default admission policy is the safe waiting-room. */
  readonly waitingRoomDefaultSafe: boolean;
  /** Whether legal-hold administration is available (PASS once 014 ships). */
  readonly legalHoldAvailable: boolean;
  /** A recent operational-health value in [0,1] (UP=1, DEGRADED=0.5, DOWN=0). */
  readonly operationalHealthValue: number;
}

const CHECK_META: Record<string, { explanationKeyOk: string; explanationKeyGap: string; remediationSection: string }> = {
  'retention.configured': {
    explanationKeyOk: 'compliance.retention.ok',
    explanationKeyGap: 'compliance.retention.gap',
    remediationSection: '/settings/retention',
  },
  'consent.policy.current': {
    explanationKeyOk: 'compliance.consent.ok',
    explanationKeyGap: 'compliance.consent.gap',
    remediationSection: '/consent',
  },
  'mfa.privileged.enforced': {
    explanationKeyOk: 'compliance.mfa.ok',
    explanationKeyGap: 'compliance.mfa.gap',
    remediationSection: '/members',
  },
  'audit.trail.intact': {
    explanationKeyOk: 'compliance.audit.ok',
    explanationKeyGap: 'compliance.audit.gap',
    remediationSection: '/audit',
  },
  'waitingroom.default.safe': {
    explanationKeyOk: 'compliance.waitingroom.ok',
    explanationKeyGap: 'compliance.waitingroom.gap',
    remediationSection: '/settings/meeting-defaults',
  },
  'legalhold.available': {
    explanationKeyOk: 'compliance.legalhold.ok',
    explanationKeyGap: 'compliance.legalhold.gap',
    remediationSection: '/settings/legal-holds',
  },
};

/** A boolean-or-null signal → PASS only when explicitly true (default-deny on unknown). */
function verdict(passWhenTrue: boolean | null): 'PASS' | 'ATTENTION' {
  return passWhenTrue === true ? 'PASS' : 'ATTENTION';
}

function item(id: string, status: 'PASS' | 'ATTENTION'): ChecklistItemDto {
  const meta = CHECK_META[id];
  if (meta === undefined) {
    throw new Error(`Unknown checklist item ${id}`);
  }
  return {
    id,
    status,
    explanationKey: status === 'PASS' ? meta.explanationKeyOk : meta.explanationKeyGap,
    remediationSection: meta.remediationSection,
  };
}

/** Build the checklist from the signals (default-deny on "compliant"). */
export function computeChecklist(signals: ComplianceSignals): ChecklistDto {
  const items: ChecklistItemDto[] = [
    item('retention.configured', verdict(signals.retentionConfigured)),
    item('consent.policy.current', verdict(signals.consentPolicyCurrent)),
    item('mfa.privileged.enforced', verdict(signals.mfaPrivilegedEnforced)),
    item('audit.trail.intact', verdict(signals.auditTrailIntact)),
    item('waitingroom.default.safe', verdict(signals.waitingRoomDefaultSafe)),
    item('legalhold.available', verdict(signals.legalHoldAvailable)),
  ];
  const pass = items.filter((i) => i.status === 'PASS').length;
  return { items, summary: { pass, attention: items.length - pass } };
}

const CHECKLIST_WEIGHT = 0.7;
const OPERATIONAL_WEIGHT = 0.3;

/**
 * The PURE health score (server-side only): a 0–100 weighted blend of the checklist
 * pass-ratio (0.7) and the recent operational-health value (0.3). Higher for a
 * well-configured posture, lower when a signal is degraded/unknown (default-deny makes
 * an unknown signal an ATTENTION, lowering the pass-ratio). Bands GOOD/FAIR/AT_RISK by
 * fixed thresholds.
 */
export function computeHealthScore(signals: ComplianceSignals): HealthDetailDto {
  const checklist = computeChecklist(signals);
  const total = checklist.items.length;
  const passRatio = total === 0 ? 0 : checklist.summary.pass / total;
  const op = clamp01(signals.operationalHealthValue);

  const raw = CHECKLIST_WEIGHT * passRatio + OPERATIONAL_WEIGHT * op;
  const score = Math.round(clamp01(raw) * 100);

  return {
    score,
    band: band(score),
    contributors: [
      { key: 'checklist', weight: CHECKLIST_WEIGHT, value: round2(passRatio) },
      { key: 'operationalHealth', weight: OPERATIONAL_WEIGHT, value: round2(op) },
    ],
  };
}

/** GOOD ≥ 80, FAIR ≥ 50, AT_RISK below (the documented thresholds). */
export function band(score: number): 'GOOD' | 'FAIR' | 'AT_RISK' {
  if (score >= 80) return 'GOOD';
  if (score >= 50) return 'FAIR';
  return 'AT_RISK';
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
