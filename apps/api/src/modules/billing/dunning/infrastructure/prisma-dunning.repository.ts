import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type {
  DunningCycle,
  DunningRepository,
  OpenDunningInput,
} from '../../billing-lifecycle.ports';

const db = () => getClient('primary');

interface DunningRow {
  id: string;
  tenantId: string;
  subscriptionId: string;
  status: string;
  firstFailedAt: Date;
  graceEndsAt: Date;
  attemptsMade: number;
  nextRetryAt: Date | null;
}

const toCycle = (r: DunningRow): DunningCycle => ({
  id: r.id,
  tenantId: r.tenantId,
  subscriptionId: r.subscriptionId,
  status: r.status as DunningCycle['status'],
  firstFailedAt: r.firstFailedAt,
  graceEndsAt: r.graceEndsAt,
  attemptsMade: r.attemptsMade,
  nextRetryAt: r.nextRetryAt,
});

/**
 * The dunning-cycle store (042, INV-R6/R8/R10). One in-flight `dunning` cycle per subscription via the
 * `(tenantId, subscriptionId, status)` unique (a P2002 on open is an idempotent no-op). `claimDueRetries`
 * claims due rows with `FOR UPDATE SKIP LOCKED` (mirrors `OutboxRepository.claimBatch`) so concurrent
 * worker ticks never double-claim. Every read/write is tenant-scoped.
 */
@Injectable()
export class PrismaDunningRepository implements DunningRepository {
  async open(input: OpenDunningInput): Promise<{ cycle: DunningCycle; created: boolean }> {
    try {
      const created = await db().subscriptionDunning.create({
        data: {
          tenantId: input.tenantId,
          subscriptionId: input.subscriptionId,
          status: 'dunning',
          firstFailedAt: input.firstFailedAt,
          graceEndsAt: input.graceEndsAt,
          attemptsMade: 0,
          nextRetryAt: input.nextRetryAt,
        },
      });
      return { cycle: toCycle(created), created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().subscriptionDunning.findFirst({
          where: {
            tenantId: input.tenantId,
            subscriptionId: input.subscriptionId,
            status: 'dunning',
          },
        });
        return { cycle: toCycle(existing!), created: false };
      }
      throw e;
    }
  }

  async findActive(tenantId: string, subscriptionId: string): Promise<DunningCycle | null> {
    const row = await db().subscriptionDunning.findFirst({
      where: { tenantId, subscriptionId, status: 'dunning' },
    });
    return row ? toCycle(row) : null;
  }

  async recordRetry(
    tenantId: string,
    cycleId: string,
    attemptsMade: number,
    nextRetryAt: Date | null,
    lastError: string | null,
    now: Date,
  ): Promise<void> {
    await db().subscriptionDunning.updateMany({
      where: { id: cycleId, tenantId, status: 'dunning' },
      data: { attemptsMade, nextRetryAt, lastError, updatedAt: now },
    });
  }

  async recover(tenantId: string, cycleId: string, now: Date): Promise<boolean> {
    const res = await db().subscriptionDunning.updateMany({
      where: { id: cycleId, tenantId, status: 'dunning' },
      data: { status: 'recovered', recoveredAt: now, nextRetryAt: null, updatedAt: now },
    });
    return res.count > 0;
  }

  async exhaust(tenantId: string, cycleId: string, now: Date): Promise<boolean> {
    const res = await db().subscriptionDunning.updateMany({
      where: { id: cycleId, tenantId, status: 'dunning' },
      data: { status: 'exhausted', nextRetryAt: null, updatedAt: now },
    });
    return res.count > 0;
  }

  async claimDueRetries(now: Date, limit: number): Promise<DunningCycle[]> {
    return db().$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT id FROM subscription_dunning
        WHERE status = 'dunning' AND next_retry_at IS NOT NULL AND next_retry_at <= ${now}
        ORDER BY next_retry_at
        FOR UPDATE SKIP LOCKED
        LIMIT ${limit}
      `);
      if (locked.length === 0) return [];
      const ids = locked.map((r) => r.id);
      const rows = await tx.subscriptionDunning.findMany({ where: { id: { in: ids } } });
      return rows.map((r) => toCycle(r));
    });
  }
}
