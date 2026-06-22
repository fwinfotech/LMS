import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { DatabaseModule } from '../database/database.module';
import { CALENDAR_SYNC_PORT } from '../meetings/calendar-sync.port';
import { RbacModule } from '../rbac/rbac.module';
import { CalendarReconcilerService } from './calendar/calendar-reconciler.service';
import { ConnectionsController } from './calendar/connections.controller';
import { ConnectionsService } from './calendar/connections.service';
import { InboundCalendarController } from './calendar/inbound-calendar.controller';
import { InboundCalendarService } from './calendar/inbound-calendar.service';
import { MockCalendarSyncAdapter } from './calendar/mock-calendar-sync.adapter';
import { CONNECTOR_PORT, NoopConnectorAdapter } from './connectors/noop-connector.adapter';
import { CredentialsController } from './credentials/credentials.controller';
import { CredentialsService } from './credentials/credentials.service';
import { IntegrationEventBus } from './integration-event-bus';
import { MachineAuthService } from './machine-auth.service';
import { OAuthTokenController } from './oauth-token.controller';
import { DeliveriesController } from './webhooks/deliveries.controller';
import { DeliveriesService } from './webhooks/deliveries.service';
import { SubscriptionsController } from './webhooks/subscriptions.controller';
import { SubscriptionsService } from './webhooks/subscriptions.service';
import { WebhookDispatchSweeper } from './webhooks/webhook-dispatch.sweeper';
import { MockWebhookSenderAdapter, WEBHOOK_SENDER_PORT } from './webhooks/webhook-sender.port';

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
  exports: [IntegrationEventBus, MachineAuthService, CALENDAR_SYNC_PORT, MockCalendarSyncAdapter],
})
export class IntegrationsModule {}
