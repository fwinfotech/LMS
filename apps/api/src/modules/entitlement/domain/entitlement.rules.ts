import { graceWindowMs } from './grace-window';

/** The reason an entitlement exists (039, FR-002). Each kind has its own validity condition. */
export type EntitlementSourceKind = 'purchase' | 'subscription' | 'seat';

/** The lifecycle state of an entitlement row. */
export type EntitlementState = 'live' | 'revoked';

/** Why a revocation happened (audit/observability only). */
export type RevokeReason =
  | 'refund'
  | 'subscription_expired'
  | 'subscription_canceled'
  | 'seat_revoked';

/**
 * A live-evaluable snapshot of an entitlement row plus the subscription period end when the source is a
 * subscription. Pure value the resolver and grant service reason over — no infra.
 */
export interface EntitlementRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly accountId: string;
  readonly courseId: string;
  readonly sourceKind: EntitlementSourceKind;
  readonly sourceRef: string;
  readonly state: EntitlementState;
  /** Subscription period end for a `subscription` source; null/undefined otherwise. */
  readonly periodEnd?: Date | null;
  /**
   * Subscription status for a `subscription` source (e.g. `active` | `canceled` | `past_due`);
   * null/undefined otherwise. Read at liveness time so a cancel-at-period-end closes access
   * immediately, independent of any revoke sweep (fail-closed — FIX-2/P2).
   */
  readonly subscriptionStatus?: string | null;
}

/**
 * Is this entitlement a live grant at `now`?
 *
 * - Any `revoked` row is never live (a refunded/cancelled/released source can never grant — INV-3).
 * - A `purchase` or `seat` source that is still `live` is live (no time bound; revocation is explicit).
 * - A `subscription` source is live only while the underlying subscription is `active` AND within
 *   `currentPeriodEnd + graceWindow` (default 0 = period end, fail-closed — INV-6/FR-014). Any non-`active`
 *   subscription status (e.g. `canceled`, `past_due`) is treated as NOT live AT READ TIME, independent of
 *   any revoke sweep — so a cancel-at-period-end closes access immediately (FIX-2/P2). Past the period
 *   boundary it is also not-live even if the row has not yet been swept to `revoked`, so the resolver
 *   never serves an expired or canceled subscription as live.
 */
export const isLive = (e: EntitlementRecord, now: Date, graceHours: number): boolean => {
  if (e.state !== 'live') return false;
  if (e.sourceKind === 'subscription') {
    if (!e.periodEnd) return false; // a subscription with no known period end cannot be proven live
    if (e.subscriptionStatus !== 'active') return false; // fail-closed: canceled/past_due → not live
    return now.getTime() <= e.periodEnd.getTime() + graceWindowMs(graceHours);
  }
  return true;
};

/**
 * Multi-source combinator (FR-006, INV-3): access is open while **any** one source is live, and closed
 * only when **no** live source remains. The resolver allows iff this is true over the account+course's
 * entitlements.
 */
export const anyLiveSource = (
  entitlements: readonly EntitlementRecord[],
  now: Date,
  graceHours: number,
): boolean => entitlements.some((e) => isLive(e, now, graceHours));
