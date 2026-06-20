import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import {
  type AuditRecordPort,
  type Clock,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '@repo/shared-kernel';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MinLength,
} from 'class-validator';

import { AUDIT_RECORD, CLOCK } from '../../common/tokens';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';
import { SubjectDataRegistry } from '../consent/application/subject-data.registry';
import { ConsentModule } from '../consent/consent.module';
import {
  BILLING_CONFIG_REPOSITORY,
  CREDIT_NOTE_PORT,
  DUNNING_REPOSITORY,
  REFUND_REPOSITORY,
  RENEWAL_REPOSITORY,
  REVOKE_ENTITLEMENT_PORT,
} from './billing-lifecycle.tokens';
import { BillingRevokeHooks } from './billing-revoke-hooks';

// Re-exported so the entitlement module (which fills the revoke hooks at init) and tests can import the
// 042 → 039 revoke-trigger registry from the billing module surface, as they do for BillingGrantHooks.
export { BillingRevokeHooks } from './billing-revoke-hooks';
import { CancellationService } from './cancellation/application/cancellation.service';
import { BillingConfigService } from './config/application/billing-config.service';
import { DunningService } from './dunning/application/dunning.service';
import { PrismaDunningRepository } from './dunning/infrastructure/prisma-dunning.repository';
import { BillingSubjectDataAdapter } from './infrastructure/billing-subject-data.adapter';
import { BillingLifecycleController } from './presentation/billing-lifecycle.controller';
import { RefundService } from './refund/application/refund.service';
import { EntitlementRevokeAdapter } from './refund/infrastructure/entitlement-revoke.adapter';
import { GstCreditNoteAdapter } from './refund/infrastructure/gst-credit-note.adapter';
import { PrismaRefundRepository } from './refund/infrastructure/prisma-refund.repository';
import { RenewalService, SETTLEMENT_RAIL } from './renewal/application/renewal.service';
import {
  PrismaBillingConfigRepository,
  PrismaRenewalRepository,
} from './renewal/infrastructure/prisma-renewal.repository';

const db = () => getClient('primary');

/**
 * Billing-backed entitlement (029). Answers the 008/015 EntitlementPort: a course is accessible when it
 * is free (no active product), when the account holds an active subscription whose plan covers it, or
 * when the account has a paid course invoice for it. Default-allow is preserved for un-priced courses.
 */
@Injectable()
export class BillingEntitlementService {
  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  async isEntitled(tenantId: string, accountId: string, courseId: string): Promise<boolean> {
    const product = await db().billingProduct.findUnique({
      where: { tenantId_courseId: { tenantId, courseId } },
    });
    if (!product || !product.active) return true; // free course → open access

    const now = this.clock.now();
    const subs = await db().billingSubscription.findMany({
      where: { tenantId, subscriberId: accountId, status: 'active', currentPeriodEnd: { gt: now } },
      include: { plan: true },
    });
    if (subs.some((s) => s.plan.coversAllCourses || s.plan.courseIds.includes(courseId)))
      return true;

    const paid = await db().billingInvoice.count({
      where: { tenantId, subscriberId: accountId, kind: 'course', courseId, status: 'paid' },
    });
    return paid > 0;
  }
}

/**
 * Hook seam (029 → 039) so billing can announce a first-settle of a course/subscription invoice WITHOUT
 * importing the entitlement module (which would invert the layering — entitlement imports billing). The
 * 039 `EntitlementModule` registers `onPurchasePaid`/`onSubscriptionActivated` at `onModuleInit`; until
 * then they are no-ops. Billing calls them inside `pay()` after the first settlement only, so a retried
 * webhook (duplicate payment) does not re-grant. Mirrors the 008 `EntitlementRegistry` indirection.
 *
 * NOTE (039 scope): only the GRANT seam (pay / subscription-activate) is wired here. The billing-side
 * refund/cancel TRIGGER — which would call 039's `revokeForRefundedResources` / `revokeSubscription` — is
 * wired in feature 042-refund-renewal-dunning, because 029 billing has no refund/cancel operation yet.
 * 039 provides the revoke CAPABILITY (lifecycle methods) + the read-time fail-closed liveness that closes
 * a canceled-but-unexpired subscription immediately; 042 adds the billing event that fires the revoke.
 */
@Injectable()
export class BillingGrantHooks {
  private onPurchasePaid:
    | ((tenantId: string, accountId: string, courseId: string, invoiceId: string) => Promise<void>)
    | null = null;
  private onSubscriptionActivated:
    | ((tenantId: string, accountId: string, subscriptionId: string) => Promise<void>)
    | null = null;

  registerPurchaseHook(
    fn: (tenantId: string, accountId: string, courseId: string, invoiceId: string) => Promise<void>,
  ): void {
    this.onPurchasePaid = fn;
  }
  registerSubscriptionHook(
    fn: (tenantId: string, accountId: string, subscriptionId: string) => Promise<void>,
  ): void {
    this.onSubscriptionActivated = fn;
  }

  async purchasePaid(
    tenantId: string,
    accountId: string,
    courseId: string,
    invoiceId: string,
  ): Promise<void> {
    if (this.onPurchasePaid) await this.onPurchasePaid(tenantId, accountId, courseId, invoiceId);
  }
  async subscriptionActivated(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
  ): Promise<void> {
    if (this.onSubscriptionActivated)
      await this.onSubscriptionActivated(tenantId, accountId, subscriptionId);
  }
}

/**
 * Hook seam (029 → 041) so the coupon feature can record a single `CouponRedemption` inside billing's
 * exactly-once settlement transaction WITHOUT billing importing the coupons module (which would invert the
 * layering). 041 registers the recorder at `onModuleInit`; until then it is a no-op. `pay()` invokes it on
 * the FIRST settle of a coupon-bearing invoice only, inside the same tx that flips the invoice to paid, so
 * the redemption is exactly-once and the cap re-check (under the coupon row lock) is atomic. A retried
 * settle finds the redemption already recorded (idempotent), so no double-redeem.
 */
@Injectable()
export class BillingCouponHooks {
  private recorder:
    | ((
        tx: Prisma.TransactionClient,
        input: {
          tenantId: string;
          couponId: string;
          learnerId: string;
          invoiceId: string;
          discountCents: number;
          now: Date;
        },
      ) => Promise<boolean>)
    | null = null;

  registerRecorder(
    fn: (
      tx: Prisma.TransactionClient,
      input: {
        tenantId: string;
        couponId: string;
        learnerId: string;
        invoiceId: string;
        discountCents: number;
        now: Date;
      },
    ) => Promise<boolean>,
  ): void {
    this.recorder = fn;
  }

  async recordRedemption(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      couponId: string;
      learnerId: string;
      invoiceId: string;
      discountCents: number;
      now: Date;
    },
  ): Promise<void> {
    if (this.recorder) await this.recorder(tx, input);
  }
}

/**
 * Billing & payments (029, Art. X/XII/XVIII). Plans/products, course & subscription checkout, and an
 * exactly-once settlement path (a given tenant+idempotency-key settles at most one payment, so a retried
 * provider webhook never double-charges). Money writes are idempotent; entitlement is granted on settle.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
    private readonly grantHooks: BillingGrantHooks,
    private readonly couponHooks: BillingCouponHooks,
  ) {}

  // ── Catalog (admin) ──────────────────────────────────────────────────────────────────────────--─
  async setProduct(
    actor: Principal,
    input: { courseId: string; priceCents: number; currency?: string },
  ) {
    this.assertAdmin(actor);
    return db().billingProduct.upsert({
      where: { tenantId_courseId: { tenantId: actor.tenantId, courseId: input.courseId } },
      create: {
        tenantId: actor.tenantId,
        courseId: input.courseId,
        priceCents: input.priceCents,
        currency: input.currency ?? 'INR',
      },
      update: { priceCents: input.priceCents, currency: input.currency ?? 'INR', active: true },
    });
  }

  async createPlan(
    actor: Principal,
    input: {
      name: string;
      priceCents: number;
      interval?: string;
      coversAllCourses?: boolean;
      courseIds?: string[];
    },
  ) {
    this.assertAdmin(actor);
    return db().billingPlan.create({
      data: {
        tenantId: actor.tenantId,
        name: input.name,
        priceCents: input.priceCents,
        interval: input.interval ?? 'month',
        coversAllCourses: input.coversAllCourses ?? false,
        courseIds: input.courseIds ?? [],
      },
    });
  }

  async listPlans(actor: Principal) {
    return db().billingPlan.findMany({ where: { tenantId: actor.tenantId, active: true } });
  }

  // ── Checkout (learner) ───────────────────────────────────────────────────────────────────────--─
  /** Open (or reuse) a course invoice. Idempotent: a learner has at most one open invoice per course. */
  async checkoutCourse(actor: Principal, courseId: string) {
    const product = await db().billingProduct.findUnique({
      where: { tenantId_courseId: { tenantId: actor.tenantId, courseId } },
    });
    if (!product || !product.active) throw new NotFoundError('No paid product for this course');
    const open = await db().billingInvoice.findFirst({
      where: {
        tenantId: actor.tenantId,
        subscriberId: actor.accountId,
        kind: 'course',
        courseId,
        status: 'open',
      },
    });
    if (open) return open;
    return db().billingInvoice.create({
      data: {
        tenantId: actor.tenantId,
        subscriberId: actor.accountId,
        kind: 'course',
        courseId,
        amountCents: product.priceCents,
        currency: product.currency,
      },
    });
  }

  /** Open a subscription invoice for a plan. */
  async checkoutSubscription(actor: Principal, planId: string) {
    const plan = await db().billingPlan.findFirst({
      where: { id: planId, tenantId: actor.tenantId, active: true },
    });
    if (!plan) throw new NotFoundError('Plan not found');
    return db().billingInvoice.create({
      data: {
        tenantId: actor.tenantId,
        subscriberId: actor.accountId,
        kind: 'subscription',
        planId,
        amountCents: plan.priceCents,
        currency: plan.currency,
      },
    });
  }

  // ── Settlement (exactly-once) ─────────────────────────────────────────────────────────────────--─
  /**
   * Settle an invoice. Exactly-once on (tenant, idempotencyKey): a retried call returns the existing
   * payment without re-charging or re-activating. On first settle the invoice flips to paid and, for a
   * subscription invoice, the subscription is activated for one period.
   */
  async pay(input: {
    tenantId: string;
    invoiceId: string;
    idempotencyKey: string;
    amountCents: number;
    providerRef?: string;
  }): Promise<{ paymentId: string; duplicate: boolean; invoiceStatus: string }> {
    const invoice = await db().billingInvoice.findFirst({
      where: { id: input.invoiceId, tenantId: input.tenantId },
    });
    if (!invoice) throw new NotFoundError('Invoice not found');
    if (input.amountCents !== invoice.amountCents) {
      throw new ConflictError('Payment amount does not match the invoice');
    }

    const now = this.clock.now();
    let paymentId: string;
    try {
      const payment = await db().billingPayment.create({
        data: {
          tenantId: input.tenantId,
          invoiceId: invoice.id,
          amountCents: input.amountCents,
          currency: invoice.currency,
          status: 'succeeded',
          idempotencyKey: input.idempotencyKey,
          providerRef: input.providerRef ?? null,
        },
      });
      paymentId = payment.id;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().billingPayment.findUnique({
          where: {
            tenantId_idempotencyKey: {
              tenantId: input.tenantId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        return { paymentId: existing!.id, duplicate: true, invoiceStatus: invoice.status };
      }
      throw e;
    }

    // First settlement only — flip invoice to paid and activate any subscription.
    if (invoice.status !== 'paid') {
      // 029 → 038: flip to paid AND announce settlement on the outbox in ONE transaction (Art. XIV) so the
      // GST finalizer (single subscriber) can derive a compliant tax invoice off the request path. Additive
      // only — does not change how money settles.
      await db().$transaction(async (tx) => {
        await tx.billingInvoice.update({
          where: { id: invoice.id },
          data: { status: 'paid', paidAt: now },
        });
        // 029 → 041: a coupon-bearing invoice records its single CouponRedemption (under the coupon row
        // lock, cap-checked) in THIS settlement tx, so the redemption is exactly-once with the paid flip.
        if (invoice.couponId) {
          await this.couponHooks.recordRedemption(tx, {
            tenantId: input.tenantId,
            couponId: invoice.couponId,
            learnerId: invoice.subscriberId,
            invoiceId: invoice.id,
            discountCents: invoice.discountCents,
            now,
          });
        }
        await appendToOutbox(
          tx,
          {
            name: 'BillingInvoicePaid',
            occurredAt: now,
            tenantId: input.tenantId,
            payload: {
              billingInvoiceId: invoice.id,
              tenantId: input.tenantId,
              subscriberId: invoice.subscriberId,
              amountCents: invoice.amountCents,
              currency: invoice.currency,
              courseId: invoice.courseId,
            },
          },
          { aggregateType: 'BillingInvoice', aggregateId: invoice.id, tenantId: input.tenantId },
        );
      });
      if (invoice.kind === 'subscription' && invoice.planId) {
        const plan = await db().billingPlan.findUnique({ where: { id: invoice.planId } });
        const days = plan?.interval === 'year' ? 365 : 30;
        const subscription = await db().billingSubscription.create({
          data: {
            tenantId: input.tenantId,
            subscriberId: invoice.subscriberId,
            planId: invoice.planId,
            status: 'active',
            currentPeriodEnd: new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
          },
        });
        // 029 → 039: announce the activation so the entitlement resolver grants the plan's courses.
        await this.grantHooks.subscriptionActivated(
          input.tenantId,
          invoice.subscriberId,
          subscription.id,
        );
      } else if (invoice.kind === 'course' && invoice.courseId) {
        // 029 → 039: announce the first-settle so the entitlement resolver grants the course.
        await this.grantHooks.purchasePaid(
          input.tenantId,
          invoice.subscriberId,
          invoice.courseId,
          invoice.id,
        );
      }
    }
    await this.audit.record({
      action: 'billing.payment.settled',
      tenantId: input.tenantId,
      resource: 'invoice',
      resourceId: invoice.id,
      metadata: { amountCents: input.amountCents, kind: invoice.kind },
      occurredAt: now,
    });
    return { paymentId, duplicate: false, invoiceStatus: 'paid' };
  }

  /**
   * Minimal refund (029 → 038). Marks a paid invoice refunded and announces `BillingPaymentRefunded` on
   * the outbox so the GST credit-note finalizer (single subscriber) raises a credit note reversing the
   * tax. Idempotent on the already-refunded state. The full refund/dunning lifecycle lands in 042; this
   * is the event seam the GST slice needs (FR-013).
   */
  async refund(input: {
    tenantId: string;
    invoiceId: string;
    amountCents?: number;
  }): Promise<{ invoiceStatus: string; duplicate: boolean }> {
    const invoice = await db().billingInvoice.findFirst({
      where: { id: input.invoiceId, tenantId: input.tenantId },
    });
    if (!invoice) throw new NotFoundError('Invoice not found');
    if (invoice.status === 'refunded') return { invoiceStatus: 'refunded', duplicate: true };
    if (invoice.status !== 'paid') {
      throw new ConflictError('Only a paid invoice can be refunded');
    }

    const now = this.clock.now();
    await db().$transaction(async (tx) => {
      await tx.billingInvoice.update({
        where: { id: invoice.id },
        data: { status: 'refunded' },
      });
      await appendToOutbox(
        tx,
        {
          name: 'BillingPaymentRefunded',
          occurredAt: now,
          tenantId: input.tenantId,
          payload: {
            billingInvoiceId: invoice.id,
            tenantId: input.tenantId,
            amountCents: input.amountCents ?? invoice.amountCents,
          },
        },
        { aggregateType: 'BillingInvoice', aggregateId: invoice.id, tenantId: input.tenantId },
      );
    });
    await this.audit.record({
      action: 'billing.payment.refunded',
      tenantId: input.tenantId,
      resource: 'invoice',
      resourceId: invoice.id,
      metadata: { amountCents: input.amountCents ?? invoice.amountCents },
      occurredAt: now,
    });
    return { invoiceStatus: 'refunded', duplicate: false };
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Billing administration requires an administrator');
    }
  }
}

class SetProductDto {
  @IsUUID() courseId!: string;
  @IsInt() @Min(0) priceCents!: number;
  @IsOptional() @IsString() currency?: string;
}
class CreatePlanDto {
  @IsString() @MinLength(1) name!: string;
  @IsInt() @Min(0) priceCents!: number;
  @IsOptional() @IsIn(['month', 'year']) interval?: string;
  @IsOptional() @IsBoolean() coversAllCourses?: boolean;
  @IsOptional() @IsArray() @IsString({ each: true }) courseIds?: string[];
}
class PayDto {
  @IsUUID() invoiceId!: string;
  @IsString() @MinLength(1) idempotencyKey!: string;
  @IsInt() @Min(0) amountCents!: number;
  @IsOptional() @IsString() providerRef?: string;
}

@ApiTags('billing')
@Controller({ path: 'billing', version: '1' })
@UseGuards(JwtAuthGuard)
class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Post('products')
  setProduct(@CurrentUser() user: Principal, @Body() dto: SetProductDto) {
    return this.billing.setProduct(user, {
      courseId: dto.courseId,
      priceCents: dto.priceCents,
      ...(dto.currency ? { currency: dto.currency } : {}),
    });
  }

  @Post('plans')
  createPlan(@CurrentUser() user: Principal, @Body() dto: CreatePlanDto) {
    return this.billing.createPlan(user, dto);
  }

  @Get('plans')
  listPlans(@CurrentUser() user: Principal) {
    return this.billing.listPlans(user);
  }

  @Post('courses/:courseId/checkout')
  checkoutCourse(@CurrentUser() user: Principal, @Param('courseId') courseId: string) {
    return this.billing.checkoutCourse(user, courseId);
  }

  @Post('plans/:planId/checkout')
  checkoutSubscription(@CurrentUser() user: Principal, @Param('planId') planId: string) {
    return this.billing.checkoutSubscription(user, planId);
  }

  @Post('pay')
  pay(@CurrentUser() user: Principal, @Body() dto: PayDto) {
    // Manual/admin settlement path; the provider-webhook path (028) calls BillingService.pay directly.
    return this.billing.pay({ tenantId: user.tenantId, ...dto });
  }
}

/**
 * Billing & payments module (029, Art. XII). Owns money state and the exactly-once settlement path.
 *
 * Entitlement composition with 039: this module NO LONGER registers a derived entitlement check into the
 * 008 `EntitlementRegistry`. The authoritative paid-entitlement resolver is now 039's
 * `EntitlementResolverService` (registered by `EntitlementModule`), backed by explicit, revocable grant
 * rows. Billing instead exposes the `BillingGrantHooks` seam (filled by 039 at init) and calls it on the
 * first settle of a course/subscription invoice so a grant is created exactly once. `BillingEntitlementService`
 * is retained for backward compatibility but is no longer the registry provider (superseded, not extended).
 */
@Module({
  // ConsentModule → SubjectDataRegistry (037: register the billing PII provider/eraser).
  imports: [AuthModule, ConsentModule],
  controllers: [BillingController, BillingLifecycleController],
  providers: [
    BillingService,
    BillingEntitlementService,
    BillingGrantHooks,
    BillingCouponHooks,
    BillingRevokeHooks,
    BillingSubjectDataAdapter,
    // 042 money-lifecycle use cases
    RefundService,
    RenewalService,
    DunningService,
    CancellationService,
    BillingConfigService,
    // 042 ports → infrastructure (Art. XII)
    { provide: REFUND_REPOSITORY, useClass: PrismaRefundRepository },
    { provide: DUNNING_REPOSITORY, useClass: PrismaDunningRepository },
    { provide: BILLING_CONFIG_REPOSITORY, useClass: PrismaBillingConfigRepository },
    { provide: RENEWAL_REPOSITORY, useClass: PrismaRenewalRepository },
    // 038 credit-note ref reader + 039 revoke trigger (default adapters; real wiring via the hook registries).
    { provide: CREDIT_NOTE_PORT, useClass: GstCreditNoteAdapter },
    { provide: REVOKE_ENTITLEMENT_PORT, useClass: EntitlementRevokeAdapter },
    // The renewal/dunning paths settle via 029's exactly-once pay rail (no live PSP SDK; research D2).
    { provide: SETTLEMENT_RAIL, useExisting: BillingService },
  ],
  exports: [
    BillingService,
    BillingEntitlementService,
    BillingGrantHooks,
    BillingCouponHooks,
    BillingRevokeHooks,
    RefundService,
    RenewalService,
    DunningService,
    CancellationService,
    BillingConfigService,
    RENEWAL_REPOSITORY,
    DUNNING_REPOSITORY,
    BILLING_CONFIG_REPOSITORY,
  ],
})
export class BillingModule implements OnModuleInit {
  constructor(
    private readonly registry: SubjectDataRegistry,
    private readonly adapter: BillingSubjectDataAdapter,
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this.adapter);
    this.registry.registerEraser(this.adapter);
  }
}
