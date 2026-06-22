import type { AuditEventInput } from '@repo/conferencing-domain';

/**
 * T012 — typed template audit-event constructors (feature 011, data-model.md §5).
 * Mirrors recording-events.ts / file-events.ts: parameter shapes structurally
 * EXCLUDE config bodies / private content / tokens — only ids, vertical, name,
 * changedFields (names only), stepType, satisfactionSource, attemptedAction,
 * reason (FR-008/FR-017). Every event flows through the existing AuditRecorder
 * port (the live 009 hash-chained store).
 *
 * Targets: a `MeetingTemplate` for created/cloned/updated/archived; a `Meeting`
 * for selected / required_step_satisfied / required_step_blocked.
 */

/** A template actor — the resolved identity that acted, or SYSTEM. */
export type TemplateActor =
  | { actorType: 'ACCOUNT'; actorAccountId: string }
  | { actorType: 'GUEST'; actorGuestId: string }
  | { actorType: 'SYSTEM' };

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: TemplateActor,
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

function templateEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: TemplateActor;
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

export const TemplateEvents = {
  /** A template was created/seeded (creator → MeetingTemplate). */
  created: (
    p: { actor: TemplateActor; templateId: string; vertical: string; name: string } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.created',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingTemplate',
        targetId: p.templateId,
        correlationId: p.correlationId,
      },
      { newValue: { vertical: p.vertical, name: p.name } },
    ),

  /** An Admin cloned a template (Admin → the new MeetingTemplate). */
  cloned: (
    p: {
      actor: TemplateActor;
      templateId: string;
      clonedFromId: string;
      vertical: string;
      name: string;
    } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.cloned',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingTemplate',
        targetId: p.templateId,
        correlationId: p.correlationId,
      },
      { newValue: { clonedFromId: p.clonedFromId, vertical: p.vertical, name: p.name } },
    ),

  /** An Admin edited a template (Admin → MeetingTemplate). Field NAMES only, never bodies. */
  updated: (
    p: { actor: TemplateActor; templateId: string; changedFields: string[] } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.updated',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingTemplate',
        targetId: p.templateId,
        correlationId: p.correlationId,
      },
      { newValue: { changedFields: p.changedFields } },
    ),

  /** A template was archived (Admin → MeetingTemplate). */
  archived: (p: { actor: TemplateActor; templateId: string } & Ctx): AuditEventInput =>
    templateEvent(
      'template.archived',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MeetingTemplate',
        targetId: p.templateId,
        correlationId: p.correlationId,
      },
      { newValue: {} },
    ),

  /** A meeting was created from a template (creator → Meeting). US1-AS4. */
  selected: (
    p: {
      actor: TemplateActor;
      meetingId: string;
      templateId: string;
      vertical: string;
      requiredSteps: string[];
    } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.selected',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          templateId: p.templateId,
          vertical: p.vertical,
          requiredSteps: p.requiredSteps,
        },
      },
    ),

  /** A required step flipped → SATISFIED (the satisfier → Meeting). Once, idempotent. */
  requiredStepSatisfied: (
    p: {
      actor: TemplateActor;
      meetingId: string;
      stepType: string;
      satisfactionSource: string;
    } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.required_step_satisfied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { stepType: p.stepType, satisfactionSource: p.satisfactionSource } },
    ),

  /** A gated action / forced-skip was refused (the caller → Meeting). No silent skip. */
  requiredStepBlocked: (
    p: {
      actor: TemplateActor;
      meetingId: string;
      stepType: string;
      attemptedAction: string;
      reason: string;
    } & Ctx,
  ): AuditEventInput =>
    templateEvent(
      'template.required_step_blocked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          stepType: p.stepType,
          attemptedAction: p.attemptedAction,
          reason: p.reason,
        },
      },
    ),
} as const;

export type TemplateEventConstructors = typeof TemplateEvents;
