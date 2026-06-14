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

/** Durable outbox relay store: claim via FOR UPDATE SKIP LOCKED, mark processed/retry/dead (Art. VII). */
export class OutboxRepository {
  constructor(private readonly db: DbClient = getClient('primary')) {}

  async claimBatch(limit: number): Promise<OutboxRow[]> {
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM outbox_event
         WHERE status = '${STATUS.pending}' AND available_at <= now()
         ORDER BY available_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        limit,
      );
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      await tx.outboxEvent.updateMany({
        where: { id: { in: ids } },
        data: { status: STATUS.processing },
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
}

export type OutboxHandler = (row: OutboxRow) => Promise<void>;

/** The relay tick: claim a batch and hand each to its single-owner subscriber (Art. VII/XIV). */
export class OutboxDispatcher {
  constructor(
    private readonly repo: OutboxRepository,
    private readonly handler: OutboxHandler,
    private readonly policy: BackoffPolicy = DEFAULT_BACKOFF,
  ) {}

  async tick(batchSize = 50): Promise<{ processed: number; failed: number }> {
    const batch = await this.repo.claimBatch(batchSize);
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
