import type { Pool, Queryable } from '@repo/novaflow-database';

/**
 * A durable notification outbox (050 FR-008, constitution durable-state requirement). Collaboration
 * activity (a resolved @mention, follower fan-out) produces events that are enqueued HERE; the Epic 051
 * engine drains them and runs `decide()` + transport. This epic owns idempotent enqueue, not delivery.
 *
 * Idempotency (Art. VI, SC-002): every event carries a stable `dedupKey`. A retried enqueue of the same
 * logical event (e.g. "mention of B on comment C") inserts exactly once — the second enqueue is a no-op.
 * The store reports whether the row was newly inserted so the caller can keep an accurate "events
 * enqueued" metric and avoid double-counting under retry.
 */
export interface NotificationOutboxEvent {
  workspaceId: string;
  recipientId: string;
  /** The actor whose action triggered the event; null for system events. Used for self-suppression. */
  actorId?: string | null;
  targetId: string;
  /** Why the recipient is being notified: 'mention' | 'follow'. */
  reason: string;
  /** Stable idempotency key; the same logical event always produces the same key (Art. VI). */
  dedupKey: string;
  payload?: Record<string, unknown>;
}

export interface EnqueueResult {
  /** True when this call actually inserted the row; false when the dedup key already existed. */
  inserted: boolean;
  id: string;
}

/** The outbox port (Art. X). The route layer depends on this, never on the concrete adapter. */
export interface NotificationOutbox {
  enqueue(event: NotificationOutboxEvent, executor?: Queryable): Promise<EnqueueResult>;
}

/**
 * Postgres-backed outbox adapter over the `notification_outbox` table (migration 0012). `enqueue` is
 * idempotent on `(workspace_id, dedup_key)`: `ON CONFLICT DO NOTHING` collapses a retried event to the
 * single existing row, and the `inserted` flag distinguishes a first insert from a replay.
 */
export class PgNotificationOutbox implements NotificationOutbox {
  constructor(private readonly pool: Pool) {}

  async enqueue(event: NotificationOutboxEvent, executor?: Queryable): Promise<EnqueueResult> {
    const exec = executor ?? this.pool;
    const inserted = await exec.query<{ id: string }>(
      `INSERT INTO notification_outbox (workspace_id, recipient_id, actor_id, target_id, reason, dedup_key, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
       ON CONFLICT (workspace_id, dedup_key) DO NOTHING
       RETURNING id`,
      [
        event.workspaceId,
        event.recipientId,
        event.actorId ?? null,
        event.targetId,
        event.reason,
        event.dedupKey,
        JSON.stringify(event.payload ?? {}),
      ],
    );
    if ((inserted.rowCount ?? 0) > 0) {
      return { inserted: true, id: inserted.rows[0]!.id };
    }
    const existing = await exec.query<{ id: string }>(
      `SELECT id FROM notification_outbox WHERE workspace_id=$1 AND dedup_key=$2`,
      [event.workspaceId, event.dedupKey],
    );
    return { inserted: false, id: existing.rows[0]!.id };
  }
}
