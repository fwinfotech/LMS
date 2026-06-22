import { createHmac, timingSafeEqual } from 'node:crypto';

import { SignatureInvalidError } from '@repo/novaflow-shared-kernel';

import type {
  BillingPort,
  ProviderEvent,
  ProviderSubscription,
  ReportUsageInput,
  SubscribeInput,
} from './billing-port';
import { defaultSeatsForTier } from './plan-catalog';

/**
 * 060 T030 — an in-memory {@link BillingPort} for unit/integration/invariant tests. No network. It
 * mints provider subscription ids, models the lifecycle deterministically, records reported usage so a
 * test can assert reconciliation, and verifies webhook signatures with the SAME HMAC scheme the Stripe
 * adapter uses (timestamp.payload, constant-time) so the signature invariant is exercised faithfully.
 */
export class FakeBillingAdapter implements BillingPort {
  private seq = 0;
  /** Usage reported to the "provider", keyed by idempotency key (so a retry is a no-op, FR-020). */
  readonly reportedUsage = new Map<string, ReportUsageInput>();

  constructor(private readonly webhookSecret = 'whsec_test') {}

  private mkSub(workspaceId: string, planTier: string, seats: number, status: ProviderSubscription['status']): ProviderSubscription {
    const start = new Date(0).toISOString();
    const end = new Date(30 * 24 * 3600 * 1000).toISOString();
    return {
      providerSubscriptionId: `sub_${workspaceId.slice(0, 8)}_${planTier}`,
      planTier,
      status,
      currentPeriodStart: start,
      currentPeriodEnd: end,
      seats,
    };
  }

  async subscribe(input: SubscribeInput): Promise<ProviderSubscription> {
    return this.mkSub(input.workspaceId, input.planTier, input.seats || defaultSeatsForTier(input.planTier), 'active');
  }

  async changePlan(providerSubscriptionId: string, planTier: string, seats: number): Promise<ProviderSubscription> {
    const ws = providerSubscriptionId.split('_')[1] ?? 'ws';
    return this.mkSub(ws, planTier, seats || defaultSeatsForTier(planTier), 'active');
  }

  async cancel(providerSubscriptionId: string): Promise<ProviderSubscription> {
    const ws = providerSubscriptionId.split('_')[1] ?? 'ws';
    return this.mkSub(ws, 'free', defaultSeatsForTier('free'), 'canceled');
  }

  async reportUsage(input: ReportUsageInput): Promise<void> {
    // Idempotent at the provider: re-reporting the same key does not double-count (FR-020).
    if (!this.reportedUsage.has(input.idempotencyKey)) {
      this.reportedUsage.set(input.idempotencyKey, input);
    }
  }

  /** Total quantity the provider recorded for a (subscription, metric, period) — for reconciliation. */
  reportedTotal(providerSubscriptionId: string, metric: string, period: string): number {
    let total = 0;
    for (const u of this.reportedUsage.values()) {
      if (u.providerSubscriptionId === providerSubscriptionId && u.metric === metric && u.period === period) {
        total += u.quantity;
      }
    }
    return total;
  }

  /** Sign a raw body the way a provider webhook would (test helper for the receiver). */
  sign(rawBody: string, timestamp = '1'): string {
    const mac = createHmac('sha256', this.webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
    return `t=${timestamp},v1=${mac}`;
  }

  verifyEvent(rawBody: string, signature: string | undefined): ProviderEvent {
    verifyStripeStyleSignature(this.webhookSecret, rawBody, signature);
    const parsed = JSON.parse(rawBody) as ProviderEvent;
    // The fake assigns a monotonic receive sequence when none is supplied (ordering for no-regression).
    return { ...parsed, sequence: parsed.sequence ?? ++this.seq };
  }
}

/**
 * Verify a Stripe-style `t=<ts>,v1=<hmac>` signature header (HMAC-SHA256 over `<ts>.<body>`,
 * constant-time compare). Throws {@link SignatureInvalidError} on any missing/malformed/invalid
 * signature — the single security gate every inbound provider event passes (FR-003, never 500).
 */
export function verifyStripeStyleSignature(secret: string, rawBody: string, signature: string | undefined): void {
  if (!signature) throw new SignatureInvalidError('missing provider signature');
  const parts = Object.fromEntries(
    signature.split(',').map((p) => {
      const [k, v] = p.split('=');
      return [k?.trim() ?? '', v?.trim() ?? ''];
    }),
  );
  const ts = parts['t'];
  const v1 = parts['v1'];
  if (!ts || !v1) throw new SignatureInvalidError('malformed provider signature');
  const expected = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(v1, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new SignatureInvalidError('invalid provider signature');
  }
}
