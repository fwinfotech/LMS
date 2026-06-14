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
import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AuthModule } from '../auth/auth.module';
import { CurrentUser } from '../auth/presentation/current-user.decorator';
import { JwtAuthGuard } from '../auth/presentation/jwt-auth.guard';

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
      await db().billingInvoice.update({
        where: { id: invoice.id },
        data: { status: 'paid', paidAt: now },
      });
      if (invoice.kind === 'subscription' && invoice.planId) {
        const plan = await db().billingPlan.findUnique({ where: { id: invoice.planId } });
        const days = plan?.interval === 'year' ? 365 : 30;
        await db().billingSubscription.create({
          data: {
            tenantId: input.tenantId,
            subscriberId: invoice.subscriberId,
            planId: invoice.planId,
            status: 'active',
            currentPeriodEnd: new Date(now.getTime() + days * 24 * 60 * 60 * 1000),
          },
        });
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

/** Wire the billing entitlement check into the 008 registry so 015's paywall goes live (Art. XII). */
@Module({
  imports: [AuthModule],
  controllers: [BillingController],
  providers: [BillingService, BillingEntitlementService],
  exports: [BillingService, BillingEntitlementService],
})
export class BillingModule implements OnModuleInit {
  constructor(
    private readonly registry: EntitlementRegistry,
    private readonly entitlement: BillingEntitlementService,
  ) {}

  onModuleInit(): void {
    this.registry.register((tenantId, accountId, resource) =>
      this.entitlement.isEntitled(tenantId, accountId, resource),
    );
  }
}
