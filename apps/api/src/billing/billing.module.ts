import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { PRISMA } from '../database/database.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { seedBillingCatalog } from './billing-catalog.seed.js';
import {
  BILLING_NOTIFICATION_PORT,
  LoggingBillingNotificationAdapter,
} from './billing-notification.port.js';
import { BillingTrialSweeper } from './billing-trial.sweeper.js';
import { EntitlementService } from './entitlement.service.js';
import { EntitlementsController } from './entitlements.controller.js';
import { AddOnsController } from './add-ons.controller.js';
import { AddOnsService } from './add-ons.service.js';
import { InvoiceIssuer } from './invoice-issuer.service.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { PlansController } from './plans.controller.js';
import { PlansService } from './plans.service.js';
import { SeatsController } from './seats.controller.js';
import { SeatsService } from './seats.service.js';
import { SubscriptionController } from './subscription.controller.js';
import { SubscriptionService } from './subscription.service.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';
import {
  MockRazorpayAdapter,
  PAYMENT_PROCESSOR_PORT,
} from './payment-processor.port.js';
import { FilePlanLimitsAdapter } from './limits/file-plan-limits.adapter.js';
import { MediaCapacityAdapter } from './limits/media-capacity.adapter.js';
import { PlanLimitsAdapter } from './limits/plan-limits.adapter.js';
import { RoomCapacityAdapter } from './limits/room-capacity.adapter.js';
import { PLAN_LIMITS_PORT } from '../meetings/plan-limits.port.js';
import { ROOM_CAPACITY_PORT } from '../lobby/room-capacity.port.js';
import { MEDIA_CAPACITY_PORT } from '../media/media-capacity.port.js';
import { FILE_PLAN_LIMITS_PORT } from '../files/file-plan-limits.port.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BillingNotificationAdapter } from '../notifications/adapters/billing-notification.adapter.js';

/**
 * T018/T035 — BillingModule (feature 015), the owned commercial module (a 009/014
 * SIBLING). Composes the owned read/write surfaces (plans, subscription, seats,
 * add-ons, invoices, entitlements, webhooks) + the server-authoritative
 * trial/period/grant sweeper + the four FROZEN plan-limit adapters, over the
 * existing 001/RBAC + 009 audit stack.
 *
 * It REUSES — does not redefine — the AuditRecorder (AuditModule, the live 009
 * hash-chained store), the @OrgScoped + @RequirePermission + TenantPrismaService +
 * privileged-MFA gate (RbacModule/001), and the public token-in-handler pattern
 * (AuthModule). It imports ONLY Rbac/Auth/Audit — NEVER a consuming module — so the
 * import graph (consumer → BillingModule) stays acyclic.
 *
 * It EXPORTS the four frozen port symbols bound to the billing adapters so the four
 * consuming modules (meetings 002 / lobby 003 / media 004 / files 010) repoint their
 * bindings via the proven useExisting/cross-module pattern (the 014 AdminRetentionModule
 * precedent); each port INTERFACE and each consuming feature's enforcement is UNCHANGED.
 */
@Module({
  imports: [RbacModule, AuthModule, AuditModule, NotificationsModule],
  controllers: [
    PlansController,
    SubscriptionController,
    SeatsController,
    AddOnsController,
    InvoicesController,
    EntitlementsController,
    WebhooksController,
  ],
  providers: [
    EntitlementService,
    PlansService,
    SubscriptionService,
    SeatsService,
    AddOnsService,
    InvoicesService,
    InvoiceIssuer,
    WebhooksService,
    BillingTrialSweeper,
    MockRazorpayAdapter,
    { provide: PAYMENT_PROCESSOR_PORT, useExisting: MockRazorpayAdapter },
    // Feature 016 (T059): BILLING_NOTIFICATION_PORT is rebound from the default
    // LoggingBillingNotificationAdapter to the real BillingNotificationAdapter (provided by
    // the imported NotificationsModule). The notify interface is UNCHANGED; the intent
    // carries only org+kind+correlationId (already finance/PII-free — no card data path).
    // LoggingBillingNotificationAdapter stays as the documented no-op default.
    LoggingBillingNotificationAdapter,
    { provide: BILLING_NOTIFICATION_PORT, useExisting: BillingNotificationAdapter },
    // The four real org-backed plan-limit adapters + bindings to the FROZEN port symbols.
    PlanLimitsAdapter,
    RoomCapacityAdapter,
    MediaCapacityAdapter,
    FilePlanLimitsAdapter,
    { provide: PLAN_LIMITS_PORT, useExisting: PlanLimitsAdapter },
    { provide: ROOM_CAPACITY_PORT, useExisting: RoomCapacityAdapter },
    { provide: MEDIA_CAPACITY_PORT, useExisting: MediaCapacityAdapter },
    { provide: FILE_PLAN_LIMITS_PORT, useExisting: FilePlanLimitsAdapter },
  ],
  exports: [
    EntitlementService,
    PLAN_LIMITS_PORT,
    ROOM_CAPACITY_PORT,
    MEDIA_CAPACITY_PORT,
    FILE_PLAN_LIMITS_PORT,
  ],
})
export class BillingModule implements OnModuleInit {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Idempotently seed the platform Plan + AddOn catalogs at boot (upsert by key)
   * so the catalog/quote + entitlement + seam surfaces have data. Re-running never
   * duplicates.
   */
  async onModuleInit(): Promise<void> {
    await seedBillingCatalog(this.prisma);
  }
}
