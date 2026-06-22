import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 022 — typed personal-data-breach audit-event constructors (DPDP s.8(6);
 * mirrors rights-request-events.ts). The parameter shapes structurally EXCLUDE the
 * breach description body, any recipient address, and any affected-principal identity
 * list — only ids, the human reference (e.g. BR-2026-0001), status, severity, the
 * affected-data-class labels, and the cohort/dispatch COUNTS. Every event flows through
 * the existing AuditRecorder port (the live 009 hash-chained store).
 *
 * Target = a `BreachIncident` for every event. Actor is the acting Admin (ACCOUNT) for
 * every transition (there is no SYSTEM-driven breach transition in this slice).
 */

interface Ctx {
  organizationId: string;
  actorAccountId: string;
  incidentId: string;
  reference: string;
  correlationId: string;
}

function breachEvent(
  action: AuditEventInput['action'],
  p: Ctx,
  newValue: Record<string, unknown>,
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action,
    targetType: 'BreachIncident',
    targetId: p.incidentId,
    correlationId: p.correlationId,
    newValue: { reference: p.reference, ...newValue },
  };
}

export const BreachEvents = {
  /** A breach incident was filed (Admin → incident). Facts only — never the description body. */
  incidentOpened: (
    p: Ctx & { status: string; severity: string; dataClassLabels: readonly string[] },
  ): AuditEventInput =>
    breachEvent('breach.incident_opened', p, {
      status: p.status,
      severity: p.severity,
      dataClassLabels: [...p.dataClassLabels],
    }),

  /** The affected cohort was derived + persisted (Admin → incident). COUNTS only. */
  assessed: (
    p: Ctx & {
      status: string;
      cohortAccountCount: number;
      cohortGuestCount: number;
    },
  ): AuditEventInput =>
    breachEvent('breach.assessed', p, {
      status: p.status,
      cohortAccountCount: p.cohortAccountCount,
      cohortGuestCount: p.cohortGuestCount,
    }),

  /** The Data Protection Board notice was dispatched (Admin → incident). COUNTS only. */
  boardNotified: (
    p: Ctx & { status: string; recordedCount: number; dedupedCount: number },
  ): AuditEventInput =>
    breachEvent('breach.board_notified', p, {
      status: p.status,
      recordedCount: p.recordedCount,
      dedupedCount: p.dedupedCount,
    }),

  /** The affected-principal notices were dispatched (Admin → incident). COUNTS only — never an identity list. */
  principalsNotified: (
    p: Ctx & {
      status: string;
      recordedCount: number;
      dedupedCount: number;
      suppressedCount: number;
    },
  ): AuditEventInput =>
    breachEvent('breach.principals_notified', p, {
      status: p.status,
      recordedCount: p.recordedCount,
      dedupedCount: p.dedupedCount,
      suppressedCount: p.suppressedCount,
    }),

  /** A resolved incident was closed (Admin → incident). */
  incidentClosed: (p: Ctx & { status: string }): AuditEventInput =>
    breachEvent('breach.incident_closed', p, { status: p.status }),
} as const;

export type BreachEventConstructors = typeof BreachEvents;
