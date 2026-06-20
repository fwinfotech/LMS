import type { Pool, Queryable } from '@novaflow/database';
import type { GraphService } from '@novaflow/graph-core';
import type { Channel, Decision, Importance } from '@novaflow/notifications';

/**
 * 051 notification repository (T015, Principle X — the only place SQL touches the notification store).
 *
 * A Notification is a graph NODE (`type='notification'`) linked to its subject by a `notified_about`
 * edge; the routing trace + recipient/actor refs ride node properties. Preferences + the delivery
 * ledger are durable relational tables (migration 0014). EVERY method filters on the principal's
 * `workspaceId` (Art. II) — the repository never reads or writes across workspaces.
 *
 * The repository is infrastructure: it persists what the service decides and exposes the
 * workspace-scoped due-query the worker polls. It contains no routing or eligibility logic.
 */

export type NotificationStatus = 'pending' | 'sent' | 'read' | 'failed';

/** A notification as read back from the store (the inbox row shape). */
export interface NotificationRow {
  id: string;
  workspaceId: string;
  recipientId: string;
  actorId: string | null;
  kind: string;
  importance: Importance;
  channel: Channel;
  status: NotificationStatus;
  action: Decision['action'] | null;
  scheduledFor: string | null;
  reasons: string[];
  summary: string;
  sourceId: string | null;
  dedupKey: string | null;
  created: string;
  updated: string;
}

/** What the service hands the repository to persist one routed notification. */
export interface PersistNotificationInput {
  workspaceId: string;
  recipientId: string;
  actorId: string;
  kind: string;
  importance: Importance;
  channel: Channel;
  summary: string;
  sourceId: string;
  dedupKey: string;
  decision: Decision;
}

/** Per-recipient preferences (the UserRules source + per-category channel selection). */
export interface PreferencesRow {
  workspaceId: string;
  accountId: string;
  quietStartHour: number | null;
  quietEndHour: number | null;
  digestHour: number | null;
  urgentBypass: boolean;
  categoryChannels: Record<string, Channel[]>;
}

export interface UpdatePreferencesInput {
  quietStartHour?: number | null;
  quietEndHour?: number | null;
  digestHour?: number | null;
  urgentBypass?: boolean;
  categoryChannels?: Record<string, Channel[]>;
}

const DEFAULT_PREFS = (workspaceId: string, accountId: string): PreferencesRow => ({
  workspaceId,
  accountId,
  quietStartHour: null,
  quietEndHour: null,
  digestHour: null,
  urgentBypass: true,
  categoryChannels: {},
});

interface NodeRowShape {
  id: string;
  workspace_id: string;
  properties: Record<string, unknown>;
  created: string;
  updated: string;
}

function toNotificationRow(r: NodeRowShape): NotificationRow {
  const p = r.properties ?? {};
  const reasons = Array.isArray(p['reasons']) ? (p['reasons'] as string[]) : [];
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    recipientId: String(p['recipientId'] ?? ''),
    actorId: (p['actorId'] as string | undefined) ?? null,
    kind: String(p['kind'] ?? ''),
    importance: (p['importance'] as Importance) ?? 'normal',
    channel: (p['channel'] as Channel) ?? 'in_app',
    status: (p['status'] as NotificationStatus) ?? 'pending',
    action: (p['action'] as Decision['action'] | undefined) ?? null,
    scheduledFor: (p['scheduledFor'] as string | undefined) ?? null,
    reasons,
    summary: String(p['summary'] ?? ''),
    sourceId: (p['sourceId'] as string | undefined) ?? null,
    dedupKey: (p['dedupKey'] as string | undefined) ?? null,
    created: r.created,
    updated: r.updated,
  };
}

export class PgNotificationRepository {
  constructor(
    private readonly pool: Pool,
    private readonly graph: GraphService,
  ) {}

  /**
   * Persist one routed notification as a graph node + `notified_about` edge to its subject, inside the
   * caller's transaction. Idempotent on the natural dedup key: if a live notification node already
   * exists for (workspace, recipient, dedupKey) the existing row is returned and NO duplicate is made
   * (FR-004, INV-051-B). The producer-level dedup (idempotency_keys) is the primary guard; this is the
   * durable backstop so a producer running outside the idempotency hook still cannot duplicate.
   */
  async persist(input: PersistNotificationInput, exec?: Queryable): Promise<{ row: NotificationRow; inserted: boolean }> {
    const client = exec ?? this.pool;
    const existing = await client.query<NodeRowShape>(
      `SELECT id, workspace_id, properties, created, updated FROM nodes
       WHERE workspace_id=$1 AND type='notification' AND deleted IS NULL
         AND properties->>'recipientId'=$2 AND properties->>'dedupKey'=$3
       LIMIT 1`,
      [input.workspaceId, input.recipientId, input.dedupKey],
    );
    if (existing.rows[0]) {
      return { row: toNotificationRow(existing.rows[0]), inserted: false };
    }

    const status: NotificationStatus = 'pending';
    const node = await this.graph.createNode(
      {
        workspaceId: input.workspaceId,
        type: 'notification',
        createdBy: input.actorId,
        properties: {
          recipientId: input.recipientId,
          actorId: input.actorId,
          kind: input.kind,
          importance: input.importance,
          channel: input.decision.channel,
          status,
          action: input.decision.action,
          scheduledFor: input.decision.at,
          reasons: input.decision.reasons,
          summary: input.summary,
          sourceId: input.sourceId,
          dedupKey: input.dedupKey,
        },
      },
      client,
    );
    // Link the notification to its subject (notified_about edge), inside the SAME transaction. A raw
    // insert is used rather than graph.linkNodes because the latter re-checks endpoint existence on the
    // POOL (outside this tx), where the just-created notification node is not yet visible. The node
    // create above already validated the node; the source-node existence is the caller's contract.
    await client.query(
      `INSERT INTO edges (id, workspace_id, from_id, to_id, type, properties)
       VALUES (gen_random_uuid(), $1, $2, $3, 'notified_about', '{}'::jsonb)`,
      [input.workspaceId, node.id, input.sourceId],
    );
    const row = await client.query<NodeRowShape>(
      `SELECT id, workspace_id, properties, created, updated FROM nodes WHERE id=$1`,
      [node.id],
    );
    return { row: toNotificationRow(row.rows[0]!), inserted: true };
  }

  /** List a recipient's own notifications, newest-first, optionally unread-only, paginated. */
  async list(
    workspaceId: string,
    recipientId: string,
    opts: { unreadOnly?: boolean; limit: number; offset: number },
  ): Promise<NotificationRow[]> {
    const params: unknown[] = [workspaceId, recipientId];
    let where = `workspace_id=$1 AND type='notification' AND deleted IS NULL AND properties->>'recipientId'=$2`;
    if (opts.unreadOnly) where += ` AND properties->>'status' <> 'read'`;
    params.push(opts.limit, opts.offset);
    const { rows } = await this.pool.query<NodeRowShape>(
      `SELECT id, workspace_id, properties, created, updated FROM nodes
       WHERE ${where} ORDER BY created DESC LIMIT $3 OFFSET $4`,
      params,
    );
    return rows.map(toNotificationRow);
  }

  /** The recipient's unread count (status <> 'read'), workspace-scoped. Never negative. */
  async unreadCount(workspaceId: string, recipientId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM nodes
       WHERE workspace_id=$1 AND type='notification' AND deleted IS NULL
         AND properties->>'recipientId'=$2 AND properties->>'status' <> 'read'`,
      [workspaceId, recipientId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** Load one notification addressed to a recipient, workspace-scoped; null if absent/not theirs. */
  async findForRecipient(workspaceId: string, recipientId: string, id: string): Promise<NotificationRow | null> {
    const { rows } = await this.pool.query<NodeRowShape>(
      `SELECT id, workspace_id, properties, created, updated FROM nodes
       WHERE id=$1 AND workspace_id=$2 AND type='notification' AND deleted IS NULL
         AND properties->>'recipientId'=$3`,
      [id, workspaceId, recipientId],
    );
    return rows[0] ? toNotificationRow(rows[0]) : null;
  }

  /** Set a notification's status (idempotent jsonb merge). Workspace + recipient scoped. */
  async setStatus(
    workspaceId: string,
    recipientId: string,
    id: string,
    status: NotificationStatus,
    exec?: Queryable,
  ): Promise<void> {
    const client = exec ?? this.pool;
    await client.query(
      `UPDATE nodes
       SET properties = properties || jsonb_build_object('status', $4::text), updated = now()
       WHERE id=$1 AND workspace_id=$2 AND type='notification' AND deleted IS NULL
         AND properties->>'recipientId'=$3`,
      [id, workspaceId, recipientId, status],
    );
  }

  /** Mark all of a recipient's unread notifications read (workspace-scoped). Returns rows changed. */
  async markAllRead(workspaceId: string, recipientId: string, exec?: Queryable): Promise<number> {
    const client = exec ?? this.pool;
    const res = await client.query(
      `UPDATE nodes
       SET properties = properties || '{"status":"read"}'::jsonb, updated = now()
       WHERE workspace_id=$1 AND type='notification' AND deleted IS NULL
         AND properties->>'recipientId'=$2 AND properties->>'status' <> 'read'`,
      [workspaceId, recipientId],
    );
    return res.rowCount ?? 0;
  }

  /**
   * Workspace-scoped due-notification query the worker polls: pending notifications whose action is
   * `deliver` now, OR `defer`/`batch` whose `scheduledFor` ≤ `now`. Newest-scheduled last so a digest
   * fold is chronological. The partial index `notifications_due_poll_idx` backs this scan (SC-002).
   */
  async due(workspaceId: string, now: Date, limit = 500): Promise<NotificationRow[]> {
    const { rows } = await this.pool.query<NodeRowShape>(
      `SELECT id, workspace_id, properties, created, updated FROM nodes
       WHERE workspace_id=$1 AND type='notification' AND deleted IS NULL
         AND properties->>'status' = 'pending'
         AND (properties->>'scheduledFor')::timestamptz <= $2
       ORDER BY (properties->>'scheduledFor')::timestamptz ASC
       LIMIT $3`,
      [workspaceId, now.toISOString(), limit],
    );
    return rows.map(toNotificationRow);
  }

  /** All workspace ids that currently have at least one due notification (worker fan-out). */
  async workspacesWithDue(now: Date): Promise<string[]> {
    const { rows } = await this.pool.query<{ workspace_id: string }>(
      `SELECT DISTINCT workspace_id FROM nodes
       WHERE type='notification' AND deleted IS NULL AND properties->>'status'='pending'
         AND (properties->>'scheduledFor')::timestamptz <= $1`,
      [now.toISOString()],
    );
    return rows.map((r) => r.workspace_id);
  }

  // --- delivery ledger (exactly-once per notification per channel, bounded retry) ---

  /**
   * Atomically CLAIM a delivery attempt for (notificationId, channel): inserts the ledger row on first
   * attempt or increments attempt_count, returning the new attempt number and whether it was already
   * terminally sent. A row already `sent` is reported so the worker skips it (no duplicate send,
   * INV-051-B). Returns null when the attempt budget is already exhausted.
   */
  async claimDelivery(
    workspaceId: string,
    notificationId: string,
    channel: Channel,
    maxAttempts: number,
    exec?: Queryable,
  ): Promise<{ attempt: number; alreadySent: boolean } | null> {
    const client = exec ?? this.pool;
    const { rows } = await client.query<{ status: string; attempt_count: number }>(
      `INSERT INTO notification_deliveries (notification_id, channel, workspace_id, status, attempt_count)
       VALUES ($1,$2,$3,'pending',1)
       ON CONFLICT (notification_id, channel) DO UPDATE
         SET attempt_count = notification_deliveries.attempt_count + 1, updated_at = now()
       RETURNING status, attempt_count`,
      [notificationId, channel, workspaceId],
    );
    const row = rows[0]!;
    if (row.status === 'sent') return { attempt: row.attempt_count, alreadySent: true };
    if (row.attempt_count > maxAttempts) return null;
    return { attempt: row.attempt_count, alreadySent: false };
  }

  async markDelivered(notificationId: string, channel: Channel, exec?: Queryable): Promise<void> {
    const client = exec ?? this.pool;
    await client.query(
      `UPDATE notification_deliveries SET status='sent', last_error=NULL, updated_at=now()
       WHERE notification_id=$1 AND channel=$2`,
      [notificationId, channel],
    );
  }

  async markDeliveryError(notificationId: string, channel: Channel, error: string, exec?: Queryable): Promise<void> {
    const client = exec ?? this.pool;
    await client.query(
      `UPDATE notification_deliveries SET last_error=$3, updated_at=now()
       WHERE notification_id=$1 AND channel=$2`,
      [notificationId, channel, error],
    );
  }

  async markDeliveryFailed(notificationId: string, channel: Channel, error: string, exec?: Queryable): Promise<void> {
    const client = exec ?? this.pool;
    await client.query(
      `UPDATE notification_deliveries SET status='failed', last_error=$3, updated_at=now()
       WHERE notification_id=$1 AND channel=$2`,
      [notificationId, channel, error],
    );
  }

  // --- preferences ---

  /** Read a recipient's preferences, or workspace-scoped defaults when none are persisted. */
  async getPreferences(workspaceId: string, accountId: string): Promise<PreferencesRow> {
    const { rows } = await this.pool.query<{
      quiet_start_hour: number | null;
      quiet_end_hour: number | null;
      digest_hour: number | null;
      urgent_bypass: boolean;
      category_channels: Record<string, Channel[]>;
    }>(
      `SELECT quiet_start_hour, quiet_end_hour, digest_hour, urgent_bypass, category_channels
       FROM notification_preferences WHERE workspace_id=$1 AND account_id=$2`,
      [workspaceId, accountId],
    );
    const r = rows[0];
    if (!r) return DEFAULT_PREFS(workspaceId, accountId);
    return {
      workspaceId,
      accountId,
      quietStartHour: r.quiet_start_hour,
      quietEndHour: r.quiet_end_hour,
      digestHour: r.digest_hour,
      urgentBypass: r.urgent_bypass,
      categoryChannels: r.category_channels ?? {},
    };
  }

  /** Upsert a recipient's preferences (PATCH semantics — only provided fields change). */
  async updatePreferences(
    workspaceId: string,
    accountId: string,
    patch: UpdatePreferencesInput,
  ): Promise<PreferencesRow> {
    const current = await this.getPreferences(workspaceId, accountId);
    const next: PreferencesRow = {
      ...current,
      ...(patch.quietStartHour !== undefined ? { quietStartHour: patch.quietStartHour } : {}),
      ...(patch.quietEndHour !== undefined ? { quietEndHour: patch.quietEndHour } : {}),
      ...(patch.digestHour !== undefined ? { digestHour: patch.digestHour } : {}),
      ...(patch.urgentBypass !== undefined ? { urgentBypass: patch.urgentBypass } : {}),
      ...(patch.categoryChannels !== undefined ? { categoryChannels: patch.categoryChannels } : {}),
    };
    await this.pool.query(
      `INSERT INTO notification_preferences
         (workspace_id, account_id, quiet_start_hour, quiet_end_hour, digest_hour, urgent_bypass, category_channels, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb, now())
       ON CONFLICT (workspace_id, account_id) DO UPDATE SET
         quiet_start_hour=EXCLUDED.quiet_start_hour,
         quiet_end_hour=EXCLUDED.quiet_end_hour,
         digest_hour=EXCLUDED.digest_hour,
         urgent_bypass=EXCLUDED.urgent_bypass,
         category_channels=EXCLUDED.category_channels,
         updated_at=now()`,
      [
        workspaceId,
        accountId,
        next.quietStartHour,
        next.quietEndHour,
        next.digestHour,
        next.urgentBypass,
        JSON.stringify(next.categoryChannels),
      ],
    );
    return next;
  }

  // --- follower resolution (Epic-050 subscribed_to edges; consumed, not owned, here) ---

  /**
   * Resolve the subscribers of a node via INBOUND `subscribed_to` edges (FR-013). The follower is an
   * ACCOUNT id carried in the edge's `actor` property (the 050 self-edge pattern); the edge is live
   * (deleted IS NULL) so an unfollow stops notifications. Workspace-scoped.
   */
  async subscribersOf(workspaceId: string, nodeId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ actor: string }>(
      `SELECT DISTINCT properties->>'actor' AS actor FROM edges
       WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND deleted IS NULL
         AND properties->>'actor' IS NOT NULL`,
      [workspaceId, nodeId],
    );
    return rows.map((r) => r.actor);
  }

  /** True when an account is still a member of the workspace (so a removed member is not delivered to). */
  async isMember(workspaceId: string, accountId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM workspace_members WHERE workspace_id=$1 AND account_id::text=$2`,
      [workspaceId, accountId],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  /** True when an account currently follows a node (a live subscribed_to edge exists). */
  async isFollowing(workspaceId: string, accountId: string, nodeId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*)::int AS n FROM edges
       WHERE workspace_id=$1 AND to_id=$2 AND type='subscribed_to' AND deleted IS NULL
         AND properties->>'actor'=$3`,
      [workspaceId, nodeId, accountId],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }
}
