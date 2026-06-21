import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';
import { Logger } from 'nestjs-pino';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { PRISMA } from '../database/database.module.js';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
  type ReminderDueIntent,
} from './notification.port.js';

/**
 * T076 — idempotent reminder firing (R9, Article X, SC-009). Every minute:
 * claim due PENDING rows with FOR UPDATE SKIP LOCKED, transition each
 * PENDING → FIRED via a GUARDED updateMany(where state='PENDING') — the guard
 * makes firing exactly-once under retries/restarts/duplicate ticks. The signal
 * goes through NotificationPort (default logs only — feature 016 delivers);
 * the `reminder.fired` audit is emitted HERE (the component owning the state
 * transition), so it cannot double-fire regardless of the bound adapter.
 *
 * Missed-tick policy: a due-but-unfired row whose occurrence has already
 * passed becomes SKIPPED (reason occurrence_passed); otherwise it fires late
 * with `stale: true`. Never silently lost.
 */
@Injectable()
export class ReminderSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(NOTIFICATION_PORT) private readonly notifications: NotificationPort,
    private readonly audit: AuditRecorder,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<number> {
    const ranAt = new Date();
    const runCorrelationId = correlationId();

    // Feature 016: collect the due-reminder DELIVERY intents during the tx and fire
    // them AFTER it commits. The `reminder.fired` audit + the PENDING→FIRED transition
    // stay IN-tx (002's exactly-once guarantee, unchanged). Delivering inside the tx
    // would deadlock — the bound EmailNotificationAdapter writes the NotificationLog +
    // resolves recipients on a fresh connection while this tx holds row + advisory locks.
    const dueIntents: ReminderDueIntent[] = [];

    const { fired, skipped } = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "ReminderScheduleEntry"
          WHERE "state" = 'PENDING' AND "dueAt" <= ${ranAt}
          FOR UPDATE SKIP LOCKED`,
      );
      let firedCount = 0;
      let skippedCount = 0;
      for (const { id } of due) {
        const row = await tx.reminderScheduleEntry.findUnique({ where: { id } });
        if (row === null) continue;
        const occurrence = await tx.meetingOccurrence.findUnique({
          where: { id: row.occurrenceId },
        });

        // Occurrence cancelled/skipped/ended/passed → SKIP (never fire).
        const occurrencePassed =
          occurrence === null ||
          occurrence.status === 'CANCELLED' ||
          occurrence.status === 'SKIPPED' ||
          occurrence.status === 'ENDED' ||
          occurrence.startsAt.getTime() < ranAt.getTime();

        if (occurrencePassed) {
          const result = await tx.reminderScheduleEntry.updateMany({
            where: { id: row.id, state: 'PENDING' },
            data: { state: 'SKIPPED' },
          });
          if (result.count === 1) {
            await this.audit.record(
              MeetingEvents.reminderSkipped({
                organizationId: row.organizationId,
                actor: { actorType: 'SYSTEM' },
                reminderId: row.id,
                reason: 'occurrence_passed',
                correlationId: runCorrelationId,
              }),
              tx,
            );
            skippedCount += 1;
          }
          continue;
        }

        // Fire late (stale) if we are past dueAt by more than a minute bucket.
        const stale = row.dueAt.getTime() < ranAt.getTime() - 60_000;
        // GUARDED transition — exactly-once under duplicate ticks/restarts.
        const result = await tx.reminderScheduleEntry.updateMany({
          where: { id: row.id, state: 'PENDING' },
          data: { state: 'FIRED', firedAt: ranAt, stale },
        });
        if (result.count !== 1) continue; // someone else fired it
        // The delivery intent is queued and fired AFTER commit (below); the audit of
        // the firing stays in-tx so it is exactly-once regardless of the bound adapter.
        dueIntents.push({
          organizationId: row.organizationId,
          meetingId: row.meetingId,
          occurrenceId: row.occurrenceId,
          dueAt: row.dueAt,
          offsetMinutes: row.offsetMinutes,
          recipientScope: row.recipientScope as 'ALL' | 'HOST' | 'PARTICIPANTS',
          channel: 'EMAIL',
          stale,
          correlationId: runCorrelationId,
        });
        await this.audit.record(
          MeetingEvents.reminderFired({
            organizationId: row.organizationId,
            reminderId: row.id,
            firedAt: ranAt,
            stale,
            correlationId: runCorrelationId,
          }),
          tx,
        );
        firedCount += 1;
      }
      return { fired: firedCount, skipped: skippedCount };
    });

    // Post-commit delivery (NO-LIVE-SEND): the schedule transition is durable + the
    // `reminder.fired` audit committed; now deliver each fired reminder exactly-once
    // (the dedupe-key unique guard handles a re-fired tick / restart).
    for (const intent of dueIntents) {
      await this.notifications.reminderDue(intent);
    }

    this.logger.log(
      {
        sweeper: 'reminder-firing',
        ranAt: ranAt.toISOString(),
        remindersFired: fired,
        remindersSkipped: skipped,
      },
      'sweeper heartbeat',
    );
    return fired;
  }
}
