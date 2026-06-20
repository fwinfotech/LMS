import type { Prisma } from '@repo/database';

import type { RefundKind } from './refund/domain/refund-amount';

/**
 * Ports for the 042 money-lifecycle (Art. XII). Repositories own all SQL; the credit-note + revoke ports
 * are inverted dependencies bound to 038/039 at init (default adapters until present). Use cases depend
 * only on these interfaces — no HTTP/SQL/Redis. Typed errors reuse 029's shared
 * `ConflictError`/`ForbiddenError`/`NotFoundError`/`ValidationFailedError`.
 */

// ── Refund ───────────────────────────────────────────────────────────────────────────────────────--─

export interface RefundRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly paymentId: string;
  readonly invoiceId: string;
  readonly refundIntentKey: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly kind: RefundKind;
  readonly reason: string | null;
  readonly creditNoteRef: string | null;
  readonly providerRef: string | null;
  readonly actorId: string;
  readonly createdAt: Date;
}

export interface CreateRefundInput {
  readonly tenantId: string;
  readonly paymentId: string;
  readonly invoiceId: string;
  readonly refundIntentKey: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly kind: RefundKind;
  readonly reason: string | null;
  readonly providerRef: string | null;
  readonly actorId: string;
  readonly subscriberId: string;
  readonly now: Date;
}

/** The result of a create: `duplicate` is true when the intent key already had a refund (INV-R1). */
export interface CreateRefundResult {
  readonly refund: RefundRecord;
  readonly duplicate: boolean;
}

/** A payment + its invoice as the refund use case needs them (tenant-scoped read). */
export interface RefundablePayment {
  readonly paymentId: string;
  readonly invoiceId: string;
  readonly subscriberId: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly invoiceStatus: string;
  readonly invoiceKind: string;
  readonly courseId: string | null;
  readonly paymentStatus: string;
}

export interface PaymentRefundSummary {
  readonly originalCents: number;
  readonly refundedCents: number;
  readonly remainingCents: number;
  readonly refunds: readonly RefundRecord[];
}

export interface RefundRepository {
  /** The settled payment + invoice for a refund, or null if not found in this org (FR-015). */
  findRefundablePayment(tenantId: string, paymentId: string): Promise<RefundablePayment | null>;
  /** An existing refund for this intent key, or null (the fast-path exactly-once check, INV-R1). */
  findByIntentKey(tenantId: string, refundIntentKey: string): Promise<RefundRecord | null>;
  /**
   * Create the refund and append `BillingPaymentRefunded` + flip the invoice in ONE transaction. Catches
   * P2002 on `(tenantId, refundIntentKey)` and returns the existing refund flagged `duplicate` (INV-R1).
   */
  create(input: CreateRefundInput): Promise<CreateRefundResult>;
  /** Cumulative-refund summary for a payment (powers the clamp + the GET …/refunds route). */
  summaryForPayment(tenantId: string, paymentId: string): Promise<PaymentRefundSummary>;
  /** Stamp the 038 CRN number onto a refund once issued (one-time; append-only otherwise). */
  stampCreditNoteRef(tenantId: string, refundId: string, creditNoteRef: string): Promise<void>;
}

// ── Dunning ──────────────────────────────────────────────────────────────────────────────────────--─

export interface DunningCycle {
  readonly id: string;
  readonly tenantId: string;
  readonly subscriptionId: string;
  readonly status: 'dunning' | 'recovered' | 'exhausted';
  readonly firstFailedAt: Date;
  readonly graceEndsAt: Date;
  readonly attemptsMade: number;
  readonly nextRetryAt: Date | null;
}

export interface OpenDunningInput {
  readonly tenantId: string;
  readonly subscriptionId: string;
  readonly firstFailedAt: Date;
  readonly graceEndsAt: Date;
  readonly nextRetryAt: Date | null;
}

export interface DunningRepository {
  /** Open a `dunning` cycle (idempotent on the active-cycle unique); returns the live cycle. */
  open(input: OpenDunningInput): Promise<{ cycle: DunningCycle; created: boolean }>;
  findActive(tenantId: string, subscriptionId: string): Promise<DunningCycle | null>;
  /** Advance the attempt count + the next retry time; `null` retry means none remain. */
  recordRetry(
    tenantId: string,
    cycleId: string,
    attemptsMade: number,
    nextRetryAt: Date | null,
    lastError: string | null,
    now: Date,
  ): Promise<void>;
  /** Flip `dunning`→`recovered` exactly once; returns true only on the first flip (idempotent). */
  recover(tenantId: string, cycleId: string, now: Date): Promise<boolean>;
  /** Flip `dunning`→`exhausted` exactly once; returns true only on the first flip (idempotent). */
  exhaust(tenantId: string, cycleId: string, now: Date): Promise<boolean>;
  /** Claim due retry rows (FOR UPDATE SKIP LOCKED) for the worker tick. */
  claimDueRetries(now: Date, limit: number): Promise<DunningCycle[]>;
}

// ── Billing config ───────────────────────────────────────────────────────────────────────────────--─

export interface BillingConfigRecord {
  readonly tenantId: string;
  readonly graceDays: number;
  readonly retryDaysOffsets: number[];
  readonly defaultCancelPolicy: 'end_of_period' | 'immediate';
  readonly selfServiceRefundEnabled: boolean;
  readonly cancelDayConsumed: boolean;
  readonly renewalLeadDays: number;
}

export interface BillingConfigPatch {
  readonly graceDays?: number;
  readonly retryDaysOffsets?: number[];
  readonly defaultCancelPolicy?: 'end_of_period' | 'immediate';
  readonly selfServiceRefundEnabled?: boolean;
  readonly cancelDayConsumed?: boolean;
  readonly renewalLeadDays?: number;
}

export interface BillingConfigRepository {
  /** Get the org config, lazily creating the shipped-defaults row on first access. */
  getOrCreate(tenantId: string): Promise<BillingConfigRecord>;
  update(tenantId: string, patch: BillingConfigPatch): Promise<BillingConfigRecord>;
}

// ── Renewal ──────────────────────────────────────────────────────────────────────────────────────--─

export interface DueSubscription {
  readonly id: string;
  readonly tenantId: string;
  readonly subscriberId: string;
  readonly planId: string;
  readonly priceCents: number;
  readonly currency: string;
  readonly intervalDays: number;
  readonly periodIndex: number;
  readonly currentPeriodStart: Date;
  readonly currentPeriodEnd: Date;
  readonly cancelAtPeriodEnd: boolean;
  readonly status: 'active' | 'past_due' | 'canceled';
}

export interface RenewalRepository {
  /** Claim subscriptions whose period ends within `leadDays` and are still active (SKIP LOCKED). */
  claimDueForRenewal(now: Date, leadDays: number, limit: number): Promise<DueSubscription[]>;
  /** Claim active subscriptions whose period has lapsed (for the end-of-period lapse sweep). */
  claimLapsed(now: Date, limit: number): Promise<DueSubscription[]>;
  byId(tenantId: string, subscriptionId: string): Promise<DueSubscription | null>;
  /**
   * Raise a renewal invoice for (subscription, nextPeriodIndex) — at-most-once on the unique key; returns
   * the invoice id, or null if it already exists (idempotent re-run, INV-R4).
   */
  raiseRenewalInvoice(input: {
    tenantId: string;
    subscription: DueSubscription;
    nextPeriodIndex: number;
    now: Date;
  }): Promise<{ invoiceId: string; created: boolean }>;
  /** Extend the subscription by one period (at-most-once: only advances from the given period index). */
  extendPeriod(input: {
    tenantId: string;
    subscriptionId: string;
    fromPeriodIndex: number;
    newPeriodStart: Date;
    newPeriodEnd: Date;
    now: Date;
  }): Promise<boolean>;
  /** Move a subscription to past_due (renewal payment failed). */
  markPastDue(tenantId: string, subscriptionId: string, now: Date): Promise<void>;
  /** Move a subscription back to active (a dunning retry recovered it). */
  markActive(tenantId: string, subscriptionId: string, now: Date): Promise<void>;
  /** Cancel a subscription (end-of-period marker, or terminal cancel). */
  cancel(input: {
    tenantId: string;
    subscriptionId: string;
    atPeriodEnd: boolean;
    now: Date;
  }): Promise<void>;
}

// ── Credit-note + revoke ports (inverted; bound to 038/039 at init) ────────────────────────────────--─

/** Bound to 038 (042 → 038). In production the credit note is raised async off the outbox event; this
 * port lets the use case fetch the issued CRN ref (or null if not yet issued / not registered). */
export interface CreditNotePort {
  refForInvoice(tenantId: string, billingInvoiceId: string): Promise<string | null>;
}

/** A settled refund's resources for the revoke path (mirrors 039's RefundReport shape). */
export interface RefundResourceReport {
  readonly purchaseRef: string;
  readonly accountId: string;
  readonly refundedCourseIds: readonly string[];
  readonly full: boolean;
}

/** Bound to 039 (042 → 039). The billing-side refund/cancel TRIGGER for the revoke capability 039 built. */
export interface RevokeEntitlementPort {
  /** Revoke a refunded purchase's entitlement — full refund revokes every course, partial leaves access. */
  revokeForRefund(tenantId: string, report: RefundResourceReport): Promise<void>;
  /** Revoke all of a canceled/lapsed subscription's entitlements. */
  revokeForSubscription(
    tenantId: string,
    accountId: string,
    subscriptionId: string,
    reason: 'subscription_canceled' | 'subscription_expired',
  ): Promise<void>;
}

/** A Prisma transaction client passthrough for repos that compose a write + outbox append. */
export type TxClient = Prisma.TransactionClient;
