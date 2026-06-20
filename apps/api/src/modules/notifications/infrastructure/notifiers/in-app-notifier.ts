import { Injectable } from '@nestjs/common';

import type { InAppNotifierPort } from '../../domain/ports';
import { NotificationsService } from '../../notifications.service';

/**
 * 033 — InAppNotifier. The in-app channel delegates to 021's `NotificationsService.notify` (the single
 * in-app delivery surface, reused unchanged) so the notification appears in the recipient's in-app center.
 */
@Injectable()
export class InAppNotifier implements InAppNotifierPort {
  constructor(private readonly notifications: NotificationsService) {}

  async create(input: {
    tenantId: string;
    recipientId: string;
    type: string;
    title: string;
    body: string;
    data?: Record<string, unknown>;
  }): Promise<{ id: string }> {
    return this.notifications.notify({
      tenantId: input.tenantId,
      recipientId: input.recipientId,
      type: input.type,
      title: input.title,
      body: input.body,
      data: input.data,
    });
  }
}
