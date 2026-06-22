import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T021 — typed analytics audit-event constructors (feature 018, R10, FR-016).
 *
 * Mirrors attendance-events.ts: parameter shapes structurally carry FACTS only — reportKind /
 * scope / range / format / rowCount / reason — NEVER content and NEVER a suppressed value. Every
 * event flows through the live 009 AuditRecorder (hash-chained). `analytics.exported` records
 * every export (no unaudited path); `analytics.action_denied` records an own-scope / billing-
 * gated / cross-scope default-deny denial.
 */

export type AnalyticsActor = { actorType: 'ACCOUNT'; actorAccountId: string };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

export const AnalyticsEvents = {
  /**
   * A report was exported (the viewer → the scope target). Org-wide exports target the
   * Organization; own-scope exports target the host account. Facts only.
   */
  exported: (
    p: {
      actor: AnalyticsActor;
      reportKind: string;
      scopeKey: string;
      format: string;
      rowCount: number;
      vertical?: string | null;
      range: { from: string | null; to: string | null };
      targetType: string;
      targetId: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actor.actorAccountId,
    action: 'analytics.exported',
    targetType: p.targetType,
    targetId: p.targetId,
    newValue: {
      reportKind: p.reportKind,
      scope: p.scopeKey,
      format: p.format,
      rowCount: p.rowCount,
      range: p.range,
      ...(p.vertical !== undefined && p.vertical !== null ? { vertical: p.vertical } : {}),
    },
    correlationId: p.correlationId,
  }),

  /** A cross-scope / billing-gated / own-scope-bypass analytics read or export was denied. */
  actionDenied: (
    p: {
      actor: AnalyticsActor;
      attemptedScope: string;
      reason: string;
      surface: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actor.actorAccountId,
    action: 'analytics.action_denied',
    targetType: 'Organization',
    targetId: p.organizationId,
    newValue: {
      surface: p.surface,
      attemptedScope: p.attemptedScope,
      reason: p.reason,
    },
    correlationId: p.correlationId,
  }),
} as const;

export type AnalyticsEventConstructors = typeof AnalyticsEvents;
