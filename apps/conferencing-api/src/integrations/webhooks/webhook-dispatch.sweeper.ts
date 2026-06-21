import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, type PrismaClient } from '@repo/conferencing-db';
import { Logger } from 'nestjs-pino';

import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import { DeliveriesService } from './deliveries.service.js';

/**
 * T035 — the server-authoritative webhook dispatch sweeper (feature 019, US2,
 * Article X; the 002/015/016 precedent). Each run claims due deliveries
 * (PENDING | RETRYING AND nextAttemptAt <= now) with FOR UPDATE SKIP LOCKED
 * (bucketed by nextAttemptAt, idempotent, missed-tick safe) and calls
 * deliveries.deliverOne for each. A persistently dead endpoint never blocks the
 * platform (bounded retries → FAILED, still replayable).
 *
 * The @Cron is gated by WEBHOOK_DISPATCH_SWEEP_ENABLED (OFF in dev/test — the
 * AppModule disables ALL crons under NODE_ENV=test anyway); tests invoke
 * dispatchDue() directly (timing-independent).
 */
@Injectable()
export class WebhookDispatchSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly deliveries: DeliveriesService,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async cron(): Promise<void> {
    if (!this.env.webhookDispatchSweepEnabled) return;
    await this.dispatchDue();
  }

  /** The directly-invokable dispatch pass (Article X, server-authoritative). */
  async dispatchDue(): Promise<{ dispatched: number }> {
    const ranAt = new Date();
    // Claim due delivery ids under SKIP LOCKED so concurrent sweepers/replicas
    // never double-process one delivery; deliverOne itself is a no-op on a terminal row.
    const due = await this.prisma.$transaction(async (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "WebhookDelivery"
          WHERE "status" IN ('PENDING', 'RETRYING') AND "nextAttemptAt" <= ${ranAt}
          ORDER BY "nextAttemptAt" ASC
          FOR UPDATE SKIP LOCKED`,
      ),
    );

    let dispatched = 0;
    for (const { id } of due) {
      await this.deliveries.deliverOne(id);
      dispatched += 1;
    }

    this.logger.log(
      { sweeper: 'webhook-dispatch', ranAt: ranAt.toISOString(), dispatched },
      'sweeper heartbeat',
    );
    return { dispatched };
  }
}
