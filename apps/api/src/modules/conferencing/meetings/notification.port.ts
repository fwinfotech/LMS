import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T018 — reminder delivery seam (R9/C9 — feature 016 owns delivery). The
 * reminder SCHEDULE (which reminders exist + each due instant) is owned HERE
 * and is server-authoritative; this port only carries the firing INTENT to a
 * delivery mechanism. The default adapter logs the intent and sends nothing.
 *
 * NOTE: the adapter does NOT emit the `reminder.fired` audit event — that
 * audit is emitted solely by the ReminderSweeper (the component performing the
 * PENDING → FIRED transition), so it is exactly-once regardless of which
 * adapter is bound.
 */
export interface ReminderDueIntent {
  organizationId: string;
  meetingId: string;
  occurrenceId: string;
  dueAt: Date;
  offsetMinutes: number;
  recipientScope: 'ALL' | 'HOST' | 'PARTICIPANTS';
  channel: 'EMAIL';
  stale: boolean;
  correlationId: string;
}

/**
 * T015 (feature 016, ADDITIVE) — the cancel/reschedule NOTICE intents. The
 * SCHEDULE invalidation (cancelling the pending reminder rows) is already 002's
 * (`reminders.cancelPendingForMeeting` / `reminders.recompute`); these intents
 * deliver only the corresponding NOTICE. Backward-compatible: the default
 * LoggingNotificationAdapter implements them as no-ops, so the existing binding is
 * unaffected until feature 016 rebinds to the real EmailNotificationAdapter.
 */
export interface MeetingCancelledIntent {
  organizationId: string;
  meetingId: string;
  occurrenceId: string;
  startsAt: Date;
  correlationId: string;
}

export interface MeetingRescheduledIntent {
  organizationId: string;
  meetingId: string;
  occurrenceId: string;
  oldStartsAt: Date;
  newStartsAt: Date;
  correlationId: string;
}

export interface NotificationPort {
  reminderDue(intent: ReminderDueIntent): Promise<void>;
  meetingCancelled(intent: MeetingCancelledIntent): Promise<void>;
  meetingRescheduled(intent: MeetingRescheduledIntent): Promise<void>;
}

export const NOTIFICATION_PORT = Symbol('NOTIFICATION_PORT');

/** Default binding: log the delivery intent only (no email sent). */
@Injectable()
export class LoggingNotificationAdapter implements NotificationPort {
  constructor(private readonly logger: Logger) {}

  async reminderDue(intent: ReminderDueIntent): Promise<void> {
    this.logger.log(
      {
        notification: 'reminder_due_intent',
        organizationId: intent.organizationId,
        meetingId: intent.meetingId,
        occurrenceId: intent.occurrenceId,
        dueAt: intent.dueAt.toISOString(),
        offsetMinutes: intent.offsetMinutes,
        recipientScope: intent.recipientScope,
        channel: intent.channel,
        stale: intent.stale,
        correlationId: intent.correlationId,
      },
      'reminder delivery intent (no send — feature 016 seam)',
    );
  }

  async meetingCancelled(intent: MeetingCancelledIntent): Promise<void> {
    this.logger.log(
      {
        notification: 'meeting_cancelled_intent',
        organizationId: intent.organizationId,
        meetingId: intent.meetingId,
        occurrenceId: intent.occurrenceId,
        correlationId: intent.correlationId,
      },
      'meeting cancelled notice intent (no send — feature 016 seam)',
    );
  }

  async meetingRescheduled(intent: MeetingRescheduledIntent): Promise<void> {
    this.logger.log(
      {
        notification: 'meeting_rescheduled_intent',
        organizationId: intent.organizationId,
        meetingId: intent.meetingId,
        occurrenceId: intent.occurrenceId,
        correlationId: intent.correlationId,
      },
      'meeting rescheduled notice intent (no send — feature 016 seam)',
    );
  }
}
