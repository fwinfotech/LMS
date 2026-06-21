import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma, type PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { DunningService } from './dunning.service.js';
import { MeteringEvents } from './metering-events.js';

/**
 * Feature 040 (T009) — the DunningSweeper: the server-authoritative retry-advance pass (FR-006,
 * Article X — mirrors the 015 trial sweeper). On @Cron(EVERY_10_MINUTES) when
 * DUNNING_SWEEP_ENABLED, in one transaction per due row: claim RETRYING schedules whose
 * nextAttemptAt <= now with FOR UPDATE SKIP LOCKED, then GUARDED-advance each (exactly-once under
 * retries/restarts/duplicate ticks):
 *   - if attempt + 1 < maxAttempts → advance the attempt counter + push nextAttemptAt out by the
 *     exponential backoff (dunning.attempt_advanced);
 *   - else exhaust → status EXHAUSTED + lapse the subscription (LAPSED) (dunning.exhausted).
 * The guarded updateMany on (id, status:RETRYING, attempt:<current>) means a concurrent/duplicate
 * tick that already advanced the row applies the attempt AT MOST ONCE (SC — exactly-once per
 * attempt). Emits its typed event with actorType:'SYSTEM' INSIDE the same transaction.
 *
 * The @Cron is gated by DUNNING_SWEEP_ENABLED (OFF in dev/test); tests invoke sweep() directly.
 */
@Injectable()
export class DunningSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly dunning: DunningService,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async cron(): Promise<void> {
    if (!this.env.dunningSweepEnabled) return;
    await this.sweep();
  }

  /** The directly-invokable advance pass (Article X). `at` is the run instant. */
  async sweep(options: { at?: Date } = {}): Promise<{
    advanced: number;
    exhausted: number;
  }> {
    const ranAt = options.at ?? new Date();
    const runCid = correlationId();

    const result = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "dunning_schedule"
          WHERE "status" = 'RETRYING' AND "nextAttemptAt" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let advanced = 0;
      let exhausted = 0;
      for (const { id } of due) {
        const schedule = await tx.dunningSchedule.findUnique({ where: { id } });
        if (schedule === null || schedule.status !== 'RETRYING') continue;
        const nextAttempt = schedule.attempt + 1;

        if (nextAttempt < schedule.maxAttempts) {
          // Advance — push out the backoff. GUARDED on the exact current attempt (exactly-once).
          const nextAttemptAt = new Date(
            ranAt.getTime() + this.dunning.backoffSeconds(nextAttempt + 1) * 1000,
          );
          const upd = await tx.dunningSchedule.updateMany({
            where: { id, status: 'RETRYING', attempt: schedule.attempt },
            data: { attempt: nextAttempt, nextAttemptAt, lastReason: 'RETRY' },
          });
          if (upd.count !== 1) continue; // someone else advanced it
          await this.audit.record(
            MeteringEvents.dunningAttemptAdvanced({
              organizationId: schedule.organizationId,
              correlationId: runCid,
              scheduleId: id,
              attempt: nextAttempt,
            }),
            tx,
          );
          advanced += 1;
        } else {
          // Exhaust — terminal. GUARDED, then lapse the subscription.
          const upd = await tx.dunningSchedule.updateMany({
            where: { id, status: 'RETRYING', attempt: schedule.attempt },
            data: {
              status: 'EXHAUSTED',
              attempt: nextAttempt,
              resolvedAt: ranAt,
              lastReason: 'EXHAUSTED',
            },
          });
          if (upd.count !== 1) continue;
          await tx.subscription.updateMany({
            where: { id: schedule.subscriptionId },
            data: { status: 'LAPSED' },
          });
          await this.audit.record(
            MeteringEvents.dunningExhausted({
              organizationId: schedule.organizationId,
              correlationId: runCid,
              scheduleId: id,
              attempt: nextAttempt,
            }),
            tx,
          );
          exhausted += 1;
        }
      }
      return { advanced, exhausted };
    });

    this.logger.log(
      {
        sweeper: 'dunning',
        ranAt: ranAt.toISOString(),
        advanced: result.advanced,
        exhausted: result.exhausted,
      },
      'sweeper heartbeat',
    );
    return result;
  }
}
