import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { PrismaClient } from '@repo/database';
import { Prisma } from '@repo/database';
import { correlationId } from '@repo/shared';
import { Logger } from 'nestjs-pino';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { JoinLinksService } from './join-links.service.js';
import {
  RecurrenceService,
  type ExpandedOccurrence,
} from './recurrence.service.js';
import { RemindersService } from './reminders.service.js';

/**
 * T040 — rolling-horizon materialization sweeper (R6, Article X). Hourly:
 * claims RecurrenceRule rows whose `materializedTo` is behind `now + horizon`
 * (and whose series has not ended) with FOR UPDATE SKIP LOCKED, extends
 * occurrences idempotently (@@unique(meetingId, originalStartsAt) makes a
 * re-run safe), advances the watermark, and logs a per-run heartbeat so a
 * missed tick is detectable from log absence. Mirrors the 001 sweeper idiom.
 */
@Injectable()
export class MaterializationSweeper {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly recurrence: RecurrenceService,
    private readonly joinLinks: JoinLinksService,
    private readonly reminders: RemindersService,
    private readonly logger: Logger,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(): Promise<number> {
    const ranAt = new Date();
    const runCorrelationId = correlationId();
    const horizonEnd = new Date(
      ranAt.getTime() + this.env.meetingsMaterializeHorizonDays * 86_400_000,
    );

    const extended = await this.prisma.$transaction(async (tx) => {
      const due = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT "id" FROM "RecurrenceRule"
          WHERE ("materializedTo" IS NULL OR "materializedTo" < ${horizonEnd})
          FOR UPDATE SKIP LOCKED`,
      );
      let count = 0;
      for (const { id } of due) {
        const rule = await tx.recurrenceRule.findUnique({ where: { id } });
        if (rule === null) continue;
        const meeting = await tx.meeting.findUnique({
          where: { id: rule.meetingId },
        });
        if (
          meeting === null ||
          meeting.status === 'CANCELLED' ||
          meeting.status === 'ENDED'
        ) {
          // Don't keep re-scanning a terminal series.
          await tx.recurrenceRule.update({
            where: { id: rule.id },
            data: { materializedTo: horizonEnd },
          });
          continue;
        }

        const windowStart =
          rule.materializedTo ?? ranAt;
        const firstStartLocal = await this.deriveFirstStartLocal(
          tx,
          rule.meetingId,
          meeting.timezone,
        );
        let expanded: ExpandedOccurrence[];
        try {
          expanded = this.recurrence.expand(
            {
              freq: rule.freq,
              interval: rule.interval,
              byWeekday: rule.byWeekday,
              count: rule.count,
              until: rule.until,
            },
            firstStartLocal,
            meeting.timezone,
            new Date(windowStart.getTime() + 1),
            horizonEnd,
            { startSequenceAt: await this.nextSequence(tx, rule.meetingId) },
          );
        } catch {
          // A bounded rule that yields nothing new in this window is fine.
          expanded = [];
        }

        for (const slot of expanded) {
          const exists = await tx.meetingOccurrence.findUnique({
            where: {
              meetingId_originalStartsAt: {
                meetingId: rule.meetingId,
                originalStartsAt: slot.originalStartsAt,
              },
            },
          });
          if (exists !== null) continue;
          const created = await tx.meetingOccurrence.create({
            data: {
              organizationId: rule.organizationId,
              meetingId: rule.meetingId,
              startsAt: slot.startsAt,
              durationMinutes: meeting.durationMinutes,
              timezone: meeting.timezone,
              sequence: slot.sequence,
              originalStartsAt: slot.originalStartsAt,
            },
          });
          for (const role of ['HOST', 'PARTICIPANT'] as const) {
            await this.joinLinks.issue(tx, {
              organizationId: rule.organizationId,
              meeting,
              occurrence: created,
              role,
              createdByAccountId: meeting.createdByAccountId,
            });
          }
          await this.reminders.scheduleForOccurrence(
            tx,
            created,
            this.reminders.defaultOffsets(),
            {
              actorAccountId: meeting.createdByAccountId,
              organizationId: rule.organizationId,
              correlationId: runCorrelationId,
            },
          );
          count += 1;
        }

        await tx.recurrenceRule.update({
          where: { id: rule.id },
          data: { materializedTo: horizonEnd },
        });
      }
      return count;
    });

    this.logger.log(
      {
        sweeper: 'meeting-materialization',
        ranAt: ranAt.toISOString(),
        occurrencesCreated: extended,
      },
      'sweeper heartbeat',
    );
    return extended;
  }

  private async nextSequence(
    tx: Prisma.TransactionClient,
    meetingId: string,
  ): Promise<number> {
    const top = await tx.meetingOccurrence.findFirst({
      where: { meetingId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    return (top?.sequence ?? -1) + 1;
  }

  private async deriveFirstStartLocal(
    tx: Prisma.TransactionClient,
    meetingId: string,
    timezone: string,
  ): Promise<string> {
    const first = await tx.meetingOccurrence.findFirst({
      where: { meetingId },
      orderBy: { sequence: 'asc' },
      select: { originalStartsAt: true, startsAt: true },
    });
    const anchor = first?.originalStartsAt ?? first?.startsAt ?? new Date();
    // originalStartsAt is the UTC-naive civil frame.
    const y = anchor.getUTCFullYear();
    const mo = pad(anchor.getUTCMonth() + 1);
    const d = pad(anchor.getUTCDate());
    const h = pad(anchor.getUTCHours());
    const mi = pad(anchor.getUTCMinutes());
    void timezone;
    return `${y}-${mo}-${d}T${h}:${mi}`;
  }
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}
