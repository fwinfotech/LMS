import { Inject, Injectable } from '@nestjs/common';
import type {
  MeetingOccurrence,
  Prisma,
  PrismaClient,
} from '@repo/database';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { MeetingEvents } from '../audit/meeting-events.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';

interface ActorCtx {
  actorAccountId: string;
  organizationId: string;
  correlationId: string;
}

/**
 * T075 — server-authoritative reminder schedule (R9). Owns which reminders
 * exist + each due instant (`dueAt = startsAt − offset` in UTC). Reminders
 * configured already-past are inserted directly SKIPPED (never fired
 * retroactively). Recompute on reschedule; cancel on cancel/skip. Idempotent
 * via @@unique(occurrenceId, offsetMinutes, channel). DELIVERY is feature 016.
 */
@Injectable()
export class RemindersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
  ) {}

  defaultOffsets(): number[] {
    return [...this.env.reminderOffsetsMin];
  }

  /**
   * Create reminder rows for an occurrence from `offsets`. Past-at-config rows
   * are inserted SKIPPED. Emits `reminder.scheduled` / `reminder.skipped`.
   * Idempotent: an existing (occurrence, offset, channel) row is left as-is.
   */
  async scheduleForOccurrence(
    tx: Prisma.TransactionClient,
    occurrence: Pick<
      MeetingOccurrence,
      'id' | 'organizationId' | 'meetingId' | 'startsAt'
    >,
    offsets: number[],
    ctx: ActorCtx,
  ): Promise<void> {
    const now = new Date();
    for (const offsetMinutes of dedupe(offsets)) {
      const dueAt = new Date(
        occurrence.startsAt.getTime() - offsetMinutes * 60_000,
      );
      const existing = await tx.reminderScheduleEntry.findUnique({
        where: {
          occurrenceId_offsetMinutes_channel: {
            occurrenceId: occurrence.id,
            offsetMinutes,
            channel: 'EMAIL',
          },
        },
      });
      if (existing !== null) continue;
      const pastAtConfig = dueAt <= now;
      const created = await tx.reminderScheduleEntry.create({
        data: {
          organizationId: occurrence.organizationId,
          meetingId: occurrence.meetingId,
          occurrenceId: occurrence.id,
          offsetMinutes,
          dueAt,
          channel: 'EMAIL',
          recipientScope: 'ALL',
          state: pastAtConfig ? 'SKIPPED' : 'PENDING',
        },
      });
      if (pastAtConfig) {
        await this.audit.record(
          MeetingEvents.reminderSkipped({
            organizationId: ctx.organizationId,
            actor: { actorType: 'ACCOUNT', actorAccountId: ctx.actorAccountId },
            reminderId: created.id,
            reason: 'past_at_config',
            correlationId: ctx.correlationId,
          }),
          tx,
        );
      } else {
        await this.audit.record(
          MeetingEvents.reminderScheduled({
            organizationId: ctx.organizationId,
            actorAccountId: ctx.actorAccountId,
            reminderId: created.id,
            offsetMinutes,
            dueAt,
            channel: 'EMAIL',
            correlationId: ctx.correlationId,
          }),
          tx,
        );
      }
    }
  }

  /**
   * Recompute PENDING reminders after a reschedule (FR-037): recompute `dueAt`
   * from the new start; rows now past become SKIPPED, otherwise emit a fresh
   * `reminder.scheduled` for the new due time.
   */
  async recompute(
    tx: Prisma.TransactionClient,
    occurrence: Pick<
      MeetingOccurrence,
      'id' | 'organizationId' | 'meetingId' | 'startsAt'
    >,
    ctx: ActorCtx,
  ): Promise<void> {
    const now = new Date();
    const pending = await tx.reminderScheduleEntry.findMany({
      where: { occurrenceId: occurrence.id, state: 'PENDING' },
    });
    for (const row of pending) {
      const dueAt = new Date(
        occurrence.startsAt.getTime() - row.offsetMinutes * 60_000,
      );
      if (dueAt <= now) {
        await tx.reminderScheduleEntry.update({
          where: { id: row.id },
          data: { state: 'SKIPPED', dueAt },
        });
        await this.audit.record(
          MeetingEvents.reminderSkipped({
            organizationId: ctx.organizationId,
            actor: { actorType: 'ACCOUNT', actorAccountId: ctx.actorAccountId },
            reminderId: row.id,
            reason: 'past_after_reschedule',
            correlationId: ctx.correlationId,
          }),
          tx,
        );
      } else {
        await tx.reminderScheduleEntry.update({
          where: { id: row.id },
          data: { dueAt },
        });
        await this.audit.record(
          MeetingEvents.reminderScheduled({
            organizationId: ctx.organizationId,
            actorAccountId: ctx.actorAccountId,
            reminderId: row.id,
            offsetMinutes: row.offsetMinutes,
            dueAt,
            channel: 'EMAIL',
            correlationId: ctx.correlationId,
          }),
          tx,
        );
      }
    }
  }

  /** Cancel all PENDING reminders for an occurrence (cancel/skip). */
  async cancelPendingForOccurrence(
    tx: Prisma.TransactionClient,
    occurrenceId: string,
    ctx: ActorCtx,
  ): Promise<void> {
    const pending = await tx.reminderScheduleEntry.findMany({
      where: { occurrenceId, state: 'PENDING' },
    });
    for (const row of pending) {
      await tx.reminderScheduleEntry.update({
        where: { id: row.id },
        data: { state: 'CANCELLED' },
      });
      await this.audit.record(
        MeetingEvents.reminderSkipped({
          organizationId: ctx.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: ctx.actorAccountId },
          reminderId: row.id,
          reason: 'occurrence_cancelled',
          correlationId: ctx.correlationId,
        }),
          tx,
      );
    }
  }

  /** Cancel all PENDING reminders for an entire meeting (meeting cancel). */
  async cancelPendingForMeeting(
    tx: Prisma.TransactionClient,
    meetingId: string,
    ctx: ActorCtx,
  ): Promise<void> {
    const pending = await tx.reminderScheduleEntry.findMany({
      where: { meetingId, state: 'PENDING' },
    });
    for (const row of pending) {
      await tx.reminderScheduleEntry.update({
        where: { id: row.id },
        data: { state: 'CANCELLED' },
      });
      await this.audit.record(
        MeetingEvents.reminderSkipped({
          organizationId: ctx.organizationId,
          actor: { actorType: 'ACCOUNT', actorAccountId: ctx.actorAccountId },
          reminderId: row.id,
          reason: 'meeting_cancelled',
          correlationId: ctx.correlationId,
        }),
          tx,
      );
    }
  }
}

function dedupe(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => b - a);
}
