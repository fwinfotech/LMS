import type { Channel, Importance, NotificationEvent } from './rules';

/**
 * 051 producer (FR-001..005, Principle X). A PURE function that turns a single graph-activity event
 * into per-recipient {@link ProducedNotification}s, ready to be routed by `decide()` and persisted.
 *
 * It owns three concerns and NOTHING about infrastructure:
 *   1. candidate resolution per source kind (mention → mentioned ids; assignment → assignee ids;
 *      follower-change → subscriber ids);
 *   2. eligibility — EXCLUDE the actor (never self-notify, FR-002) and exclude any candidate who
 *      cannot read the source node (FR-003, decided by the injected {@link canReadNode} predicate);
 *   3. a stable NATURAL EVENT KEY per recipient (actor + subject + kind + source-change + recipient),
 *      so producing the same logical event twice yields one notification per recipient (FR-004).
 *
 * Permission and workspace are facts the caller supplies; the producer never reaches into a DB. This
 * keeps it framework-agnostic and lets the no-leak invariant (INV-051-A) test it with a stubbed
 * `canReadNode`.
 */

/** The v1 event sources that feed the producer (FR-001). */
export type SourceKind = 'mention' | 'assignment' | 'follow';

/** A single graph-activity event observed by the server, before fan-out. */
export interface ActivityEvent {
  /** The recipient's-and-everyone's tenant. Every produced notification carries THIS id (Art. II). */
  workspaceId: string;
  /** Who performed the action. Excluded from being notified about their own action (FR-002). */
  actorId: string;
  /** What kind of activity this is — selects the candidate-resolution strategy. */
  kind: SourceKind;
  /** The subject node the event is about (a comment, task, doc, …). */
  sourceId: string;
  /**
   * A stable identifier for the SOURCE CHANGE that triggered this event (e.g. the comment id for a
   * mention, the assignment edge id, the follow edge id, or a content version). Folded into the
   * natural key so two DIFFERENT changes to the same subject are two events, but a RETRY of the same
   * change is one (FR-004).
   */
  sourceChange: string;
  /** Candidate recipients for this source kind (already resolved by the caller from the graph). */
  candidates: readonly string[];
  /** Importance/category that maps to the engine's importance levels (defaults to 'normal'). */
  importance?: Importance;
  /** When the activity happened (UTC ISO). Routing math is UTC, inherited from the engine. */
  at: string;
  /** A human-readable summary carried onto each notification (FR-005). */
  summary: string;
}

/** A notification the producer has decided to create for ONE eligible recipient (pre-routing). */
export interface ProducedNotification {
  /** Always the event's workspace — the recipient's own tenant (INV-051-A clause c). */
  workspaceId: string;
  recipientId: string;
  actorId: string;
  kind: SourceKind;
  importance: Importance;
  sourceId: string;
  /** UTC ISO timestamp of the source activity. */
  at: string;
  summary: string;
  /** Stable per-recipient natural key for idempotent production (FR-004, INV-051-B). */
  dedupKey: string;
}

/** Read-permission predicate (FR-003). Injected so the producer stays pure + testable. */
export type CanReadNode = (recipientId: string, sourceId: string) => boolean;

/** Build the per-recipient natural event key (FR-004). Deterministic + collision-resistant. */
export function eventKey(event: Pick<ActivityEvent, 'actorId' | 'sourceId' | 'kind' | 'sourceChange'>, recipientId: string): string {
  // Pipe-join the natural-key fields; each field is escaped so a literal pipe cannot forge a collision.
  const esc = (s: string) => s.replace(/\|/g, '%7C');
  return ['notify', event.kind, event.actorId, event.sourceId, event.sourceChange, recipientId].map(esc).join('|');
}

/**
 * Produce per-recipient notifications for one activity event (FR-001..005).
 *
 * @param event the activity event with its candidate recipients.
 * @param canReadNode read-permission gate (FR-003); a candidate who cannot read the source is dropped.
 * @returns one {@link ProducedNotification} per ELIGIBLE, DISTINCT recipient — never the actor, never an
 *   unreadable recipient, always in the event's workspace. Deterministic order (candidate order, deduped).
 */
export function produce(event: ActivityEvent, canReadNode: CanReadNode): ProducedNotification[] {
  const importance: Importance = event.importance ?? 'normal';
  const out: ProducedNotification[] = [];
  const seen = new Set<string>();

  for (const recipientId of event.candidates) {
    // Set-like dedup across the candidate list (a mention storm / double-subscribe yields one) (FR-004).
    if (seen.has(recipientId)) continue;
    // Self-notify exclusion (FR-002): an event whose only candidate is the actor produces nothing.
    if (recipientId === event.actorId) continue;
    // No-leak gate (FR-003, INV-051-A clause b): drop a recipient who cannot read the source node.
    if (!canReadNode(recipientId, event.sourceId)) continue;
    seen.add(recipientId);

    out.push({
      workspaceId: event.workspaceId,
      recipientId,
      actorId: event.actorId,
      kind: event.kind,
      importance,
      sourceId: event.sourceId,
      at: event.at,
      summary: event.summary,
      dedupKey: eventKey(event, recipientId),
    });
  }
  return out;
}

/**
 * Lift a {@link ProducedNotification} into the engine's {@link NotificationEvent} shape so `decide()`
 * can route it. The producer chooses no channel itself — routing/preferences own channel selection —
 * so the caller passes the recipient's resolved default channel.
 */
export function toNotificationEvent(p: ProducedNotification, channel: Channel): NotificationEvent {
  return { id: p.dedupKey, importance: p.importance, channel, at: p.at };
}
