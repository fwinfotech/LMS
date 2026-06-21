import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../../database/database.module.js';
import type {
  RecordingNotificationPort,
  RecordingStartedIntent,
} from '../../recording/recording-notification.port.js';
import { NotificationDeliveryService } from '../notification-delivery.service.js';
import { NotificationRecipientsService } from '../notification-recipients.service.js';

/**
 * T044 — the real binding for 008's RECORDING_NOTIFICATION_PORT. Delivers one
 * RECORDING_STARTED alert per participant, dedupe-keyed per recording start (a
 * re-fired start → same key → no second send).
 */
@Injectable()
export class RecordingNotificationAdapter implements RecordingNotificationPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly delivery: NotificationDeliveryService,
    private readonly recipients: NotificationRecipientsService,
  ) {}

  async recordingStarted(intent: RecordingStartedIntent): Promise<void> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: intent.meetingId },
      select: { title: true, organization: { select: { name: true } } },
    });
    const participants = await this.recipients.resolveForMeeting({
      organizationId: intent.organizationId,
      meetingId: intent.meetingId,
      scope: 'PARTICIPANTS',
    });

    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'RECORDING_STARTED',
      sourceRef: `recording:${intent.recordingId}`,
      recipients: participants,
      placeholders: {
        meetingTitle: meeting?.title ?? 'your meeting',
        organizationName: meeting?.organization.name ?? 'VideoMeet',
      },
      correlationId: intent.correlationId,
      auditNotable: true,
    });
  }
}
