import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { backoffDelayMs, DEFAULT_BACKOFF, shouldRetry } from '@repo/jobs';

import type { IndexOp, IndexUpdate, IndexUpdateRepository } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 047 — the durable, idempotent index-update ledger (Art. VII), mirroring 003's `OutboxRepository` claim
 * pattern. `enqueue` upserts on the unique `dedupeKey` so a redelivered event collapses to one row
 * (SC-009). `claimBatch` selects due, pending rows `FOR UPDATE SKIP LOCKED` and flips them to `processing`
 * in the same transaction (no double-claim across worker replicas). `markFailed` re-queues with exponential
 * backoff or routes to the DLQ (`dead`) once attempts are exhausted.
 */
@Injectable()
export class PrismaIndexUpdateRepository implements IndexUpdateRepository {
  async enqueue(input: {
    id: string;
    tenantId: string;
    courseId: string;
    op: IndexOp;
    dedupeKey: string;
    now: Date;
  }): Promise<void> {
    // Idempotent on dedupeKey. A redelivery of the same source event is a no-op (keep the existing row);
    // distinct changes to the same course produce distinct rows (different sourceEventId → different key).
    await db().searchIndexUpdate.upsert({
      where: { dedupeKey: input.dedupeKey },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        courseId: input.courseId,
        op: input.op,
        dedupeKey: input.dedupeKey,
        status: 'pending',
        availableAt: input.now,
        createdAt: input.now,
      },
      update: {}, // existing row wins — never duplicate or reset an in-flight update
    });
  }

  async claimBatch(limit: number): Promise<IndexUpdate[]> {
    return db().$transaction(async (tx) => {
      const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM search_index_update
         WHERE status = 'pending' AND available_at <= now()
         ORDER BY available_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1`,
        limit,
      );
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      await tx.searchIndexUpdate.updateMany({
        where: { id: { in: ids } },
        data: { status: 'processing' },
      });
      const rows = await tx.searchIndexUpdate.findMany({ where: { id: { in: ids } } });
      // Preserve the claim (availableAt) order.
      const order = new Map(ids.map((id, i) => [id, i]));
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        courseId: r.courseId,
        op: r.op as IndexOp,
        attempts: r.attempts,
      }));
    });
  }

  async markProcessed(id: string, now: Date): Promise<void> {
    await db().searchIndexUpdate.update({
      where: { id },
      data: { status: 'processed', processedAt: now },
    });
  }

  async markFailed(id: string, attempts: number, error: string, now: Date): Promise<void> {
    if (shouldRetry(attempts, DEFAULT_BACKOFF)) {
      await db().searchIndexUpdate.update({
        where: { id },
        data: {
          status: 'pending',
          attempts,
          lastError: error.slice(0, 1000),
          availableAt: new Date(now.getTime() + backoffDelayMs(attempts, DEFAULT_BACKOFF)),
        },
      });
    } else {
      await db().searchIndexUpdate.update({
        where: { id },
        data: { status: 'dead', attempts, lastError: error.slice(0, 1000) },
      });
    }
  }
}
