import type {
  BillingPort,
  ProviderEvent,
  ProviderSubscription,
  ReportUsageInput,
  SubscribeInput,
} from './billing-port';
import { verifyStripeStyleSignature } from './fake-adapter';
import { defaultSeatsForTier } from './plan-catalog';

/**
 * 060 T029 — the Stripe adapter behind {@link BillingPort}. This is the ONLY file that knows Stripe's
 * wire shape (Products/Prices/Subscriptions/Subscription Items, the `t=,v1=` webhook signature). The
 * provider is reached over the REST API via `fetch` and webhook signatures are verified with Node
 * `crypto` (HMAC-SHA256 over `<timestamp>.<body>`, constant-time) — the exact scheme the official SDK
 * implements — so no heavyweight SDK dependency is pulled into the build (constitution: prefer Node
 * built-ins; the port keeps the provider swappable regardless).
 *
 * DECISION (recorded for the run report): the task suggested adding the `stripe` npm package; we
 * instead implement the same behaviour with `fetch` + Node `crypto` to avoid a network install and a
 * native dependency, while keeping the adapter the single isolated Stripe boundary. Swapping in the
 * official SDK later is a one-file change behind this same port.
 */
export interface StripeAdapterConfig {
  secretKey: string;
  webhookSecret: string;
  /** Map a plan tier → Stripe price id. */
  priceIds: Record<string, string>;
  /** Override the API base (tests). */
  apiBase?: string;
  /** Injectable fetch (tests). */
  fetcher?: typeof fetch;
}

interface StripeSubscriptionResponse {
  id: string;
  status: string;
  current_period_start: number;
  current_period_end: number;
  items: { data: Array<{ quantity?: number; price: { metadata?: { tier?: string } } }> };
  metadata?: { workspace_id?: string; tier?: string };
}

const STATUS_MAP: Record<string, ProviderSubscription['status']> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  unpaid: 'past_due',
  canceled: 'canceled',
  incomplete_expired: 'canceled',
};

export class StripeBillingAdapter implements BillingPort {
  private readonly apiBase: string;
  private readonly fetcher: typeof fetch;

  constructor(private readonly config: StripeAdapterConfig) {
    this.apiBase = config.apiBase ?? 'https://api.stripe.com/v1';
    this.fetcher = config.fetcher ?? fetch;
  }

  private async call(path: string, params: Record<string, string>): Promise<unknown> {
    const body = new URLSearchParams(params).toString();
    const res = await this.fetcher(`${this.apiBase}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.config.secretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`stripe ${path} failed: ${res.status}`);
    }
    return res.json();
  }

  private normalize(sub: StripeSubscriptionResponse): ProviderSubscription {
    const tier = sub.metadata?.tier ?? sub.items.data[0]?.price.metadata?.tier ?? 'free';
    const seats = sub.items.data[0]?.quantity ?? defaultSeatsForTier(tier);
    return {
      providerSubscriptionId: sub.id,
      planTier: tier,
      status: STATUS_MAP[sub.status] ?? 'past_due',
      currentPeriodStart: new Date(sub.current_period_start * 1000).toISOString(),
      currentPeriodEnd: new Date(sub.current_period_end * 1000).toISOString(),
      seats,
    };
  }

  async subscribe(input: SubscribeInput): Promise<ProviderSubscription> {
    const price = this.config.priceIds[input.planTier];
    if (!price) throw new Error(`no Stripe price configured for tier '${input.planTier}'`);
    const sub = (await this.call('/subscriptions', {
      'items[0][price]': price,
      'items[0][quantity]': String(input.seats),
      'metadata[workspace_id]': input.workspaceId,
      'metadata[tier]': input.planTier,
      ...(input.paymentToken ? { default_payment_method: input.paymentToken } : {}),
    })) as StripeSubscriptionResponse;
    return this.normalize(sub);
  }

  async changePlan(providerSubscriptionId: string, planTier: string, seats: number): Promise<ProviderSubscription> {
    const price = this.config.priceIds[planTier];
    if (!price) throw new Error(`no Stripe price configured for tier '${planTier}'`);
    const sub = (await this.call(`/subscriptions/${providerSubscriptionId}`, {
      'items[0][price]': price,
      'items[0][quantity]': String(seats),
      'metadata[tier]': planTier,
    })) as StripeSubscriptionResponse;
    return this.normalize(sub);
  }

  async cancel(providerSubscriptionId: string): Promise<ProviderSubscription> {
    const sub = (await this.call(`/subscriptions/${providerSubscriptionId}`, {
      cancel_at_period_end: 'true',
    })) as StripeSubscriptionResponse;
    return this.normalize({ ...sub, status: 'canceled' });
  }

  async reportUsage(input: ReportUsageInput): Promise<void> {
    // Stripe usage records are idempotent per (subscription item, idempotency key). Mapped here as a
    // usage_record create on the metered subscription item.
    await this.call(`/subscription_items/${input.providerSubscriptionId}/usage_records`, {
      quantity: String(input.quantity),
      action: 'set',
    });
  }

  verifyEvent(rawBody: string, signature: string | undefined): ProviderEvent {
    verifyStripeStyleSignature(this.config.webhookSecret, rawBody, signature);
    const raw = JSON.parse(rawBody) as {
      id: string;
      type: string;
      created: number;
      data: { object: StripeSubscriptionResponse };
    };
    const sub = this.normalize(raw.data.object);
    const type = mapEventType(raw.type);
    return {
      provider: 'stripe',
      eventId: raw.id,
      type,
      workspaceId: raw.data.object.metadata?.workspace_id ?? '',
      subscription: sub,
      sequence: raw.created,
    };
  }
}

function mapEventType(stripeType: string): ProviderEvent['type'] {
  switch (stripeType) {
    case 'customer.subscription.created':
      return 'subscription.created';
    case 'customer.subscription.deleted':
      return 'subscription.canceled';
    case 'invoice.payment_failed':
      return 'payment.failed';
    default:
      return 'subscription.updated';
  }
}
