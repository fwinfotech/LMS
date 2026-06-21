import type { NotificationOutboxEvent } from '@novaflow/notifications';

/**
 * Notification-event construction for collaboration activity (050 US2/US3). Pure builders that produce
 * the durable-outbox event shape with STABLE dedup keys (Art. VI / SC-002) so a retried enqueue
 * collapses to one row, and that enforce self-notification suppression (FR-017, SC-007) — the actor of
 * an event is never a recipient even when mentioned or following. The outbox transport/delivery is
 * owned by Epic 051; this epic owns idempotent enqueue.
 */

export type ActivityReason = 'mention' | 'follow';

export interface MentionEventInput {
  workspaceId: string;
  /** The comment node the mention lives on. */
  commentId: string;
  /** The acting principal (comment author). Suppressed from recipients (self-mention). */
  actorId: string;
  /** Resolved mentioned member account ids. */
  recipients: readonly string[];
}

/**
 * Build one mention `NotificationOutboxEvent` per resolved recipient (FR-008). Self-mentions are
 * suppressed: the actor is dropped from the recipient set (FR-017). The dedup key is stable per
 * (workspace, comment, recipient) so re-processing the same comment edit enqueues each recipient
 * exactly once (SC-002).
 */
export function buildMentionEvents(input: MentionEventInput): NotificationOutboxEvent[] {
  const seen = new Set<string>();
  const events: NotificationOutboxEvent[] = [];
  for (const recipient of input.recipients) {
    if (recipient === input.actorId) continue; // self-notification suppression (FR-017)
    if (seen.has(recipient)) continue;
    seen.add(recipient);
    events.push({
      workspaceId: input.workspaceId,
      recipientId: recipient,
      actorId: input.actorId,
      targetId: input.commentId,
      reason: 'mention',
      dedupKey: `mention:${input.commentId}:${recipient}`,
      payload: { commentId: input.commentId },
    });
  }
  return events;
}

export interface FollowActivityEventInput {
  workspaceId: string;
  /** The node the activity happened on (a comment target, a reacted node, etc.). */
  targetId: string;
  /** The acting principal. Suppressed from recipients (self-follow + self-action, FR-017). */
  actorId: string;
  /** Resolved follower account ids (direct + cascaded ancestors), already deduped by the resolver. */
  recipients: readonly string[];
  /** A stable activity id so repeated fan-out of the SAME activity dedups per recipient (SC-002). */
  activityId: string;
  /** The kind of activity (e.g. 'comment', 'reaction', 'property') for the payload + key. */
  activityKind: string;
}

/**
 * Build follower `NotificationOutboxEvent`s for one activity (FR-015, FR-016). The actor is suppressed
 * from recipients (self-notification, FR-017). The dedup key is stable per (activity, recipient) so the
 * SAME activity fanned out twice (e.g. a retry) enqueues each follower exactly once.
 */
export function buildFollowerEvents(input: FollowActivityEventInput): NotificationOutboxEvent[] {
  const seen = new Set<string>();
  const events: NotificationOutboxEvent[] = [];
  for (const recipient of input.recipients) {
    if (recipient === input.actorId) continue; // self-notification suppression (FR-017)
    if (seen.has(recipient)) continue;
    seen.add(recipient);
    events.push({
      workspaceId: input.workspaceId,
      recipientId: recipient,
      actorId: input.actorId,
      targetId: input.targetId,
      reason: 'follow',
      dedupKey: `follow:${input.activityId}:${recipient}`,
      payload: { targetId: input.targetId, activityKind: input.activityKind, activityId: input.activityId },
    });
  }
  return events;
}
