import {
  Controller,
  Get,
  HttpCode,
  Module,
  type OnModuleInit,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { AppConfigService } from '../../config/app-config.service';
import type { Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import { FanOutAnnouncement } from './application/fan-out-announcement.use-case';
import { HandleDomainEvent } from './application/handle-domain-event.use-case';
import { IngestDeliverabilityFeedback } from './application/ingest-deliverability-feedback.use-case';
import { PreferenceLookup } from './application/preference-lookup';
import { FireDueReminders, ScheduleReminders } from './application/reminders.use-case';
import { RunSendTick } from './application/run-send-tick.use-case';
import { SendAnnouncement } from './application/send-announcement.use-case';
import { SendOnChannel } from './application/send-on-channel.use-case';
import { UpdatePreferences } from './application/update-preferences.use-case';
import { PrismaAnnouncementAudienceAdapter } from './infrastructure/audience.adapter';
import { ConsentGateAdapter } from './infrastructure/consent-gate.adapter';
import { NotificationsPiiAdapter } from './infrastructure/notifications-pii.adapter';
import { InAppNotifier } from './infrastructure/notifiers/in-app-notifier';
import {
  LoggingEmailNotifier,
  LoggingPushNotifier,
} from './infrastructure/notifiers/logging-notifier';
import {
  PrismaDeliveryAttemptRepository,
  PrismaNotificationPreferenceRepository,
  PrismaNotificationTemplateRepository,
  PrismaRecipientProfileRepository,
  PrismaReminderScheduleRepository,
  PrismaSuppressionRepository,
} from './infrastructure/prisma-repositories';
import { ProviderCallbackAdapter } from './infrastructure/provider-callback/provider-callback.adapter';
import { PrismaReminderSourceAdapter } from './infrastructure/reminder-source.adapter';
import { TemplateRenderer } from './infrastructure/template-renderer';
import { NotificationsService } from './notifications.service';
import {
  ANNOUNCEMENT_AUDIENCE,
  CONSENT_GATE,
  DELIVERY_ATTEMPT_REPOSITORY,
  MAX_DELIVERY_ATTEMPTS,
  NOTIFICATION_PREFERENCE_REPOSITORY,
  NOTIFICATION_TEMPLATE_REPOSITORY,
  NOTIFIER_PORT_EMAIL,
  NOTIFIER_PORT_IN_APP,
  NOTIFIER_PORT_PUSH,
  RECIPIENT_PROFILE_REPOSITORY,
  REMINDER_SCHEDULE_REPOSITORY,
  REMINDER_SOURCE,
  SUPPRESSION_REPOSITORY,
  TEMPLATE_RENDERER,
} from './notifications.tokens';
import { AnnouncementsController } from './presentation/announcements.controller';
import { NotificationPreferencesController } from './presentation/notification-preferences.controller';
import { ProviderCallbackController } from './presentation/provider-callback.controller';

// Re-exported from the dedicated service file (extracted to break the InAppNotifier import cycle).
export type { NotifyInput } from './notifications.service';
export { NotificationsService } from './notifications.service';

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
  // AuthModule → PolicyService for announcement authz; ConsentModule → ConsentService (contact gate) +
  // the SubjectDataRegistry the PII adapter registers against (037).
  imports: [AuthModule, ConsentModule],
  controllers: [
    NotificationsController,
    NotificationPreferencesController,
    AnnouncementsController,
    ProviderCallbackController,
  ],
  providers: [
    NotificationsService,
    NotificationsPiiAdapter,
    // application use cases
    HandleDomainEvent,
    SendOnChannel,
    RunSendTick,
    UpdatePreferences,
    PreferenceLookup,
    IngestDeliverabilityFeedback,
    SendAnnouncement,
    FanOutAnnouncement,
    ScheduleReminders,
    FireDueReminders,
    // infrastructure adapters bound to ports
    {
      provide: NOTIFICATION_PREFERENCE_REPOSITORY,
      useClass: PrismaNotificationPreferenceRepository,
    },
    { provide: NOTIFICATION_TEMPLATE_REPOSITORY, useClass: PrismaNotificationTemplateRepository },
    { provide: DELIVERY_ATTEMPT_REPOSITORY, useClass: PrismaDeliveryAttemptRepository },
    { provide: SUPPRESSION_REPOSITORY, useClass: PrismaSuppressionRepository },
    { provide: REMINDER_SCHEDULE_REPOSITORY, useClass: PrismaReminderScheduleRepository },
    { provide: RECIPIENT_PROFILE_REPOSITORY, useClass: PrismaRecipientProfileRepository },
    { provide: TEMPLATE_RENDERER, useClass: TemplateRenderer },
    { provide: CONSENT_GATE, useClass: ConsentGateAdapter },
    { provide: ANNOUNCEMENT_AUDIENCE, useClass: PrismaAnnouncementAudienceAdapter },
    { provide: REMINDER_SOURCE, useClass: PrismaReminderSourceAdapter },
    // notifier ports: in-app delegates to 021; email/push default to the LoggingNotifier (research D2)
    { provide: NOTIFIER_PORT_IN_APP, useClass: InAppNotifier },
    { provide: NOTIFIER_PORT_EMAIL, useClass: LoggingEmailNotifier },
    { provide: NOTIFIER_PORT_PUSH, useClass: LoggingPushNotifier },
    // bounded retry (config), the consent-gate adapter's underlying service, the provider-callback adapter
    {
      provide: MAX_DELIVERY_ATTEMPTS,
      useFactory: (config: AppConfigService) => config.notificationsMaxDeliveryAttempts,
      inject: [AppConfigService],
    },
    ConsentGateAdapter,
    ProviderCallbackAdapter,
  ],
  exports: [
    NotificationsService,
    // exported for the worker subscriber + scheduler to drive the same pipeline.
    HandleDomainEvent,
    SendOnChannel,
    RunSendTick,
    FanOutAnnouncement,
    ScheduleReminders,
    FireDueReminders,
    IngestDeliverabilityFeedback,
  ],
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
