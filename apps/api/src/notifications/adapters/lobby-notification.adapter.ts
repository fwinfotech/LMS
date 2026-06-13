import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import type {
  LobbyNotificationPort,
  SomeoneWaitingIntent,
} from '../../lobby/lobby-notification.port.js';
import { waitingCoalesceSourceRef } from '../notification-dedupe.js';
import { NotificationDeliveryService } from '../notification-delivery.service.js';
import { NotificationRecipientsService } from '../notification-recipients.service.js';

/**
 * T031 — the real binding for 003's LOBBY_NOTIFICATION_PORT. Resolves the host
 * recipient, builds the coalescing-bucket sourceRef (R5 — repeated arrivals within
 * WAITING_COALESCE_WINDOW_SEC collapse to one alert via the dedupe key), and delivers
 * one SOMEONE_WAITING alert. The in-app real-time queue (003) is untouched.
 */
@Injectable()
export class LobbyNotificationAdapter implements LobbyNotificationPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly delivery: NotificationDeliveryService,
    private readonly recipients: NotificationRecipientsService,
  ) {}

  async someoneWaiting(intent: SomeoneWaitingIntent): Promise<void> {
    const host = await this.recipients.resolveHost(
      intent.organizationId,
      intent.meetingId,
    );
    if (host === null) return; // no host resolvable — nothing to alert

    const meeting = await this.prisma.meeting.findUnique({
      where: { id: intent.meetingId },
      select: { title: true },
    });

    const sourceRef = waitingCoalesceSourceRef(
      intent.meetingId,
      intent.arrivedAt.getTime(),
      this.env.waitingCoalesceWindowSec,
    );

    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'SOMEONE_WAITING',
      sourceRef,
      recipients: [host],
      placeholders: {
        hostName: host.displayName ?? 'Host',
        meetingTitle: meeting?.title ?? 'your meeting',
        joinUrl: `${this.env.meetingsJoinBaseUrl}/meetings/${intent.meetingId}`,
      },
      correlationId: intent.correlationId,
      // Notable host alert — audited (R10).
      auditNotable: true,
    });
  }
}
