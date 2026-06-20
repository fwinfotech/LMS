import { Inject, Injectable } from '@nestjs/common';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import {
  COUPON_REPOSITORY,
  COURSE_CATEGORY_LOOKUP,
  INVOICE_COUPON_PORT,
} from '../coupons-seats.tokens';
import {
  isExhausted,
  isExpired,
  isInScope,
  isPerLearnerCapReached,
} from '../domain/coupon-eligibility';
import {
  CouponCodeTakenError,
  CouponExhaustedError,
  CouponExpiredError,
  CouponNotFoundError,
  CouponOutOfScopeError,
  CouponPerLearnerCapError,
  CouponsSeatsForbiddenError,
  CouponsSeatsNotFoundError,
  CouponsSeatsValidationError,
} from '../domain/errors';
import { applyDiscount } from '../domain/money';
import type {
  CouponKind,
  CouponRecord,
  CouponRepository,
  CouponScope,
  CourseCategoryLookup,
  InvoiceCouponPort,
} from '../domain/ports';
import type { CouponPreview } from '../domain/views';

export interface CreateCouponCommand {
  code: string;
  kind: CouponKind;
  percentBps?: number;
  amountCents?: number;
  currency?: string;
  scope: CouponScope;
  courseId?: string;
  categoryId?: string;
  expiresAt?: string;
  maxRedemptions?: number;
  maxPerLearner?: number;
}

/**
 * Coupon use cases (041, FR-001..005). Admin create/list; learner-self (or admin-on-behalf) apply/remove on
 * an OPEN course invoice. Apply RECOMPUTES the amount due from the product price via `applyDiscount` and
 * REPLACES any prior code (no stacking — FR-005), so a second apply never compounds. No HTTP/SQL here.
 */
@Injectable()
export class CouponsService {
  constructor(
    @Inject(COUPON_REPOSITORY) private readonly coupons: CouponRepository,
    @Inject(INVOICE_COUPON_PORT) private readonly invoices: InvoiceCouponPort,
    @Inject(COURSE_CATEGORY_LOOKUP) private readonly categories: CourseCategoryLookup,
    private readonly policy: PolicyService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async createCoupon(actor: Principal, input: CreateCouponCommand): Promise<CouponRecord> {
    this.assertAdmin(actor);
    this.validateCoherence(input);

    const existing = await this.coupons.findByCode(actor.tenantId, input.code);
    if (existing) throw new CouponCodeTakenError();

    const created = await this.coupons.create({
      id: this.ids.uuid(),
      tenantId: actor.tenantId,
      code: input.code,
      kind: input.kind,
      percentBps: input.kind === 'percent' ? (input.percentBps ?? 0) : null,
      amountCents: input.kind === 'fixed' ? (input.amountCents ?? 0) : null,
      currency: input.currency ?? 'INR',
      scope: input.scope,
      courseId: input.scope === 'course' ? (input.courseId ?? null) : null,
      categoryId: input.scope === 'category' ? (input.categoryId ?? null) : null,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      maxRedemptions: input.maxRedemptions ?? null,
      maxPerLearner: input.maxPerLearner ?? null,
    });
    await this.audit.record({
      action: 'coupon.created',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'coupon',
      resourceId: created.id,
      metadata: { code: created.code, kind: created.kind, scope: created.scope },
      occurredAt: this.clock.now(),
    });
    return created;
  }

  async listCoupons(
    actor: Principal,
    filter: { active?: boolean; scope?: CouponScope; page: number; pageSize: number },
  ): Promise<{ items: CouponRecord[]; page: number; pageSize: number; total: number }> {
    this.assertAdmin(actor);
    const { items, total } = await this.coupons.list(actor.tenantId, filter);
    return { items, page: filter.page, pageSize: filter.pageSize, total };
  }

  /**
   * Apply (or replace — no stacking) a code on the learner's OPEN course invoice and return the preview.
   * Recomputes amountCents from the product price (never compounds), refuses with the typed reason on any
   * failure, leaving the amount unchanged (SC-005). Does NOT settle — settlement is 029's `pay`.
   */
  async applyToCheckout(actor: Principal, courseId: string, code: string): Promise<CouponPreview> {
    const learnerId = await this.resolveInvoiceLearner(actor, courseId);

    const invoice = await this.invoices.findOpenCourseInvoice(actor.tenantId, learnerId, courseId);
    if (!invoice) throw new CouponsSeatsNotFoundError('No open invoice for this course');
    const priceCents = await this.invoices.productPriceCents(actor.tenantId, courseId);
    if (priceCents === null) throw new CouponsSeatsNotFoundError('No paid product for this course');

    // No stacking: if a DIFFERENT code is already applied, replacing it is fine (recompute from price);
    // re-applying the SAME code is idempotent. An explicit attempt to add a second distinct code while one
    // exists is the stacking case the controller can also surface — here a new code simply replaces.
    const coupon = await this.coupons.findByCode(actor.tenantId, code);
    if (!coupon || !coupon.active) throw new CouponNotFoundError();

    const now = this.clock.now();
    if (isExpired(coupon, now)) throw new CouponExpiredError();

    const category = await this.categories.categoryOf(actor.tenantId, courseId);
    if (!isInScope(coupon, courseId, category)) throw new CouponOutOfScopeError();

    if (isExhausted(coupon)) throw new CouponExhaustedError();
    const learnerRedemptions = await this.coupons.countRedemptionsForLearner(
      actor.tenantId,
      coupon.id,
      learnerId,
    );
    if (isPerLearnerCapReached(coupon, learnerRedemptions)) throw new CouponPerLearnerCapError();

    const { discountCents, amountDueCents } = applyDiscount(priceCents, coupon);
    await this.invoices.applyDiscount(
      actor.tenantId,
      invoice.id,
      coupon.id,
      discountCents,
      amountDueCents,
    );
    return {
      couponId: coupon.id,
      code: coupon.code,
      originalCents: priceCents,
      discountCents,
      amountDueCents,
    };
  }

  /** Clear the applied coupon and restore the open invoice to full price. */
  async removeFromCheckout(actor: Principal, courseId: string): Promise<CouponPreview> {
    const learnerId = await this.resolveInvoiceLearner(actor, courseId);
    const invoice = await this.invoices.findOpenCourseInvoice(actor.tenantId, learnerId, courseId);
    if (!invoice) throw new CouponsSeatsNotFoundError('No open invoice for this course');
    const priceCents = await this.invoices.productPriceCents(actor.tenantId, courseId);
    if (priceCents === null) throw new CouponsSeatsNotFoundError('No paid product for this course');

    await this.invoices.clearDiscount(actor.tenantId, invoice.id, priceCents);
    return {
      couponId: null,
      code: null,
      originalCents: priceCents,
      discountCents: 0,
      amountDueCents: priceCents,
    };
  }

  /** A learner applies a code to their OWN purchase; an admin may apply on a learner's behalf (FR-015). */
  private resolveInvoiceLearner(actor: Principal, _courseId: string): Promise<string> {
    // The learner is always the acting principal in the learner-self path. (An admin-on-behalf flow would
    // pass an explicit learnerId; the controller is learner-self for apply/remove, matching 029 checkout.)
    return Promise.resolve(actor.accountId);
  }

  private validateCoherence(input: CreateCouponCommand): void {
    if (input.kind === 'percent') {
      if (input.amountCents !== undefined) {
        throw new CouponsSeatsValidationError(
          'A percent coupon must not set amountCents',
          'amountCents',
        );
      }
      if (input.percentBps === undefined || input.percentBps <= 0 || input.percentBps > 10000) {
        throw new CouponsSeatsValidationError(
          'A percent coupon needs percentBps in (0, 10000]',
          'percentBps',
        );
      }
    } else {
      if (input.percentBps !== undefined) {
        throw new CouponsSeatsValidationError(
          'A fixed coupon must not set percentBps',
          'percentBps',
        );
      }
      if (input.amountCents === undefined || input.amountCents <= 0) {
        throw new CouponsSeatsValidationError(
          'A fixed coupon needs a positive amountCents',
          'amountCents',
        );
      }
    }
    if (input.scope === 'course' && !input.courseId) {
      throw new CouponsSeatsValidationError('A course-scoped coupon needs a courseId', 'courseId');
    }
    if (input.scope === 'category' && !input.categoryId) {
      throw new CouponsSeatsValidationError(
        'A category-scoped coupon needs a categoryId',
        'categoryId',
      );
    }
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new CouponsSeatsForbiddenError();
    }
  }
}
