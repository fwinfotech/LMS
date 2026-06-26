import { combineDigest, type DeliveryRequest, type DigestItem, TransportRegistry } from '@repo/notifications';
import { type Clock, systemClock } from '@repo/novaflow-shared-kernel';

import type { NotificationRow, PgNotificationRepository } from './notification.repository';

/**
 * 051 delivery worker (T032/T033, FR-014/017/018; SC-002/004/007). A poller over the durable store: it
 * scans for DUE notifications (action `deliver` now, or `defer`/`batch` whose `scheduledFor` has arrived),
 * dispatches each via the TransportRegistry (a port — no concrete transport here), and:
 *   - combines a recipient's `batch` items into ONE digest delivery (one email, not one each);
 *   - claims each delivery on the per-(notification, channel) key so a retry never double-sends
 *     (INV-051-B), with a bounded attempt budget;
 *   - on exhaustion marks the notification `failed` but LEAVES it visible in the inbox (signal never
 *     silently lost, FR-018).
 *
 * Survives restart with no loss (durable store); a second instance reading the same store sees the same
 * due state (SC-008) because all state is in Postgres. Ported verbatim from the Fastify sync-server; the
 * interval is now driven by NotificationDeliveryWorker (env-guarded), not this class's own start().
 */

export interface WorkerDeps {
  repo: PgNotificationRepository;
  registry: TransportRegistry;
  clock?: Clock;
  /** Bounded retry budget per (notification, channel). */
  maxAttempts?: number;
  log?: (fields: Record<string, unknown>, msg: string) => void;
}

export interface RunResult {
  delivered: number;
  failed: number;
  digests: number;
}

export class NotificationWorker {
  private readonly repo: PgNotificationRepository;
  private readonly registry: TransportRegistry;
  private readonly clock: Clock;
  private readonly maxAttempts: number;
  private readonly log: (fields: Record<string, unknown>, msg: string) => void;
  private timer: NodeJS.Timeout | undefined;

  constructor(deps: WorkerDeps) {
    this.repo = deps.repo;
    this.registry = deps.registry;
    this.clock = deps.clock ?? systemClock;
    this.maxAttempts = deps.maxAttempts ?? 5;
    this.log = deps.log ?? (() => undefined);
  }

  /** Run one polling pass across every workspace with due notifications. Returns aggregate counts. */
  async runOnce(): Promise<RunResult> {
    const now = this.clock.now();
    const workspaces = await this.repo.workspacesWithDue(now);
    const total: RunResult = { delivered: 0, failed: 0, digests: 0 };
    for (const ws of workspaces) {
      const r = await this.runWorkspace(ws, now);
      total.delivered += r.delivered;
      total.failed += r.failed;
      total.digests += r.digests;
    }
    return total;
  }

  /** Deliver all due notifications for one workspace, batching `batch`-action items per recipient. */
  async runWorkspace(workspaceId: string, now: Date): Promise<RunResult> {
    const due = await this.repo.due(workspaceId, now);
    const result: RunResult = { delivered: 0, failed: 0, digests: 0 };

    // Split into immediate (deliver/defer → one delivery each) vs batched (digest per recipient+channel).
    const immediate: NotificationRow[] = [];
    const batched = new Map<string, NotificationRow[]>(); // key: recipient::channel
    for (const n of due) {
      if (n.action === 'batch') {
        const key = `${n.recipientId}::${n.channel}`;
        const list = batched.get(key) ?? [];
        list.push(n);
        batched.set(key, list);
      } else {
        immediate.push(n);
      }
    }

    for (const n of immediate) {
      const outcome = await this.deliverOne(n);
      if (outcome === 'delivered') result.delivered += 1;
      else if (outcome === 'failed') result.failed += 1;
    }

    for (const list of batched.values()) {
      const r = await this.deliverDigest(workspaceId, list);
      result.delivered += r.delivered;
      result.failed += r.failed;
      result.digests += r.digests;
    }

    this.log({ workspaceId, ...result }, 'notifications.worker.pass');
    return result;
  }

  /** Deliver one notification on its channel, claim-keyed + bounded-retry. */
  private async deliverOne(n: NotificationRow): Promise<'delivered' | 'failed' | 'skipped'> {
    // A recipient removed from the workspace is not delivered to: their pending deferred/batched items
    // are left untouched (edge case "Recipient removed from workspace", T052).
    if (!(await this.repo.isMember(n.workspaceId, n.recipientId))) return 'skipped';
    const claim = await this.repo.claimDelivery(n.workspaceId, n.id, n.channel, this.maxAttempts);
    if (claim === null) {
      // Budget exhausted before this attempt — mark failed, keep visible.
      await this.repo.markDeliveryFailed(n.id, n.channel, 'retry budget exhausted');
      await this.repo.setStatus(n.workspaceId, n.recipientId, n.id, 'failed');
      return 'failed';
    }
    if (claim.alreadySent) {
      // Reconcile the node status if a prior send already happened (idempotent).
      await this.repo.setStatus(n.workspaceId, n.recipientId, n.id, 'sent');
      return 'skipped';
    }

    const req: DeliveryRequest = {
      notificationId: n.id,
      workspaceId: n.workspaceId,
      recipientId: n.recipientId,
      actorId: n.actorId ?? '',
      channel: n.channel,
      summary: n.summary,
      sourceId: n.sourceId ?? '',
    };
    const outcome = await this.registry.dispatch(req);

    if (outcome.status === 'sent' || outcome.status === 'queued') {
      await this.repo.markDelivered(n.id, n.channel);
      await this.repo.setStatus(n.workspaceId, n.recipientId, n.id, 'sent');
      return 'delivered';
    }
    // Failed: record the error. If the budget is now exhausted, mark terminally failed (still visible).
    if (claim.attempt >= this.maxAttempts) {
      await this.repo.markDeliveryFailed(n.id, n.channel, outcome.detail ?? 'delivery failed');
      await this.repo.setStatus(n.workspaceId, n.recipientId, n.id, 'failed');
      return 'failed';
    }
    await this.repo.markDeliveryError(n.id, n.channel, outcome.detail ?? 'delivery failed');
    return 'failed';
  }

  /** Combine a recipient's batch items into one digest delivery (one effect), per-item claim-keyed. */
  private async deliverDigest(workspaceId: string, list: NotificationRow[]): Promise<RunResult> {
    const result: RunResult = { delivered: 0, failed: 0, digests: 0 };
    const recipientId = list[0]!.recipientId;
    const channel = list[0]!.channel;

    // A recipient removed from the workspace is not delivered to (T052); leave the batch pending.
    if (!(await this.repo.isMember(list[0]!.workspaceId, recipientId))) return result;

    // Claim each item's (id, channel) so a retried digest never re-sends an already-sent item.
    const claimed: NotificationRow[] = [];
    for (const n of list) {
      const claim = await this.repo.claimDelivery(workspaceId, n.id, channel, this.maxAttempts);
      if (claim === null) {
        await this.repo.markDeliveryFailed(n.id, channel, 'retry budget exhausted');
        await this.repo.setStatus(workspaceId, recipientId, n.id, 'failed');
        result.failed += 1;
        continue;
      }
      if (claim.alreadySent) {
        await this.repo.setStatus(workspaceId, recipientId, n.id, 'sent');
        continue;
      }
      claimed.push(n);
    }

    const items: DigestItem[] = claimed.map((n) => ({
      notificationId: n.id,
      summary: n.summary,
      sourceId: n.sourceId ?? '',
      actorId: n.actorId ?? '',
      at: n.scheduledFor ?? n.created,
    }));
    const digest = combineDigest(recipientId, workspaceId, items);
    if (!digest) return result; // zero items — no empty digest

    const req: DeliveryRequest = {
      notificationId: claimed[0]!.id,
      workspaceId,
      recipientId,
      actorId: claimed[0]!.actorId ?? '',
      channel,
      summary: digest.title,
      sourceId: claimed[0]!.sourceId ?? '',
      items: digest.items.map((i) => ({ notificationId: i.notificationId, summary: i.summary, sourceId: i.sourceId })),
    };
    const outcome = await this.registry.dispatch(req);

    if (outcome.status === 'sent' || outcome.status === 'queued') {
      for (const n of claimed) {
        await this.repo.markDelivered(n.id, channel);
        await this.repo.setStatus(workspaceId, recipientId, n.id, 'sent');
      }
      result.delivered += claimed.length;
      result.digests += 1;
    } else {
      for (const n of claimed) {
        await this.repo.markDeliveryError(n.id, channel, outcome.detail ?? 'digest delivery failed');
      }
      result.failed += claimed.length;
    }
    return result;
  }

  /** Start the interval poller (≤5s, SC-002). Unref'd so it never keeps the process alive. */
  start(intervalMs = 5000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch(() => undefined);
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }
}
