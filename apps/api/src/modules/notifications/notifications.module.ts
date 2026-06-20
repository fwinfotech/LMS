import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient } from '@repo/database';
import type { Clock, IdGenerator } from '@repo/shared-kernel';

import { CLOCK, ID_GENERATOR } from '../../common/tokens';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { NotificationsPiiAdapter } from './infrastructure/notifications-pii.adapter';

const db = () => getClient('primary');

export interface NotifyInput {
  tenantId: string;
  recipientId: string;
  type: string;
  title: string;
  body?: string;
  data?: Record<string, unknown>;
}

/** In-app notifications (021). The single delivery surface; other features call notify(). Channels =
 *  in-app today; email/push adapters + an outbox→notification subscriber are documented follow-ups. */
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

@ApiTags('notifications')
@Controller({ path: 'notifications', version: '1' })
@UseGuards(JwtAuthGuard)
class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: Principal, @Query('unread') unread?: string) {
    return this.notifications.listMine(user, unread === 'true');
  }

  @Get('unread-count')
  unread(@CurrentUser() user: Principal) {
    return this.notifications.unreadCount(user);
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@CurrentUser() user: Principal, @Param('id') id: string) {
    await this.notifications.markRead(user, id);
  }

  @Post('read-all')
  @HttpCode(204)
  async readAll(@CurrentUser() user: Principal) {
    await this.notifications.markAllRead(user);
  }
}

@Module({
  // ConsentModule provides the SubjectDataRegistry the PII adapter registers against (037).
  imports: [AuthModule, ConsentModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationsPiiAdapter],
  exports: [NotificationsService],
})
export class NotificationsModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly notificationsPii: NotificationsPiiAdapter,
  ) {}

  // Contribute notification PII to 009's export/erasure fan-out so erasure redacts a recipient's
  // free-text title/body and JSON payload (FR-015, 037 store `notifications`).
  onModuleInit(): void {
    this.registry.registerProvider(this.notificationsPii);
    this.registry.registerEraser(this.notificationsPii);
  }
}
