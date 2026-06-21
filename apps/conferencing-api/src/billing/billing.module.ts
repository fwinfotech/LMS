import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { FILE_PLAN_LIMITS_PORT } from '../files/file-plan-limits.port.js';
import { ROOM_CAPACITY_PORT } from '../lobby/room-capacity.port.js';
import { MEDIA_CAPACITY_PORT } from '../media/media-capacity.port.js';
import { PLAN_LIMITS_PORT } from '../meetings/plan-limits.port.js';
import { BillingNotificationAdapter } from '../notifications/adapters/billing-notification.adapter.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RbacModule } from '../rbac/rbac.module.js';
import { AddOnsController } from './add-ons.controller.js';
import { AddOnsService } from './add-ons.service.js';
import { seedBillingCatalog } from './billing-catalog.seed.js';
import { seedBillingCost } from './billing-cost.seed.js';
import {
  BILLING_NOTIFICATION_PORT,
  LoggingBillingNotificationAdapter,
} from './billing-notification.port.js';
import { BillingTrialSweeper } from './billing-trial.sweeper.js';
import { BillingUsageService } from './billing-usage.service.js';
import { CogsRefreshSweeper } from './cogs-refresh.sweeper.js';
import { CouponsController } from './coupons.controller.js';
import { CouponDiscountResolver, CouponsService } from './coupons.service.js';
import { CreditNotesController } from './credit-notes.controller.js';
import { CreditNotesService } from './credit-notes.service.js';
import { DunningService } from './dunning.service.js';
import { DunningSweeper } from './dunning.sweeper.js';
import { EInvoiceController } from './einvoice.controller.js';
import { EINVOICE_PORT, MockEInvoiceAdapter } from './einvoice.port.js';
import { EInvoiceService } from './einvoice.service.js';
import { EntitlementService } from './entitlement.service.js';
import { EntitlementsController } from './entitlements.controller.js';
import { GstInvoicingService } from './gst-invoicing.service.js';
import { GstProfileController } from './gst-profile.controller.js';
import { GstProfileService } from './gst-profile.service.js';
import { InvoiceIssuer } from './invoice-issuer.service.js';
// Feature 024 — GST-compliant invoicing (extends 015 in place; no new module).
import { InvoiceTaxCalculator } from './invoice-tax-calculator.js';
import { InvoicesController } from './invoices.controller.js';
import { InvoicesService } from './invoices.service.js';
import { FilePlanLimitsAdapter } from './limits/file-plan-limits.adapter.js';
import { MediaCapacityAdapter } from './limits/media-capacity.adapter.js';
import { PlanLimitsAdapter } from './limits/plan-limits.adapter.js';
import { RoomCapacityAdapter } from './limits/room-capacity.adapter.js';
// Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning + coupons;
// extends 015/024 in place, no new module — the 024 precedent).
import { MeteredUsageRecorder } from './metered-usage-recorder.service.js';
import { MockRazorpayAdapter, PAYMENT_PROCESSOR_PORT } from './payment-processor.port.js';
import { PlansController } from './plans.controller.js';
import { PlansService } from './plans.service.js';
import { SeatsController } from './seats.controller.js';
import { SeatsService } from './seats.service.js';
import { SubscriptionController } from './subscription.controller.js';
import { SubscriptionService } from './subscription.service.js';
import { BillingUsageController } from './usage.controller.js';
import { UsageMeterSweeper } from './usage-meter.sweeper.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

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
    // Feature 024 — GST profile, credit notes, e-invoice/IRN surfaces.
    GstProfileController,
    CreditNotesController,
    EInvoiceController,
    // Feature 040 — coupon redeem/catalog + usage/COGS/dunning read surfaces.
    CouponsController,
    BillingUsageController,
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
    // Feature 024 — the pure tax calculator + the non-request-scoped GST invoicing service
    // (gap-free numbering + credit notes) + the request-scoped profile/credit-note/e-invoice
    // services + the deterministic e-invoice adapter bound to EINVOICE_PORT. All extend the
    // 015 issuer in place; no new module import → no cycle.
    InvoiceTaxCalculator,
    GstInvoicingService,
    GstProfileService,
    CreditNotesService,
    EInvoiceService,
    MockEInvoiceAdapter,
    { provide: EINVOICE_PORT, useExisting: MockEInvoiceAdapter },
    // Feature 040 — monetization depth providers. The CouponDiscountResolver is NON-request-scoped
    // (the InvoiceIssuer, a singleton, depends on it); CouponsService + BillingUsageService are
    // request-scoped (they read through the tenant client). The three sweepers self-register their
    // @Cron (env-gated) + are directly-invokable by tests.
    MeteredUsageRecorder,
    UsageMeterSweeper,
    CogsRefreshSweeper,
    DunningService,
    DunningSweeper,
    CouponDiscountResolver,
    CouponsService,
    BillingUsageService,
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
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /**
   * Idempotently seed the platform Plan + AddOn catalogs (015) AND the COGS cost-rate + coupon
   * catalogs (040) at boot (upsert by key). Re-running never duplicates.
   */
  async onModuleInit(): Promise<void> {
    await seedBillingCatalog(this.prisma);
    await seedBillingCost(this.prisma, this.env.cogsUnitCostByMeter);
  }
}
