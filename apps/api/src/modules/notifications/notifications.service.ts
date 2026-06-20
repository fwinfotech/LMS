import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../common/tokens';
import type { Principal } from '../auth/application/policy.service';

const db = () => getClient('primary');

export interface NotifyInput {
  tenantId: string;
  recipientId: string;
  type: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
}

/**
 * In-app notifications (021). The single in-app delivery surface; 033 drives it from the outbox subscriber
 * (the InAppNotifier delegates here) and adds email/push channels, preferences, templates, delivery
 * tracking, suppression and reminders around it. Extracted into its own file so the InAppNotifier adapter
 * can import the concrete class without a circular import through `notifications.module.ts` (Art. XII).
 */
@Injectable()
export class NotificationsService {
  constructor(
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async notify(input: NotifyInput): Promise<{ id: string }> {
    const id = this.ids.uuid();
    await db().notification.create({
      data: {
        id,
        tenantId: input.tenantId,
        recipientId: input.recipientId,
        type: input.type,
        title: input.title,
        body: input.body ?? '',
        data: (input.data ?? {}) as object,
      },
    });
    return { id };
  }

  async listMine(actor: Principal, unreadOnly: boolean) {
    const rows = await db().notification.findMany({
      where: {
        tenantId: actor.tenantId,
        recipientId: actor.accountId,
        ...(unreadOnly ? { readAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      read: n.readAt !== null,
      createdAt: n.createdAt.toISOString(),
    }));
  }

  async unreadCount(actor: Principal): Promise<{ count: number }> {
    const count = await db().notification.count({
      where: { tenantId: actor.tenantId, recipientId: actor.accountId, readAt: null },
    });
    return { count };
  }

  async markRead(actor: Principal, id: string): Promise<void> {
    await db().notification.updateMany({
      where: { id, tenantId: actor.tenantId, recipientId: actor.accountId, readAt: null },
      data: { readAt: this.clock.now() },
    });
  }

  async markAllRead(actor: Principal): Promise<void> {
    await db().notification.updateMany({
      where: { tenantId: actor.tenantId, recipientId: actor.accountId, readAt: null },
      data: { readAt: this.clock.now() },
    });
  }
}
