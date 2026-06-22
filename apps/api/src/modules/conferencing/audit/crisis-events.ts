import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * Feature 031 — typed crisis-safety audit-event constructors (spec FR-007). Mirrors
 * consent-events.ts / privilege-events.ts: parameter shapes structurally EXCLUDE the PII the
 * FORBIDDEN_KEY scrub does NOT catch — the physical-location text, the emergency-contact
 * phone/name, and the responder `note`. Only ids / subjectKey / stepType / escalationKind /
 * severity / reason facts are carried (SC). Every event flows through the existing AuditRecorder
 * port (the live 009 hash-chained store).
 *
 * Targets: a `Meeting` for location_captured / emergency_contact_captured / readiness_blocked
 * (the safety capture/gate is meeting-keyed); a `CrisisEvent` for escalated.
 */

/** A crisis actor — the resolved identity that acted, or SYSTEM. */
export type CrisisActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: CrisisActor,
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

function crisisEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: CrisisActor;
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

export const CrisisEvents = {
  /**
   * The patient's physical location was captured (the LOCATION step flipped SATISFIED).
   * PII-FREE: NEVER the location text — only the meeting + subjectKey + the satisfied flag.
   */
  locationCaptured: (
    p: {
      actor: CrisisActor;
      meetingId: string;
      subjectKey: string;
      requiredStepSatisfied: boolean;
    } & Ctx,
  ): AuditEventInput =>
    crisisEvent(
      'crisis.location_captured',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          requiredStepSatisfied: p.requiredStepSatisfied,
        },
      },
    ),

  /**
   * The emergency contact was captured (the EMERGENCY_CONTACT step flipped SATISFIED).
   * PII-FREE: NEVER the contact name/phone — only the meeting + subjectKey + the satisfied flag.
   */
  emergencyContactCaptured: (
    p: {
      actor: CrisisActor;
      meetingId: string;
      subjectKey: string;
      requiredStepSatisfied: boolean;
    } & Ctx,
  ): AuditEventInput =>
    crisisEvent(
      'crisis.emergency_contact_captured',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          requiredStepSatisfied: p.requiredStepSatisfied,
        },
      },
    ),

  /**
   * A participant mintToken was refused for an unsatisfied safety step (default-deny). PII-FREE:
   * the unsatisfied step types + subjectKey + reason only (the consent join_denied precedent).
   */
  readinessBlocked: (
    p: {
      actor: CrisisActor;
      meetingId: string;
      subjectKey: string;
      unsatisfiedStepTypes: string[];
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    crisisEvent(
      'crisis.readiness_blocked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          subjectKey: p.subjectKey,
          unsatisfiedStepTypes: p.unsatisfiedStepTypes,
          reason: p.reason,
        },
      },
    ),

  /**
   * A clinician recorded an append-only CrisisEvent (duty-to-warn evidence). PII-FREE: the
   * escalationKind + severity + (optional) subjectKey facts only — NEVER the responder `note`.
   */
  escalated: (
    p: {
      actor: CrisisActor;
      crisisEventId: string;
      meetingId: string;
      subjectKey: string | null;
      escalationKind: string;
      severity: string;
      emergencyServicesContacted: boolean;
    } & Ctx,
  ): AuditEventInput =>
    crisisEvent(
      'crisis.escalated',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'CrisisEvent',
        targetId: p.crisisEventId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          meetingId: p.meetingId,
          subjectKey: p.subjectKey,
          escalationKind: p.escalationKind,
          severity: p.severity,
          emergencyServicesContacted: p.emergencyServicesContacted,
        },
      },
    ),
} as const;

export type CrisisEventConstructors = typeof CrisisEvents;
