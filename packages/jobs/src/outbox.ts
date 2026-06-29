import { getClient, type Prisma } from '@repo/database';
import type { DomainEvent } from '@repo/shared-kernel';

import { backoffDelayMs, type BackoffPolicy, DEFAULT_BACKOFF, shouldRetry } from './backoff';
import { type EventEnvelope, toEnvelope, type ToEnvelopeArgs } from './envelope';

type DbClient = ReturnType<typeof getClient>;
/** Anything with the outboxEvent delegate — the live client or a Prisma transaction client. */
type OutboxWriter = { outboxEvent: DbClient['outboxEvent'] };

/** Append an event to the outbox inside the caller's transaction (Art. XIV). */
export const appendToOutbox = async (
  tx: OutboxWriter,
  event: DomainEvent,
  args: ToEnvelopeArgs,
): Promise<void> => {
  const env = toEnvelope(event, args);
  await tx.outboxEvent.create({
    data: {
      aggregateType: env.aggregateType,
      aggregateId: env.aggregateId,
      eventType: env.eventType,
      payload: env.payload as Prisma.InputJsonValue,
      envelopeVersion: env.envelopeVersion,
      tenantId: env.tenantId ?? null,
      correlationId: env.correlationId ?? null,
      occurredAt: new Date(env.occurredAt),
    },
  });
};

export interface OutboxRow {
  readonly id: string;
  readonly attempts: number;
  readonly envelope: EventEnvelope;
}

const STATUS = {
  pending: 'pending',
  processing: 'processing',
  processed: 'processed',
  dead: 'dead',
} as const;

/**
 * Default processing lease (a visibility timeout). On claim, a row's `available_at` is pushed this far into
 * the future; if the relay dies between claim and markProcessed/markFailed, `reapStuckProcessing()` returns
 * the row to `pending` once the lease expires so its owner re-claims it (review C3 pairing). Generous by
 * default — a normal tick completes in milliseconds.
 */
const DEFAULT_PROCESSING_LEASE_MS = 5 * 60 * 1000;

/** Durable outbox relay store: claim via FOR UPDATE SKIP LOCKED, mark processed/retry/dead (Art. VII). */
export class OutboxRepository {
  constructor(private readonly db: DbClient = getClient('primary')) {}

  /**
   * Claim a batch of pending rows (FOR UPDATE SKIP LOCKED). `ownedEventTypes` scopes the claim to the
   * event types THIS relay can deliver — so it never claims, and then silently drops, another relay's
   * events (review C3). `undefined` claims every type (back-compat for a single-relay deployment / tests);
   * an empty array claims nothing.
   */
  async claimBatch(
    limit: number,
    ownedEventTypes?: readonly string[],
    leaseMs: number = DEFAULT_PROCESSING_LEASE_MS,
  ): Promise<OutboxRow[]> {
    if (ownedEventTypes !== undefined && ownedEventTypes.length === 0) return [];
    return this.db.$transaction(async (tx) => {
      const typeFilter = ownedEventTypes !== undefined ? ' AND event_type = ANY($2::text[])' : '';
      const params: unknown[] =
        ownedEventTypes !== undefined ? [limit, [...ownedEventTypes]] : [limit];
      const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM outbox_event
         WHERE status = '${STATUS.pending}' AND available_at <= now()${typeFilter}
         ORDER BY available_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        ...params,
      );
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      await tx.outboxEvent.updateMany({
        where: { id: { in: ids } },
        // The lease (available_at in the future) is the visibility timeout — see reapStuckProcessing().
        data: { status: STATUS.processing, availableAt: new Date(Date.now() + leaseMs) },
      });
      const rows = await tx.outboxEvent.findMany({ where: { id: { in: ids } } });
      return rows.map((r) => ({
        id: r.id,
        attempts: r.attempts,
        envelope: {
          envelopeVersion: r.envelopeVersion,
          eventType: r.eventType,
          aggregateType: r.aggregateType,
          aggregateId: r.aggregateId,
          ...(r.tenantId !== null ? { tenantId: r.tenantId } : {}),
          ...(r.correlationId !== null ? { correlationId: r.correlationId } : {}),
          occurredAt: r.occurredAt.toISOString(),
          payload: r.payload as Record<string, unknown>,
        },
      }));
    });
  }

  async markProcessed(id: string): Promise<void> {
    await this.db.outboxEvent.update({
      where: { id },
      data: { status: STATUS.processed, processedAt: new Date() },
    });
  }

  /** Retry with backoff, or route to the DLQ (status 'dead') once attempts are exhausted. */
  async markFailed(
    id: string,
    attempts: number,
    error: string,
    policy: BackoffPolicy = DEFAULT_BACKOFF,
  ): Promise<void> {
    if (shouldRetry(attempts, policy)) {
      await this.db.outboxEvent.update({
        where: { id },
        data: {
          status: STATUS.pending,
          attempts,
          lastError: error.slice(0, 1000),
          availableAt: new Date(Date.now() + backoffDelayMs(attempts, policy)),
        },
      });
    } else {
      await this.db.outboxEvent.update({
        where: { id },
        data: { status: STATUS.dead, attempts, lastError: error.slice(0, 1000) },
      });
    }
  }

  /**
   * Return rows stuck in `processing` past their lease — the owning relay crashed between claim and
   * markProcessed/markFailed — back to `pending`, so the OWNER re-claims them rather than the row being
   * stranded forever (review C3 pairing). The lease lives in `available_at` (set into the future on
   * claim), so an expired lease is simply `available_at <= now()`. Returns how many were reclaimed.
   */
  async reapStuckProcessing(): Promise<number> {
    const res = await this.db.outboxEvent.updateMany({
      where: { status: STATUS.processing, availableAt: { lte: new Date() } },
      data: { status: STATUS.pending },
    });
    return res.count;
  }
}

export type OutboxHandler = (row: OutboxRow) => Promise<void>;

/** The relay tick: claim a batch and hand each to its single-owner subscriber (Art. VII/XIV). */
export class OutboxDispatcher {
  private readonly policy: BackoffPolicy;
  private readonly ownedEventTypes: readonly string[] | undefined;

  constructor(
    private readonly repo: OutboxRepository,
    private readonly handler: OutboxHandler,
    opts: { policy?: BackoffPolicy; ownedEventTypes?: readonly string[] } = {},
  ) {
    this.policy = opts.policy ?? DEFAULT_BACKOFF;
    // The event types this relay owns (from its bus registrations). Scopes claimBatch so a relay never
    // claims another relay's events (review C3). Omit for a single-relay deployment (claims everything).
    this.ownedEventTypes = opts.ownedEventTypes;
  }

  async tick(batchSize = 50): Promise<{ processed: number; failed: number }> {
    // First return any lease-expired in-flight rows to pending — a crash mid-tick must not strand them.
    await this.repo.reapStuckProcessing();
    const batch = await this.repo.claimBatch(batchSize, this.ownedEventTypes);
    let processed = 0;
    let failed = 0;
    for (const row of batch) {
      try {
        await this.handler(row);
        await this.repo.markProcessed(row.id);
        processed += 1;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await this.repo.markFailed(row.id, row.attempts + 1, message, this.policy);
        failed += 1;
      }
    }
    return { processed, failed };
  }
}
