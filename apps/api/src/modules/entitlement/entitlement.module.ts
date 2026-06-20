import { Module, type OnModuleInit } from '@nestjs/common';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { AuthModule } from '../auth/auth.module';
import { ENTITLEMENT } from '../auth/auth.tokens';
import { BillingGrantHooks, BillingModule } from '../billing/billing.module';
import { BillingRevokeHooks } from '../billing/billing-revoke-hooks';
import { EntitlementGuard } from './application/entitlement.guard';
import { EntitlementGrantService } from './application/entitlement-grant.service';
import { EntitlementResolverService } from './application/entitlement-resolver.service';
import {
  COURSE_ACCESS_REQUIREMENT,
  COURSE_PRODUCT_LOOKUP,
  ENROLLMENT_ACCESS_PORT,
  ENTITLEMENT_REPOSITORY,
  FALLBACK_GRANT_COUNTER,
  FALLBACK_GRANT_SIGNAL,
  PROVIDER_PROBE,
  REFUND_REPORT_PORT,
  SEAT_GRANT_REPOSITORY,
  SUBSCRIPTION_LIFECYCLE_PORT,
} from './entitlement.tokens';
import { EnrollmentAccessAdapter } from './infrastructure/enrollment-access.adapter';
import {
  InProcessFallbackGrantCounter,
  PinoFallbackGrantSignal,
} from './infrastructure/pino-fallback-grant-signal';
import { PrismaCourseAccessRequirement } from './infrastructure/prisma-course-access-requirement';
import { PrismaCourseProductLookup } from './infrastructure/prisma-course-product.lookup';
import { PrismaEntitlementRepository } from './infrastructure/prisma-entitlement.repository';
import { PrismaSeatGrantRepository } from './infrastructure/prisma-seat-grant.repository';
import { PrismaSubscriptionLifecycleAdapter } from './infrastructure/prisma-subscription-lifecycle.adapter';
import { RefundReportAdapter } from './infrastructure/refund-report.adapter';
import { RegistryProviderProbe } from './infrastructure/registry-provider-probe';
import { SubscriptionExpirySweep } from './infrastructure/subscription-expiry.sweep';
import { EntitlementSeatController } from './presentation/entitlement-seat.controller';

/**
 * Entitlement (035 guard + 039 real paid-entitlement resolver, Art. V/VII/XIV/XII).
 *
 * 035 (guard): rebinds the 008 `ENTITLEMENT` token from `DefaultEntitlementAdapter` to `EntitlementGuard`,
 * the single switchable decision point every consumer (015 enrollment, content access) flows through with
 * no call-site change. When a real provider is registered in the 008 `EntitlementRegistry`, the guard
 * defers ENTIRELY to it (provider-wins-first); otherwise it applies the env-driven fallback.
 *
 * 039 (resolver + lifecycle): `EntitlementResolverService` IS that real provider — it answers from
 * explicit, revocable `Entitlement` grant rows (free course ⇒ allow; else any-live-source covers).
 * `onModuleInit` registers it into the 008 `EntitlementRegistry`, REPLACING 029's interim derived
 * `BillingEntitlementService` so there is exactly ONE authoritative provider after this slice (FR-007,
 * SC-008). `EntitlementGrantService` owns the grant/revoke lifecycle; it is hooked into 029's pay/activate
 * via `BillingGrantHooks` (additive, no billing→entitlement import) and into 015 via `EnrollmentAccessPort`
 * (suspend on last-source revocation, restore on re-grant). `SubscriptionExpirySweep` revokes at period end.
 */
@Module({
  imports: [AuthModule, BillingModule],
  controllers: [EntitlementSeatController],
  providers: [
    // 035 guard
    EntitlementGuard,
    { provide: COURSE_ACCESS_REQUIREMENT, useClass: PrismaCourseAccessRequirement },
    { provide: PROVIDER_PROBE, useClass: RegistryProviderProbe },
    { provide: FALLBACK_GRANT_COUNTER, useClass: InProcessFallbackGrantCounter },
    { provide: FALLBACK_GRANT_SIGNAL, useClass: PinoFallbackGrantSignal },
    // 039 resolver + lifecycle
    EntitlementResolverService,
    EntitlementGrantService,
    SubscriptionExpirySweep,
    { provide: ENTITLEMENT_REPOSITORY, useClass: PrismaEntitlementRepository },
    { provide: SEAT_GRANT_REPOSITORY, useClass: PrismaSeatGrantRepository },
    { provide: COURSE_PRODUCT_LOOKUP, useClass: PrismaCourseProductLookup },
    { provide: REFUND_REPORT_PORT, useClass: RefundReportAdapter },
    { provide: ENROLLMENT_ACCESS_PORT, useClass: EnrollmentAccessAdapter },
    { provide: SUBSCRIPTION_LIFECYCLE_PORT, useClass: PrismaSubscriptionLifecycleAdapter },
    // Rebind the global entitlement port to the guard (replaces auth's DefaultEntitlementAdapter).
    { provide: ENTITLEMENT, useExisting: EntitlementGuard },
  ],
  exports: [ENTITLEMENT, EntitlementGuard, EntitlementResolverService, EntitlementGrantService],
})
export class EntitlementModule implements OnModuleInit {
  constructor(
    private readonly registry: EntitlementRegistry,
    private readonly resolver: EntitlementResolverService,
    private readonly grants: EntitlementGrantService,
    private readonly billingHooks: BillingGrantHooks,
    private readonly billingRevokeHooks: BillingRevokeHooks,
  ) {}

  onModuleInit(): void {
    // 039 becomes THE authoritative provider the 035 guard defers to (replaces 029's interim derived
    // check). After this there is exactly one provider in the registry.
    this.registry.register((tenantId, accountId, resource) =>
      this.resolver.isAllowed(tenantId, accountId, resource),
    );
    // 029 → 039: a first-settle of a course/subscription invoice creates the grant exactly once.
    this.billingHooks.registerPurchaseHook((tenantId, accountId, courseId, invoiceId) =>
      this.grants.grantFromPurchase(tenantId, accountId, courseId, invoiceId),
    );
    this.billingHooks.registerSubscriptionHook((tenantId, accountId, subscriptionId) =>
      this.grants.grantFromSubscription(tenantId, accountId, subscriptionId),
    );
    // 042 → 039: the billing-side refund/cancel/lapse TRIGGER 039 left for this slice. Billing fires these
    // hooks; 039's revoke CAPABILITY (built + unit-tested in 039) now has a production caller. A full refund
    // revokes only the refunded resources (partial leaves access); a subscription cancel/lapse revokes all
    // of that subscription's entitlements. The subscription-expiry sweep (below) still revokes at period end
    // independently; this seam adds the explicit-action trigger.
    this.billingRevokeHooks.registerRefundHook((tenantId, report) =>
      this.grants.revokeForRefundedResources(tenantId, report),
    );
    this.billingRevokeHooks.registerSubscriptionRevokeHook(
      (tenantId, accountId, subscriptionId, reason) =>
        this.grants.revokeSubscription(tenantId, accountId, subscriptionId, reason),
    );
  }
}
