import { Module, type OnModuleInit } from '@nestjs/common';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { AuthModule } from '../auth/auth.module';
import { BillingCouponHooks, BillingModule } from '../billing/billing.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { CouponsService } from './application/coupons.service';
import { SeatTrialEntitlementService } from './application/seat-trial-entitlement.service';
import { SeatsService } from './application/seats.service';
import { TrialsService } from './application/trials.service';
import {
  COUPON_REPOSITORY,
  COURSE_CATEGORY_LOOKUP,
  INVOICE_COUPON_PORT,
  MEMBER_LOOKUP,
  SEAT_ASSIGNMENT_REPOSITORY,
  SEAT_BILLING_PORT,
  SEAT_POOL_REPOSITORY,
  TRIAL_REPOSITORY,
} from './coupons-seats.tokens';
import { InvoiceCouponAdapter, SeatBillingAdapter } from './infrastructure/billing-bridge.adapter';
import { PrismaCourseCategoryLookup, PrismaMemberLookup } from './infrastructure/lookups';
import {
  CouponRedemptionRecorder,
  PrismaCouponRepository,
} from './infrastructure/prisma-coupon.repository';
import {
  PrismaSeatAssignmentRepository,
  PrismaSeatPoolRepository,
} from './infrastructure/prisma-seats.repository';
import { PrismaTrialRepository } from './infrastructure/prisma-trial.repository';
import { TrialLapseSweep } from './infrastructure/trial-lapse.sweep';
import { CouponsController } from './presentation/coupons.controller';
import { SeatsController } from './presentation/seats.controller';
import { TrialsController } from './presentation/trials.controller';

/**
 * Coupons & B2B seat licensing (041, Art. IV/V/X/XIV). Composes 029 billing (discount → invoice
 * amountCents; pool purchase via the exactly-once `pay`; the `BillingCouponHooks` settlement seam that
 * records the single CouponRedemption under the coupon row lock), 015 enrollments (seat/trial access grant
 * + withdraw), and the 008 `EntitlementRegistry` — into which `SeatTrialEntitlementService` is registered
 * as a SECOND, allow-if-any resolver so seat/trial access flows through the single paywall (FR-014,
 * additive/backward-compatible). The trial-lapse scheduler sweep flips due trials with no auto-charge.
 */
@Module({
  imports: [AuthModule, BillingModule, EnrollmentsModule],
  controllers: [CouponsController, SeatsController, TrialsController],
  providers: [
    CouponsService,
    SeatsService,
    TrialsService,
    SeatTrialEntitlementService,
    CouponRedemptionRecorder,
    TrialLapseSweep,
    { provide: COUPON_REPOSITORY, useClass: PrismaCouponRepository },
    { provide: SEAT_POOL_REPOSITORY, useClass: PrismaSeatPoolRepository },
    { provide: SEAT_ASSIGNMENT_REPOSITORY, useClass: PrismaSeatAssignmentRepository },
    { provide: TRIAL_REPOSITORY, useClass: PrismaTrialRepository },
    { provide: MEMBER_LOOKUP, useClass: PrismaMemberLookup },
    { provide: COURSE_CATEGORY_LOOKUP, useClass: PrismaCourseCategoryLookup },
    { provide: INVOICE_COUPON_PORT, useClass: InvoiceCouponAdapter },
    { provide: SEAT_BILLING_PORT, useClass: SeatBillingAdapter },
  ],
  exports: [CouponsService, SeatsService, TrialsService, SeatTrialEntitlementService],
})
export class CouponsSeatsModule implements OnModuleInit {
  constructor(
    private readonly registry: EntitlementRegistry,
    private readonly seatTrial: SeatTrialEntitlementService,
    private readonly couponHooks: BillingCouponHooks,
    private readonly recorder: CouponRedemptionRecorder,
  ) {}

  onModuleInit(): void {
    // FR-014: a SECOND allow-if-any resolver so a seat assignment / live trial grants access through the
    // single 035/039 paywall (additive — 039 stays the authoritative free-vs-paid provider).
    this.registry.registerAdditional((tenantId, accountId, resource) =>
      this.seatTrial.isEntitled(tenantId, accountId, resource),
    );
    // 029 → 041: record the single CouponRedemption inside billing's settlement tx (under the coupon row
    // lock, cap-checked) when a coupon-bearing invoice first settles.
    this.couponHooks.registerRecorder((tx, input) => this.recorder.redeemUnderLock(tx, input));
  }
}
