/**
 * 060 T028 — the billing PORT (Art. X). Routes + the SubscriptionService depend on THIS, never on a
 * concrete provider SDK, so the payment provider is swappable without touching presentation. The
 * Stripe adapter and an in-memory fake both implement it.
 */

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled';

/** A provider-side subscription snapshot returned by subscribe/changePlan/verifyEvent. */
export interface ProviderSubscription {
  /** Provider subscription id (e.g. Stripe `sub_...`). */
  providerSubscriptionId: string;
  /** The plan tier the subscription is on. */
  planTier: string;
  status: SubscriptionStatus;
  /** ISO timestamps bounding the current billing period. */
  currentPeriodStart: string;
  currentPeriodEnd: string;
  /** Seats purchased on this subscription. */
  seats: number;
}

/**
 * A normalized provider lifecycle event (Stripe webhook → this shape). Carries the unique provider
 * event id used for exactly-once application (FR-004) and a monotonic `sequence` so an out-of-order
 * older event never regresses the durable subscription to a stale state.
 */
export interface ProviderEvent {
  provider: string;
  /** Unique provider event id (dedup key, FR-004). */
  eventId: string;
  type: 'subscription.created' | 'subscription.updated' | 'payment.failed' | 'subscription.canceled';
  workspaceId: string;
  subscription: ProviderSubscription;
  /** Monotonic ordering (provider event timestamp / sequence) — older events do not regress state. */
  sequence: number;
}

export interface SubscribeInput {
  workspaceId: string;
  planTier: string;
  seats: number;
  /** A payment-method / checkout token (test-mode in dev). */
  paymentToken?: string;
}

export interface ReportUsageInput {
  providerSubscriptionId: string;
  metric: string;
  quantity: number;
  /** The billing period the usage belongs to. */
  period: string;
  /** Idempotency key so a retried report does not double-count at the provider (FR-020). */
  idempotencyKey: string;
}

/**
 * The billing provider port. Implementations: {@link StripeBillingAdapter} (production) and
 * {@link FakeBillingAdapter} (tests). `verifyEvent` is the security-critical seam: it returns the
 * normalized event ONLY when the raw payload's signature verifies, else throws SIGNATURE_INVALID — a
 * forged/unsigned event never reaches the SubscriptionService (FR-003).
 */
export interface BillingPort {
  subscribe(input: SubscribeInput): Promise<ProviderSubscription>;
  changePlan(providerSubscriptionId: string, planTier: string, seats: number): Promise<ProviderSubscription>;
  cancel(providerSubscriptionId: string): Promise<ProviderSubscription>;
  reportUsage(input: ReportUsageInput): Promise<void>;
  /**
   * Verify a raw inbound webhook payload + signature and return the normalized event. Throws
   * {@link import('@repo/novaflow-shared-kernel').SignatureInvalidError} on a missing/invalid signature —
   * never returns a partially-trusted event.
   */
  verifyEvent(rawBody: string, signature: string | undefined): ProviderEvent;
}
