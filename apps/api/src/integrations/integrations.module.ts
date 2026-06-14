import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { DatabaseModule } from '../database/database.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { CALENDAR_SYNC_PORT } from '../meetings/calendar-sync.port.js';
import { ConnectionsController } from './calendar/connections.controller.js';
import { ConnectionsService } from './calendar/connections.service.js';
import { CalendarReconcilerService } from './calendar/calendar-reconciler.service.js';
import { InboundCalendarController } from './calendar/inbound-calendar.controller.js';
import { InboundCalendarService } from './calendar/inbound-calendar.service.js';
import { MockCalendarSyncAdapter } from './calendar/mock-calendar-sync.adapter.js';
import {
  CONNECTOR_PORT,
  NoopConnectorAdapter,
} from './connectors/noop-connector.adapter.js';
import { CredentialsController } from './credentials/credentials.controller.js';
import { CredentialsService } from './credentials/credentials.service.js';
import { IntegrationEventBus } from './integration-event-bus.js';
import { MachineAuthService } from './machine-auth.service.js';
import { OAuthTokenController } from './oauth-token.controller.js';
import { DeliveriesController } from './webhooks/deliveries.controller.js';
import { DeliveriesService } from './webhooks/deliveries.service.js';
import { SubscriptionsController } from './webhooks/subscriptions.controller.js';
import { SubscriptionsService } from './webhooks/subscriptions.service.js';
import { WebhookDispatchSweeper } from './webhooks/webhook-dispatch.sweeper.js';
import {
  MockWebhookSenderAdapter,
  WEBHOOK_SENDER_PORT,
} from './webhooks/webhook-sender.port.js';

/**
 * T015 — IntegrationsModule (feature 019), a 015/016-sibling. Imports the auth /
 * rbac / audit / billing(entitlements) / database stack; provides the
 * IntegrationEventBus fan-out seam, the MockWebhookSenderAdapter (no live POST),
 * and the MockCalendarSyncAdapter bound to CALENDAR_SYNC_PORT (the REAL adapter
 * FILLING the 002 seam, interface UNCHANGED). It EXPORTS CALENDAR_SYNC_PORT +
 * IntegrationEventBus so MeetingsModule can import it to rebind the calendar seam
 * and feed the bus (the 011/015/016 cross-module rebinding precedent). The import
 * graph is acyclic: IntegrationsModule imports billing/audit/auth/rbac;
 * MeetingsModule imports IntegrationsModule (one direction).
 *
 * The webhook dispatch sweeper is server-authoritative (Article X) — disabled
 * under NODE_ENV=test and exercised by direct invocation.
 */
@Module({
  imports: [DatabaseModule, AuditModule, AuthModule, RbacModule, BillingModule],
  controllers: [
    CredentialsController,
    OAuthTokenController,
    SubscriptionsController,
    DeliveriesController,
    ConnectionsController,
    InboundCalendarController,
  ],
  providers: [
    IntegrationEventBus,
    MachineAuthService,
    CredentialsService,
    SubscriptionsService,
    DeliveriesService,
    WebhookDispatchSweeper,
    ConnectionsService,
    CalendarReconcilerService,
    InboundCalendarService,
    MockWebhookSenderAdapter,
    { provide: WEBHOOK_SENDER_PORT, useExisting: MockWebhookSenderAdapter },
    MockCalendarSyncAdapter,
    { provide: CALENDAR_SYNC_PORT, useExisting: MockCalendarSyncAdapter },
    NoopConnectorAdapter,
    { provide: CONNECTOR_PORT, useExisting: NoopConnectorAdapter },
  ],
  exports: [
    IntegrationEventBus,
    MachineAuthService,
    CALENDAR_SYNC_PORT,
    MockCalendarSyncAdapter,
  ],
})
export class IntegrationsModule {}
