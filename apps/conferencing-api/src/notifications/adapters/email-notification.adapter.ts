import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { Logger } from 'nestjs-pino';

import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import type {
  MeetingCancelledIntent,
  MeetingRescheduledIntent,
  NotificationPort,
  ReminderDueIntent,
} from '../../meetings/notification.port.js';
import {
  type DeliveryRecipient,
  NotificationDeliveryService,
} from '../notification-delivery.service.js';
import { NotificationRecipientsService } from '../notification-recipients.service.js';

/**
 * T026/T041 — the real binding for 002's NOTIFICATION_PORT. Implements
 * `reminderDue` (US1), `meetingCancelled` + `meetingRescheduled` (US4). Each
 * resolves the recipient scope, builds the bounded placeholders, and funnels every
 * recipient through `NotificationDelivery.deliver(...)` (exactly-once + NO-LIVE-SEND).
 * The `reminder.fired` audit stays in 002's sweeper, unchanged.
 */
@Injectable()
export class EmailNotificationAdapter implements NotificationPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly delivery: NotificationDeliveryService,
    private readonly recipients: NotificationRecipientsService,
    private readonly logger: Logger,
  ) {}

  async reminderDue(intent: ReminderDueIntent): Promise<void> {
    const ctx = await this.meetingContext(intent.meetingId);
    const recipients = await this.recipients.resolveForMeeting({
      organizationId: intent.organizationId,
      meetingId: intent.meetingId,
      occurrenceId: intent.occurrenceId,
      scope: intent.recipientScope,
    });
    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'MEETING_REMINDER',
      sourceRef: `occurrence:${intent.occurrenceId}`,
      recipients,
      offsetMinutes: intent.offsetMinutes,
      placeholders: {
        meetingTitle: ctx.title,
        organizationName: ctx.organizationName,
        startTime: this.formatTime(intent.dueAt),
        joinUrl: this.joinUrl(intent.occurrenceId),
        hostName: ctx.hostName,
      },
      stale: intent.stale,
      correlationId: intent.correlationId,
      // Ordinary reminders are delivery-log evidence, NOT individually audited (R10).
      auditNotable: false,
    });
  }

  async meetingCancelled(intent: MeetingCancelledIntent): Promise<void> {
    const ctx = await this.meetingContext(intent.meetingId);
    const recipients = await this.recipients.resolveForMeeting({
      organizationId: intent.organizationId,
      meetingId: intent.meetingId,
      occurrenceId: intent.occurrenceId,
      scope: 'ALL',
    });
    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'MEETING_CANCELLED',
      sourceRef: `occurrence:${intent.occurrenceId}:cancelled`,
      recipients,
      placeholders: {
        meetingTitle: ctx.title,
        organizationName: ctx.organizationName,
        startTime: this.formatTime(intent.startsAt),
      },
      correlationId: intent.correlationId,
      auditNotable: true,
    });
  }

  async meetingRescheduled(intent: MeetingRescheduledIntent): Promise<void> {
    const ctx = await this.meetingContext(intent.meetingId);
    const recipients = await this.recipients.resolveForMeeting({
      organizationId: intent.organizationId,
      meetingId: intent.meetingId,
      occurrenceId: intent.occurrenceId,
      scope: 'ALL',
    });
    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'MEETING_RESCHEDULED',
      sourceRef: `occurrence:${intent.occurrenceId}:rescheduled:${intent.newStartsAt.getTime()}`,
      recipients,
      placeholders: {
        meetingTitle: ctx.title,
        organizationName: ctx.organizationName,
        startTime: this.formatTime(intent.oldStartsAt),
        newStartTime: this.formatTime(intent.newStartsAt),
        joinUrl: this.joinUrl(intent.occurrenceId),
      },
      correlationId: intent.correlationId,
      auditNotable: true,
    });
  }

  /** Resolve the meeting title + org name + host name for placeholder fill. */
  private async meetingContext(
    meetingId: string,
  ): Promise<{ title: string; organizationName: string; hostName: string }> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        title: true,
        hostAccountId: true,
        organization: { select: { name: true } },
      },
    });
    if (meeting === null) {
      this.logger.warn({ meetingId }, 'notification context: meeting not found');
      return { title: 'your meeting', organizationName: 'VideoMeet', hostName: 'Host' };
    }
    const host = await this.prisma.account.findUnique({
      where: { id: meeting.hostAccountId },
      select: { displayName: true },
    });
    return {
      title: meeting.title,
      organizationName: meeting.organization.name,
      hostName: host?.displayName ?? 'Host',
    };
  }

  private joinUrl(occurrenceId: string): string {
    return `${this.env.meetingsJoinBaseUrl}/join/${occurrenceId}`;
  }

  private formatTime(at: Date): string {
    return at.toISOString();
  }

  /** Shared by the certificate adapter for a single account recipient. */
  static singleRecipient(recipient: DeliveryRecipient): DeliveryRecipient[] {
    return [recipient];
  }
}
