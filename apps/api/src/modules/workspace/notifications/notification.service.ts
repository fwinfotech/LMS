import {
  type ActivityEvent,
  type Channel,
  decide,
  type Decision,
  produce,
  type ProducedNotification,
  toNotificationEvent,
  type UserRules,
} from '@repo/notifications';
import type { Pool, Queryable } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

import type {
  NotificationRow,
  PersistNotificationInput,
  PgNotificationRepository,
  PreferencesRow,
  UpdatePreferencesInput,
} from './notification.repository';

/**
 * 051 notification service (T016/T021/T031, Principle X). The application orchestrator:
 *   produce()  →  load recipient prefs as UserRules  →  decide()  →  persist (action + scheduledFor +
 *   full reasons[] trace), all keyed to the request principal.
 *
 * It REUSES the engine (`decide()`) untouched (FR-007) — it never re-implements routing. Read/mark
 * operations (list, unread-count, mark-read, mark-all-read) are all scoped to the principal. The
 * producer's natural event key is the idempotency key (FR-004): the route's Idempotency-Key hook plus
 * the repository's dedup backstop give exactly-once production (INV-051-B).
 */

/**
 * Async read-permission gate (FR-003). Resolved server-side per (recipient, source) before routing so
 * the sync producer predicate is built from a pre-fetched readable set. Returns the subset of
 * `recipientIds` who can read `sourceId` in `workspaceId`.
 */
export type ResolveReadable = (
  workspaceId: string,
  sourceId: string,
  recipientIds: readonly string[],
) => Promise<Set<string>>;

export interface NotificationServiceDeps {
  pool: Pool;
  repo: PgNotificationRepository;
  /** Read-permission gate (FR-003); the route supplies a principal-aware async resolver. */
  resolveReadable: ResolveReadable;
  clock?: Clock;
  /** Structured-log sink (FR-029); defaults to a no-op so tests stay quiet. */
  log?: (fields: Record<string, unknown>, msg: string) => void;
  /**
   * Append-only audit reconciliation (FR-030, Principle V note). Read-state changes that represent
   * meaningful workspace activity are reconciled with the audit ledger — never by rewriting history.
   * Best-effort: a failure here never affects the read/mark response. No-op by default.
   */
  audit?: (entry: { workspaceId: string; action: string; target: string }) => Promise<void>;
}

/** The result of producing + routing one activity event. */
export interface ProduceResult {
  produced: number;
  persisted: NotificationRow[];
}

/** Map a persisted preferences row to the engine's UserRules shape. */
export function prefsToUserRules(prefs: PreferencesRow): UserRules {
  const quietHours =
    prefs.quietStartHour != null && prefs.quietEndHour != null
      ? { startHour: prefs.quietStartHour, endHour: prefs.quietEndHour }
      : null;
  const digest = prefs.digestHour != null ? { atHour: prefs.digestHour } : null;
  return { quietHours, digest, urgentBypass: prefs.urgentBypass };
}

/** Resolve the recipient's default channel for an event category from their preferences. */
export function channelForCategory(prefs: PreferencesRow, kind: string): Channel {
  const selected = prefs.categoryChannels[kind];
  if (selected && selected.length > 0) return selected[0]!;
  return 'in_app';
}

export class NotificationService {
  private readonly pool: Pool;
  private readonly repo: PgNotificationRepository;
  private readonly resolveReadable: ResolveReadable;
  private readonly clock: Clock;
  private readonly log: (fields: Record<string, unknown>, msg: string) => void;
  private readonly audit: (entry: { workspaceId: string; action: string; target: string }) => Promise<void>;

  constructor(deps: NotificationServiceDeps) {
    this.pool = deps.pool;
    this.repo = deps.repo;
    this.resolveReadable = deps.resolveReadable;
    this.clock = deps.clock ?? systemClock;
    this.log = deps.log ?? (() => undefined);
    this.audit = deps.audit ?? (() => Promise.resolve());
  }

  /**
   * Produce + route + persist notifications for one activity event (FR-001..007). For each ELIGIBLE
   * recipient the engine's full decision (action, channel, scheduledFor, reasons[]) is persisted
   * verbatim — the service never mutates or re-implements `decide()`. Runs in one transaction so the
   * fan-out is atomic. Returns the produced count + persisted rows.
   */
  async produceAndRoute(event: ActivityEvent): Promise<ProduceResult> {
    // Resolve read-permission for the candidate set up-front (async), then run the PURE producer with a
    // sync predicate built from that readable set — so the no-leak gate (FR-003, INV-051-A) is applied
    // inside produce() and an unreadable recipient is never persisted.
    const readable = await this.resolveReadable(event.workspaceId, event.sourceId, event.candidates);
    const produced = produce(event, (recipientId) => readable.has(recipientId));
    if (produced.length === 0) {
      this.log({ workspaceId: event.workspaceId, kind: event.kind, produced: 0 }, 'notifications.produced');
      return { produced: 0, persisted: [] };
    }

    const now = this.clock.now();
    const persisted = await withTransaction(this.pool, async (client) => {
      const rows: NotificationRow[] = [];
      for (const p of produced) {
        const row = await this.persistOne(client, p, now);
        rows.push(row);
      }
      return rows;
    });

    this.log(
      { workspaceId: event.workspaceId, kind: event.kind, produced: produced.length, persisted: persisted.length },
      'notifications.produced',
    );
    return { produced: produced.length, persisted };
  }

  /**
   * Follower fan-out for a node change (US5, T047, FR-001/002/013). Resolves the node's subscribers via
   * inbound `subscribed_to` edges (owned by Epic 050), excludes the actor, and feeds them through the
   * producer as a `follow`-kind event. A subscriber who has muted this node (an empty channel list for
   * the per-node category) routes to no channel — but the no-leak/exclusion rules still apply. Returns
   * the produce result.
   */
  async produceNodeChange(input: {
    workspaceId: string;
    actorId: string;
    nodeId: string;
    sourceChange: string;
    at: string;
    summary: string;
    importance?: 'low' | 'normal' | 'high' | 'urgent';
  }): Promise<ProduceResult> {
    const subscribers = await this.repo.subscribersOf(input.workspaceId, input.nodeId);
    return this.produceAndRoute({
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      kind: 'follow',
      sourceId: input.nodeId,
      sourceChange: input.sourceChange,
      candidates: subscribers,
      at: input.at,
      ...(input.importance ? { importance: input.importance } : {}),
      summary: input.summary,
    });
  }

  /** Route + persist a single produced notification through the engine (used by produceAndRoute). */
  private async persistOne(client: Queryable, p: ProducedNotification, now: Date): Promise<NotificationRow> {
    const prefs = await this.repo.getPreferences(p.workspaceId, p.recipientId);
    const rules = prefsToUserRules(prefs);
    const channel = channelForCategory(prefs, p.kind);
    const event = toNotificationEvent(p, channel);
    const decision: Decision = decide(event, rules, now);

    const input: PersistNotificationInput = {
      workspaceId: p.workspaceId,
      recipientId: p.recipientId,
      actorId: p.actorId,
      kind: p.kind,
      importance: p.importance,
      channel,
      summary: p.summary,
      sourceId: p.sourceId,
      dedupKey: p.dedupKey,
      decision,
    };
    const { row } = await this.repo.persist(input, client);
    return row;
  }

  // --- read/mark operations (all keyed to the request principal) ---

  list(
    workspaceId: string,
    recipientId: string,
    opts: { unreadOnly?: boolean; limit: number; offset: number },
  ): Promise<NotificationRow[]> {
    return this.repo.list(workspaceId, recipientId, opts);
  }

  unreadCount(workspaceId: string, recipientId: string): Promise<number> {
    return this.repo.unreadCount(workspaceId, recipientId);
  }

  /**
   * Mark one notification read (FR-020). Marking an ALREADY-read notification is a no-op (edge case);
   * the unread count never drops below zero because the count is derived (status<>'read'), not a
   * decrement. Returns the notification, or null when it does not exist / is not the recipient's.
   */
  async markRead(workspaceId: string, recipientId: string, id: string): Promise<NotificationRow | null> {
    const existing = await this.repo.findForRecipient(workspaceId, recipientId, id);
    if (!existing) return null;
    if (existing.status === 'read') return existing; // idempotent no-op
    await this.repo.setStatus(workspaceId, recipientId, id, 'read');
    // Reconcile the read-state change with the append-only audit (best-effort, FR-030).
    await this.audit({ workspaceId, action: 'notification.read', target: id }).catch(() => undefined);
    return { ...existing, status: 'read' };
  }

  async markAllRead(workspaceId: string, recipientId: string): Promise<number> {
    const changed = await this.repo.markAllRead(workspaceId, recipientId);
    if (changed > 0) {
      await this.audit({ workspaceId, action: 'notification.read_all', target: recipientId }).catch(() => undefined);
    }
    return changed;
  }

  // --- preferences ---

  getPreferences(workspaceId: string, accountId: string): Promise<PreferencesRow> {
    return this.repo.getPreferences(workspaceId, accountId);
  }

  updatePreferences(
    workspaceId: string,
    accountId: string,
    patch: UpdatePreferencesInput,
  ): Promise<PreferencesRow> {
    return this.repo.updatePreferences(workspaceId, accountId, patch);
  }
}
