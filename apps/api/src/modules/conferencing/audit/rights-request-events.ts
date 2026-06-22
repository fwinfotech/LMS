import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 021 — typed data-principal-rights audit-event constructors (mirrors
 * consent-events.ts). The parameter shapes structurally EXCLUDE the data principal's
 * name / email / contact detail — only ids, requestType, subjectKey (pseudonymous),
 * status, the verification method, and a PII-free rejection reason. Every event flows
 * through the existing AuditRecorder port (the live 009 hash-chained store).
 *
 * Target = a `DataPrincipalRightsRequest` for every event. Actor is the acting Admin
 * (ACCOUNT) for received / identity_verified / fulfilled / rejected, and SYSTEM for the
 * server-authoritative overdue flag.
 */

/** A rights-request actor — the resolved Admin identity that acted, or SYSTEM. */
export type RightsRequestActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: RightsRequestActor,
): Pick<AuditEventInput, 'actorType' | 'actorAccountId'> {
  switch (actor.actorType) {
    case 'ACCOUNT':
      return { actorType: 'ACCOUNT', actorAccountId: actor.actorAccountId };
    case 'SYSTEM':
      return { actorType: 'SYSTEM' };
  }
}

function rightsEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: RightsRequestActor;
    requestId: string;
    correlationId: string;
  },
  newValue: Record<string, unknown>,
): AuditEventInput {
  return {
    organizationId: p.organizationId,
    ...actorFields(p.actor),
    action,
    targetType: 'DataPrincipalRightsRequest',
    targetId: p.requestId,
    correlationId: p.correlationId,
    newValue,
  };
}

export const RightsRequestEvents = {
  /** A rights request was received + recorded (Admin → request). Facts only. */
  received: (
    p: {
      actor: RightsRequestActor;
      requestId: string;
      requestType: string;
      subjectKey: string;
      status: string;
    } & Ctx,
  ): AuditEventInput =>
    rightsEvent(
      'rights_request.received',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        requestId: p.requestId,
        correlationId: p.correlationId,
      },
      { requestType: p.requestType, subjectKey: p.subjectKey, status: p.status },
    ),

  /** The data principal's identity was verified (Admin → request). */
  identityVerified: (
    p: {
      actor: RightsRequestActor;
      requestId: string;
      requestType: string;
      subjectKey: string;
      status: string;
      method: string;
    } & Ctx,
  ): AuditEventInput =>
    rightsEvent(
      'rights_request.identity_verified',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        requestId: p.requestId,
        correlationId: p.correlationId,
      },
      {
        requestType: p.requestType,
        subjectKey: p.subjectKey,
        status: p.status,
        method: p.method,
      },
    ),

  /** The request was fulfilled (Admin → request). For ERASURE the erasureExecutionId rides. */
  fulfilled: (
    p: {
      actor: RightsRequestActor;
      requestId: string;
      requestType: string;
      subjectKey: string;
      status: string;
      erasureExecutionId: string | null;
    } & Ctx,
  ): AuditEventInput =>
    rightsEvent(
      'rights_request.fulfilled',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        requestId: p.requestId,
        correlationId: p.correlationId,
      },
      {
        requestType: p.requestType,
        subjectKey: p.subjectKey,
        status: p.status,
        erasureExecutionId: p.erasureExecutionId,
      },
    ),

  /** The request was rejected (Admin → request). A PII-free rejection reason. */
  rejected: (
    p: {
      actor: RightsRequestActor;
      requestId: string;
      requestType: string;
      subjectKey: string;
      status: string;
      rejectionReason: string;
    } & Ctx,
  ): AuditEventInput =>
    rightsEvent(
      'rights_request.rejected',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        requestId: p.requestId,
        correlationId: p.correlationId,
      },
      {
        requestType: p.requestType,
        subjectKey: p.subjectKey,
        status: p.status,
        rejectionReason: p.rejectionReason,
      },
    ),

  /** The SLA deadline passed without a terminal outcome — flagged once (SYSTEM → request). */
  overdue: (
    p: {
      requestId: string;
      requestType: string;
      subjectKey: string;
      status: string;
    } & Ctx,
  ): AuditEventInput =>
    rightsEvent(
      'rights_request.overdue',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        requestId: p.requestId,
        correlationId: p.correlationId,
      },
      { requestType: p.requestType, subjectKey: p.subjectKey, status: p.status },
    ),
} as const;

export type RightsRequestEventConstructors = typeof RightsRequestEvents;
