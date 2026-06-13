import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import type {
  CertificateNotificationPort,
  CertificateReadyIntent,
  SessionFollowUpIntent,
} from '../../attendance/certificate-notification.port.js';
import {
  NotificationDeliveryService,
  type DeliveryRecipient,
} from '../notification-delivery.service.js';
import { NotificationRecipientsService } from '../notification-recipients.service.js';

/**
 * T045 — the real binding for 013's CERTIFICATE_NOTIFICATION_PORT.
 * `certificateReady` (US7) delivers one CERTIFICATE_READY to the subject, deduped
 * per (subject, certificate). `sessionFollowUp` (US5) delivers a NO_SHOW_FOLLOW_UP
 * to an absent subject or a FEEDBACK_REQUEST to a present subject, deduped per
 * (occurrence/session, recipient).
 */
@Injectable()
export class CertificateNotificationAdapter
  implements CertificateNotificationPort
{
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly delivery: NotificationDeliveryService,
    private readonly recipients: NotificationRecipientsService,
  ) {}

  async certificateReady(intent: CertificateReadyIntent): Promise<void> {
    const recipient = await this.resolveRecipient(
      intent.subjectAccountId,
      intent.subjectGuestId,
    );
    if (recipient === null) return;

    const meeting = await this.prisma.meeting.findUnique({
      where: { id: intent.meetingId },
      select: { title: true, organization: { select: { name: true } } },
    });

    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: 'CERTIFICATE_READY',
      sourceRef: `certificate:${intent.certificateId}`,
      recipients: [recipient],
      placeholders: {
        participantName: recipient.displayName ?? 'Participant',
        meetingTitle: meeting?.title ?? 'your session',
        organizationName: meeting?.organization.name ?? 'VideoMeet',
        certificateUrl: `${this.env.meetingsJoinBaseUrl}/certificates/${intent.certificateId}`,
      },
      correlationId: intent.correlationId,
      auditNotable: true,
    });
  }

  async sessionFollowUp(intent: SessionFollowUpIntent): Promise<void> {
    const recipient = await this.resolveRecipient(
      intent.recipientAccountId,
      intent.recipientGuestId,
    );
    if (recipient === null) return;

    const meeting = await this.prisma.meeting.findUnique({
      where: { id: intent.meetingId },
      select: { title: true, organization: { select: { name: true } } },
    });

    const kind = intent.verdict === 'ABSENT' ? 'NO_SHOW_FOLLOW_UP' : 'FEEDBACK_REQUEST';
    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind,
      sourceRef: `session:${intent.sessionId}:${kind}`,
      recipients: [recipient],
      placeholders: {
        participantName: recipient.displayName ?? 'Participant',
        meetingTitle: meeting?.title ?? 'your session',
        organizationName: meeting?.organization.name ?? 'VideoMeet',
      },
      correlationId: intent.correlationId,
      // No-show + feedback are notable enough to audit (R10).
      auditNotable: true,
    });
  }

  private async resolveRecipient(
    accountId: string | null | undefined,
    guestId: string | null | undefined,
  ): Promise<DeliveryRecipient | null> {
    if (accountId !== null && accountId !== undefined) {
      return this.recipients.accountRecipient(accountId);
    }
    if (guestId !== null && guestId !== undefined) {
      return this.recipients.guestRecipient(guestId);
    }
    return null;
  }
}
