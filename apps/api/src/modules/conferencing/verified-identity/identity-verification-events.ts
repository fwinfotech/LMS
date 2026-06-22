import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 029 — typed identity-verification audit-event constructors (spec FR-005). Mirrors
 * consent-events.ts / template-events.ts: parameter shapes structurally EXCLUDE any
 * identity-document image/number, name, or other PII — only ids, meetingId, subjectKey, status,
 * a PII-free method label, and a PII-free reason (FR-005/SC). Every event flows through the
 * existing AuditRecorder port (the live 009 hash-chained store).
 *
 * Targets: an `IdentityVerification` for started / verified / rejected; a `Meeting` for
 * join_denied (the media NO-ADMIT gate refusal, the consent.join_denied precedent).
 */

/** An identity-verification actor — the resolved identity that acted, or SYSTEM. */
export type IdentityActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: IdentityActor,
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

function identityEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: IdentityActor;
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

export const IdentityVerificationEvents = {
  /** A proofing ceremony was started for a subject (→ IdentityVerification, PENDING). Facts only. */
  started: (
    p: {
      actor: IdentityActor;
      verificationId: string;
      meetingId: string;
      subjectKey: string;
    } & Ctx,
  ): AuditEventInput =>
    identityEvent(
      'identity_verification.started',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'IdentityVerification',
        targetId: p.verificationId,
        correlationId: p.correlationId,
      },
      { newValue: { meetingId: p.meetingId, subjectKey: p.subjectKey, status: 'PENDING' } },
    ),

  /** The PENDING → VERIFIED transition that unblocks admission + the required step. */
  verified: (
    p: {
      actor: IdentityActor;
      verificationId: string;
      meetingId: string;
      subjectKey: string;
      method: string | null;
    } & Ctx,
  ): AuditEventInput =>
    identityEvent(
      'identity_verification.verified',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'IdentityVerification',
        targetId: p.verificationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          meetingId: p.meetingId,
          subjectKey: p.subjectKey,
          status: 'VERIFIED',
          method: p.method,
        },
      },
    ),

  /** The PENDING → REJECTED proofing failure (the subject stays blocked). Facts only. */
  rejected: (
    p: {
      actor: IdentityActor;
      verificationId: string;
      meetingId: string;
      subjectKey: string;
      reason: string | null;
    } & Ctx,
  ): AuditEventInput =>
    identityEvent(
      'identity_verification.rejected',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'IdentityVerification',
        targetId: p.verificationId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          meetingId: p.meetingId,
          subjectKey: p.subjectKey,
          status: 'REJECTED',
          reason: p.reason,
        },
      },
    ),

  /** The media NO-ADMIT gate refused a subject without a standing VERIFIED record (FR-001). */
  joinDenied: (
    p: {
      actor: IdentityActor;
      meetingId: string;
      subjectKey: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    identityEvent(
      'identity_verification.join_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { subjectKey: p.subjectKey, reason: p.reason } },
    ),
};
