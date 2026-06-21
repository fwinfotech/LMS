import type { AuditEventInput } from '@repo/shared';

/**
 * T004 — typed attendance audit-event constructors (feature 013, data-model.md /
 * spec FR-029/FR-031). Mirrors consent-events.ts / template-events.ts: parameter
 * shapes structurally EXCLUDE the raw verify token / secrets / content — only ids,
 * verdict labels, counts, scope/format, and an optional PII-light reason
 * (FR-031/SC-012). Every event flows through the existing AuditRecorder port (the
 * live 009 hash-chained store).
 *
 * Targets: a `MediaSession` for finalized / overridden / certificate_issued /
 * certificate_revoked (so `sessionEventPredicate` places them on the 009 per-session
 * timeline); a `MediaSession` for a SESSION-scoped export and the org/meeting for a
 * DATE_RANGE export (timeline placement only "where session-scoped", FR-030).
 */

/** An attendance actor — the resolved identity that acted, or SYSTEM. */
export type AttendanceActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: AttendanceActor,
): Pick<AuditEventInput, 'actorType' | 'actorAccountId' | 'actorGuestId'> {
  switch (actor.actorType) {
    case 'ACCOUNT':
      return { actorType: 'ACCOUNT', actorAccountId: actor.actorAccountId };
    case 'GUEST':
      return { actorType: 'GUEST', actorGuestId: actor.actorGuestId };
    case 'SYSTEM':
      return { actorType: 'SYSTEM' };
  }
}

function attendanceEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: AttendanceActor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const AttendanceEvents = {
  /** A session's attendance was finalized (the satisfier → MediaSession). Counts only. */
  finalized: (
    p: {
      actor: AttendanceActor;
      mediaSessionId: string;
      recordCount: number;
      presentCount: number;
      partialCount: number;
      absentCount: number;
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.finalized',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          recordCount: p.recordCount,
          presentCount: p.presentCount,
          partialCount: p.partialCount,
          absentCount: p.absentCount,
        },
      },
    ),

  /** A host overrode a participant's verdict (host → MediaSession). old/new verdict + optional reason. */
  overridden: (
    p: {
      actor: AttendanceActor;
      mediaSessionId: string;
      recordId: string;
      priorVerdict: string;
      newVerdict: string;
      reason?: string | null;
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.overridden',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { verdict: p.priorVerdict },
        newValue: {
          verdict: p.newVerdict,
          recordId: p.recordId,
          ...(p.reason !== undefined && p.reason !== null
            ? { reason: p.reason }
            : {}),
        },
      },
    ),

  /** A certificate was issued (the issuer → MediaSession). ids/criteria only — NEVER the token. */
  certificateIssued: (
    p: {
      actor: AttendanceActor;
      mediaSessionId: string;
      certificateId: string;
      subjectKey: string;
      criteriaMet: Readonly<Record<string, unknown>>;
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.certificate_issued',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          certificateId: p.certificateId,
          subjectKey: p.subjectKey,
          criteriaMet: p.criteriaMet,
        },
      },
    ),

  /** A certificate was revoked (the revoker → MediaSession). id + optional reason. */
  certificateRevoked: (
    p: {
      actor: AttendanceActor;
      mediaSessionId: string;
      certificateId: string;
      reason?: string | null;
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.certificate_revoked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          certificateId: p.certificateId,
          ...(p.reason !== undefined && p.reason !== null
            ? { reason: p.reason }
            : {}),
        },
      },
    ),

  /**
   * An export was generated (the viewer → the scope target). A SESSION-scoped export
   * targets `MediaSession` (→ timeline); a DATE_RANGE export targets the org/meeting.
   * scope/format/rowCount/range are facts only.
   */
  exported: (
    p: {
      actor: AttendanceActor;
      scope: 'SESSION' | 'DATE_RANGE';
      targetType: string;
      targetId: string;
      format: string;
      rowCount: number;
      range?: { from: string | null; to: string | null };
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.exported',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: p.targetType,
        targetId: p.targetId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          scope: p.scope,
          format: p.format,
          rowCount: p.rowCount,
          ...(p.range !== undefined ? { range: p.range } : {}),
        },
      },
    ),

  /** A non-permitted / out-of-scope attendance write was blocked (default-deny). */
  actionDenied: (
    p: {
      actor: AttendanceActor;
      targetType: string;
      targetId: string;
      attemptedAction: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    attendanceEvent(
      'attendance.action_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: p.targetType,
        targetId: p.targetId,
        correlationId: p.correlationId,
      },
      { newValue: { attemptedAction: p.attemptedAction, reason: p.reason } },
    ),
} as const;

export type AttendanceEventConstructors = typeof AttendanceEvents;
