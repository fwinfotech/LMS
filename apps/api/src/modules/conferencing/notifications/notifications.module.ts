import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { OrgBrandingNotificationAdapter } from '../branding/adapters/org-branding-notification.adapter';
import { BrandingSeamModule } from '../branding/branding-seam.module';
import { EmailModule } from '../email/email.module';
import { MessagingModule } from '../messaging/messaging.module';
import { RbacModule } from '../rbac/rbac.module';
import { BillingNotificationAdapter } from './adapters/billing-notification.adapter';
import { CertificateNotificationAdapter } from './adapters/certificate-notification.adapter';
import { EmailNotificationAdapter } from './adapters/email-notification.adapter';
import { LobbyNotificationAdapter } from './adapters/lobby-notification.adapter';
import { RecordingNotificationAdapter } from './adapters/recording-notification.adapter';
import { ChannelPolicyController } from './channel-policy.controller';
import { ChannelPolicyService } from './channel-policy.service';
import { ChannelPolicyAdminService } from './channel-policy-admin.service';
import { ContactOptInController } from './contact-opt-in.controller';
import { ContactOptInService } from './contact-opt-in.service';
import { MessagingNotificationAdapter } from './messaging-notification.adapter';
import { NotificationDeliveryService } from './notification-delivery.service';
import { NotificationLeadTimeController } from './notification-lead-time.controller';
import { NotificationLeadTimeService } from './notification-lead-time.service';
import { NotificationLogController } from './notification-log.controller';
import { NotificationLogService } from './notification-log.service';
import { NotificationRecipientsService } from './notification-recipients.service';
import { NotificationRenderService } from './notification-render.service';
import { NotificationTemplateController } from './notification-template.controller';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationWebhookController } from './notification-webhook.controller';
import { NotificationWebhookService } from './notification-webhook.service';
import {
  COMMUNICATION_PREFERENCE_PORT,
  DefaultCommunicationPreferenceAdapter,
} from './ports/communication-preference.port';
import {
  DefaultNotificationBrandingAdapter,
  NOTIFICATION_BRANDING_PORT,
} from './ports/notification-branding.port';
import {
  DefaultRecipientLocaleAdapter,
  RECIPIENT_LOCALE_PORT,
} from './ports/recipient-locale.port';
import { RecipientContactResolver } from './recipient-contact.resolver';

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
  // Feature 017 (T048) — import the dependency-light BrandingSeamModule and rebind
  // NOTIFICATION_BRANDING_PORT to the org-backed adapter at THIS (the consumer's)
  // declaration site so NotificationRenderService's injector resolves the org branding.
  // BrandingSeamModule is a leaf (PRISMA + API_ENV only) — no cycle.
  // Feature 025 — import the @Global leaf MessagingModule (MESSAGING_PORT) so the delivery
  // SMS/WHATSAPP legs route through the no-live-send dev outbox / provider stub. Imported for
  // clarity (it is @Global); the import edge is one-directional (notifications → messaging),
  // so the graph stays acyclic.
  imports: [RbacModule, AuthModule, AuditModule, EmailModule, MessagingModule, BrandingSeamModule],
  controllers: [
    NotificationTemplateController,
    NotificationLeadTimeController,
    NotificationLogController,
    NotificationWebhookController,
    // Feature 025 — the admin opt-in + channel-policy surfaces (notification:read/manage).
    ContactOptInController,
    ChannelPolicyController,
  ],
  providers: [
    // Core delivery + supporting services.
    NotificationDeliveryService,
    // Feature 025 — channel fan-out singletons (root PRISMA) + the messaging adapter + the
    // request-scoped admin opt-in / channel-policy services.
    ChannelPolicyService,
    RecipientContactResolver,
    MessagingNotificationAdapter,
    ContactOptInService,
    ChannelPolicyAdminService,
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
    // Feature 017 (T048) — the default plain-shell adapter stays provided (the safe
    // default / parity baseline), but the port is now REBOUND to the org-backed adapter
    // (from BrandingSeamModule) so configured orgs get logo/colors/footer in the shell.
    DefaultNotificationBrandingAdapter,
    {
      provide: NOTIFICATION_BRANDING_PORT,
      useExisting: OrgBrandingNotificationAdapter,
    },
  ],
  exports: [
    EmailNotificationAdapter,
    LobbyNotificationAdapter,
    RecordingNotificationAdapter,
    CertificateNotificationAdapter,
    BillingNotificationAdapter,
    // Feature 017 (T015) — export the branding-port symbol so BrandingModule (the
    // consumer) can rebind it via useExisting to the OrgBrandingNotificationAdapter.
    // The default binding stays the plain-shell adapter until BrandingModule overrides.
    NOTIFICATION_BRANDING_PORT,
    // Feature 022 — export the delivery + recipient-resolution seams so the breach
    // dispatcher (BreachModule) consumes them UNCHANGED (the frozen-seam reuse, Article XI).
    NotificationDeliveryService,
    NotificationRecipientsService,
  ],
})
export class NotificationsModule {}
