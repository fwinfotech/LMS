import type { AuditEventInput } from '@repo/shared';
import type { MediaActor } from './media-events.js';

/**
 * Feature 038 — typed in-session-engagement audit-event constructors (spec FR-008).
 * Mirrors moderation-events.ts: parameter shapes structurally EXCLUDE the poll
 * prompt, an option label, the question body, and the answer text — they carry
 * FACTS / ids / kind / counts / a per-option TALLY ONLY. The free-text PII fields
 * (Poll.prompt, PollOption.label, QaQuestion.body, QaQuestion.answerText) are NEVER
 * parameters here — they are omitted STRUCTURALLY (the recorder's FORBIDDEN_KEY scrub
 * does NOT catch a 'prompt'/'label'/'body' key, so they must never be passed in).
 *
 * The TARGET is the poll (poll.*), the Q&A question (qa.*), the media session (the
 * reaction roll-up — a per-window aggregate, never a per-participant row), or the
 * meeting (action_denied — the default-deny refusal carries the attempted action +
 * reason in newValue). Every event flows through the existing AuditRecorder port.
 */

interface Ctx {
  organizationId: string;
  correlationId: string;
}

function actorFields(
  actor: MediaActor,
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

function engagementEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string;
    actor: MediaActor;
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

export const EngagementEvents = {
  /** A host opened a poll/quiz (host → poll). Carries the kind + option count ONLY. */
  pollOpened: (
    p: {
      actor: MediaActor;
      pollId: string;
      kind: string;
      optionCount: number;
    } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'poll.opened',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Poll',
        targetId: p.pollId,
        correlationId: p.correlationId,
      },
      { newValue: { kind: p.kind, optionCount: p.optionCount } },
    ),

  /**
   * A host closed a poll (host → poll). Carries the per-option TALLY (optionId →
   * count) + the total votes — the audited aggregate (per-vote rows are NOT audited).
   * NEVER an option label or the prompt (FR-008).
   */
  pollClosed: (
    p: {
      actor: MediaActor;
      pollId: string;
      kind: string;
      totalVotes: number;
      tally: Readonly<Record<string, number>>;
    } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'poll.closed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Poll',
        targetId: p.pollId,
        correlationId: p.correlationId,
      },
      { newValue: { kind: p.kind, totalVotes: p.totalVotes, tally: p.tally } },
    ),

  /** A participant asked a Q&A question (asker → question). NEVER the body (FR-008). */
  qaQuestionAsked: (
    p: { actor: MediaActor; qaQuestionId: string } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'qa.question_asked',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'QaQuestion',
        targetId: p.qaQuestionId,
        correlationId: p.correlationId,
      },
    ),

  /** A host answered a Q&A question (host → question). NEVER the answer text (FR-008). */
  qaAnswered: (
    p: { actor: MediaActor; qaQuestionId: string; upvoteCount: number } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'qa.answered',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'QaQuestion',
        targetId: p.qaQuestionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'OPEN' },
        newValue: { state: 'ANSWERED', upvoteCount: p.upvoteCount },
      },
    ),

  /** A host dismissed a Q&A question (host → question). PII-free. */
  qaDismissed: (
    p: { actor: MediaActor; qaQuestionId: string; upvoteCount: number } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'qa.dismissed',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'QaQuestion',
        targetId: p.qaQuestionId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { state: 'OPEN' },
        newValue: { state: 'DISMISSED', upvoteCount: p.upvoteCount },
      },
    ),

  /**
   * A window of ephemeral reactions was persisted as a per-window AGGREGATE
   * (SYSTEM/participant → media session). Carries the reaction kind + the count
   * ONLY — NO per-participant row exists (FR-006). The reaction-aggregate-only
   * invariant.
   */
  reactionWindowAggregated: (
    p: {
      actor: MediaActor;
      mediaSessionId: string;
      reaction: string;
      count: number;
    } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'reaction.window_aggregated',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'MediaSession',
        targetId: p.mediaSessionId,
        correlationId: p.correlationId,
      },
      { newValue: { reaction: p.reaction, count: p.count } },
    ),

  /**
   * A non-host engagement attempt was refused (default-deny, FR-001). The attempted
   * action + reason ride newValue (NEVER content).
   */
  actionDenied: (
    p: {
      actor: MediaActor;
      meetingId: string;
      attemptedAction: string;
    } & Ctx,
  ): AuditEventInput =>
    engagementEvent(
      'engagement.action_denied',
      {
        organizationId: p.organizationId,
        actor: p.actor,
        targetType: 'Meeting',
        targetId: p.meetingId,
        correlationId: p.correlationId,
      },
      { newValue: { reason: 'not_permitted', attemptedAction: p.attemptedAction } },
    ),
} as const;

export type EngagementEventConstructors = typeof EngagementEvents;
