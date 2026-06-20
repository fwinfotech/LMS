import { Injectable } from '@nestjs/common';

import { NotificationsService } from '../../notifications/notifications.service';
import type { SupportNotifierPort, TicketNotification } from '../domain/ports';
import { SUPPORT_NOTIFICATION_TYPE } from '../support.config';

const TITLE: Record<TicketNotification['changeKind'], string> = {
  reply: 'New reply on your support ticket',
  assigned: 'Your support ticket was assigned',
  status: 'Your support ticket status changed',
};

/**
 * Support notifier (054 → 021/033). A pure producer: it maps a ticket update to a single
 * `NotificationsService.notify` call targeting the AFFECTED requester. The payload is IDS ONLY — the
 * ticket id, change kind, and (for a status change) the new status — never the reply body or any PII
 * (Art. XIV). 033's outbox subscriber later adopts the `TicketUpdated` event the repo emits.
 */
@Injectable()
export class SupportNotifier implements SupportNotifierPort {
  constructor(private readonly notifications: NotificationsService) {}

  async notifyTicketUpdate(n: TicketNotification): Promise<void> {
    await this.notifications.notify({
      tenantId: n.tenantId,
      recipientId: n.recipientId,
      type: SUPPORT_NOTIFICATION_TYPE,
      title: TITLE[n.changeKind],
      data: {
        ticketId: n.ticketId,
        changeKind: n.changeKind,
        ...(n.toStatus ? { toStatus: n.toStatus } : {}),
      },
    });
  }
}
