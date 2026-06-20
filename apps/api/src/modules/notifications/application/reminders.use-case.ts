import { Inject, Injectable } from '@nestjs/common';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../../common/tokens';
import { mapReminder } from '../domain/event-mapping';
import { fireAt as computeFireAt, LEAD_TIMES, type LeadTime } from '../domain/lead-time';
import type { ReminderScheduleRepositoryPort, ReminderSourcePort } from '../domain/ports';
import { reminderSourceId } from '../domain/source-event-id';
import { REMINDER_SCHEDULE_REPOSITORY, REMINDER_SOURCE } from '../notifications.tokens';
import { HandleDomainEvent } from './handle-domain-event.use-case';

/** Default planning horizon: look 25h ahead so both the 24h and 1h reminders get scheduled in time. */
const PLAN_HORIZON_MS = 25 * 60 * 60 * 1000;

/**
 * 033 — ScheduleReminders + FireDueReminders (FR-009, INV-6). Planning scans upcoming due-dated
 * assessments of enrolled learners and writes the 24h + 1h ReminderSchedule rows (idempotent via the
 * unique (tenant,recipient,assessment,leadTime); re-planning is a safe no-op). Firing claims due, un-fired
 * rows (FOR UPDATE SKIP LOCKED), raises a `deadline_approaching` notification through the channel pipeline,
 * and stamps firedAt — so a reminder fires at most once per lead time. The clock is injected (never
 * wall-clock) so ticks are deterministic under test.
 */
@Injectable()
export class ScheduleReminders {
  constructor(
    @Inject(REMINDER_SOURCE) private readonly source: ReminderSourcePort,
    @Inject(REMINDER_SCHEDULE_REPOSITORY) private readonly repo: ReminderScheduleRepositoryPort,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async plan(): Promise<{ planned: number }> {
    const now = this.clock.now();
    const horizon = new Date(now.getTime() + PLAN_HORIZON_MS);
    const upcoming = await this.source.upcoming(now, horizon);

    const rows: Array<{
      id: string;
      tenantId: string;
      recipientId: string;
      assessmentId: string;
      dueAt: Date;
      leadTime: LeadTime;
      fireAt: Date;
    }> = [];
    for (const u of upcoming) {
      for (const leadTime of LEAD_TIMES) {
        const fa = computeFireAt(u.dueAt, leadTime);
        // Only schedule reminders that still fire in the future (skip past-due lead times).
        if (fa.getTime() <= now.getTime()) continue;
        rows.push({
          id: this.ids.uuid(),
          tenantId: u.tenantId,
          recipientId: u.recipientId,
          assessmentId: u.assessmentId,
          dueAt: u.dueAt,
          leadTime,
          fireAt: fa,
        });
      }
    }
    if (rows.length > 0) await this.repo.plan(rows);
    return { planned: rows.length };
  }
}

@Injectable()
export class FireDueReminders {
  constructor(
    @Inject(REMINDER_SCHEDULE_REPOSITORY) private readonly repo: ReminderScheduleRepositoryPort,
    private readonly handle: HandleDomainEvent,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async fire(max = 100): Promise<{ fired: number }> {
    const now = this.clock.now();
    const due = await this.repo.claimDue(now, max);
    let fired = 0;
    for (const r of due) {
      const sourceEventId = reminderSourceId(r.assessmentId, r.leadTime, r.recipientId);
      const mapped = mapReminder(r.recipientId, {
        assessmentId: r.assessmentId,
        dueAt: r.dueAt.toISOString(),
        leadTime: r.leadTime,
      });
      await this.handle.handle(r.tenantId, sourceEventId, mapped);
      await this.repo.markFired(r.id, now);
      fired += 1;
    }
    return { fired };
  }
}
