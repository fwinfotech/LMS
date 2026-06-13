import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { EmailModule } from '../email/email.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { BillingNotificationAdapter } from './adapters/billing-notification.adapter.js';
import { CertificateNotificationAdapter } from './adapters/certificate-notification.adapter.js';
import { EmailNotificationAdapter } from './adapters/email-notification.adapter.js';
import { LobbyNotificationAdapter } from './adapters/lobby-notification.adapter.js';
import { RecordingNotificationAdapter } from './adapters/recording-notification.adapter.js';
import { NotificationDeliveryService } from './notification-delivery.service.js';
import { NotificationLeadTimeController } from './notification-lead-time.controller.js';
import { NotificationLeadTimeService } from './notification-lead-time.service.js';
import { NotificationLogController } from './notification-log.controller.js';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationRecipientsService } from './notification-recipients.service.js';
import { NotificationRenderService } from './notification-render.service.js';
import { NotificationTemplateController } from './notification-template.controller.js';
import { NotificationTemplateService } from './notification-template.service.js';
import { NotificationWebhookController } from './notification-webhook.controller.js';
import { NotificationWebhookService } from './notification-webhook.service.js';
import {
  COMMUNICATION_PREFERENCE_PORT,
  DefaultCommunicationPreferenceAdapter,
} from './ports/communication-preference.port.js';
import {
  DefaultNotificationBrandingAdapter,
  NOTIFICATION_BRANDING_PORT,
} from './ports/notification-branding.port.js';
import {
  DefaultRecipientLocaleAdapter,
  RECIPIENT_LOCALE_PORT,
} from './ports/recipient-locale.port.js';

/**
 * T025 — NotificationsModule (feature 016). Owns notification DELIVERY: the
 * exactly-once delivery core, the render service, the five real delivery adapters,
 * the three consumed-seam ports (recipient locale 001/014, comm preference 012,
 * branding 017 — safe defaults), and the template/lead-time/log/webhook
 * surfaces. Imports ONLY RbacModule (TenantPrismaService) + AuthModule + AuditModule
 * (AuditRecorder) + EmailModule (EMAIL_PORT) — NEVER a consuming module — so the
 * import graph (consumer → NotificationsModule) stays acyclic, matching the
 * billing/admin-retention precedent.
 *
 * It EXPORTS the five real adapters so the seam-owning modules (meetings 002 /
 * lobby 003 / recording 008 / attendance 013 / billing 015) import this module and
 * rebind ONLY the binding via `useExisting`; each port INTERFACE and each consuming
 * feature's enforcement is UNCHANGED.
 */
@Module({
  imports: [RbacModule, AuthModule, AuditModule, EmailModule],
  controllers: [
    NotificationTemplateController,
    NotificationLeadTimeController,
    NotificationLogController,
    NotificationWebhookController,
  ],
  providers: [
    // Core delivery + supporting services.
    NotificationDeliveryService,
    NotificationRenderService,
    NotificationRecipientsService,
    NotificationTemplateService,
    NotificationLeadTimeService,
    NotificationLogService,
    NotificationWebhookService,
    // The five real delivery adapters (bound by the seam-owning modules via useExisting).
    EmailNotificationAdapter,
    LobbyNotificationAdapter,
    RecordingNotificationAdapter,
    CertificateNotificationAdapter,
    BillingNotificationAdapter,
    // The three consumed-seam ports with safe-default adapters (001/012/017 repoint later).
    DefaultRecipientLocaleAdapter,
    { provide: RECIPIENT_LOCALE_PORT, useExisting: DefaultRecipientLocaleAdapter },
    DefaultCommunicationPreferenceAdapter,
    {
      provide: COMMUNICATION_PREFERENCE_PORT,
      useExisting: DefaultCommunicationPreferenceAdapter,
    },
    DefaultNotificationBrandingAdapter,
    {
      provide: NOTIFICATION_BRANDING_PORT,
      useExisting: DefaultNotificationBrandingAdapter,
    },
  ],
  exports: [
    EmailNotificationAdapter,
    LobbyNotificationAdapter,
    RecordingNotificationAdapter,
    CertificateNotificationAdapter,
    BillingNotificationAdapter,
  ],
})
export class NotificationsModule {}
