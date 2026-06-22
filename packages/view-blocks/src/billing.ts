/**
 * 060 T035 — billing read-model (US1). A pure projection of the billing/subscription wire view into a
 * display-ready shape (plan, status, renewal, seats purchased vs in-use, derived seat availability).
 * Framework-agnostic so web + mobile share it (Art. X).
 */
export interface BillingViewInput {
  planTier: string;
  status: string;
  currentPeriodEnd: string | null;
  seatsPurchased: number;
  seatsInUse: number;
}

export interface BillingView {
  planTier: string;
  status: string;
  /** Human renewal label (period end) or null when on the free plan. */
  renewal: string | null;
  seatsPurchased: number;
  seatsInUse: number;
  seatsAvailable: number;
  /** True when seats are exhausted (UI nudges an upgrade). */
  seatsExhausted: boolean;
  isPaid: boolean;
  isPastDue: boolean;
}

export function buildBillingView(input: BillingViewInput): BillingView {
  const available = Math.max(0, input.seatsPurchased - input.seatsInUse);
  return {
    planTier: input.planTier,
    status: input.status,
    renewal: input.status === 'free' ? null : input.currentPeriodEnd,
    seatsPurchased: input.seatsPurchased,
    seatsInUse: input.seatsInUse,
    seatsAvailable: available,
    seatsExhausted: available === 0 && input.seatsPurchased > 0,
    isPaid: input.planTier !== 'free' && input.status !== 'canceled' && input.status !== 'free',
    isPastDue: input.status === 'past_due',
  };
}
