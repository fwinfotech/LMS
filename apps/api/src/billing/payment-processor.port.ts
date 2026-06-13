import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { PAYMENT_EVENT_TYPES, type PaymentEventTypeValue } from '@repo/shared';
import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T014 — the payment-processor seam (research B1). Razorpay is the production
 * processor; the MockRazorpayAdapter is the deterministic, NETWORK-FREE binding
 * used tonight (no live call, no vendor SDK). Live-mode is a later operational
 * swap with NO interface change (FR-017).
 */

/** A created processor order (a checkout intent). */
export interface ProcessorOrder {
  orderId: string;
  amountMinor: number;
  currency: string;
}

/** A created processor subscription (maps back to an org via processorSubscriptionRef). */
export interface ProcessorSubscription {
  subscriptionRef: string;
}

/** A tokenized payment method — NEVER raw card data (token/ref + display hint only). */
export interface ProcessorPaymentMethod {
  token: string;
  brandHint: string | null;
  last4Hint: string | null;
}

/** The processor-agnostic normalized webhook event the handler validates. */
export interface ProcessorEvent {
  id: string;
  type: PaymentEventTypeValue;
  /** epoch seconds (the stale-event ordering guard input). */
  createdAt: number;
  payload: {
    subscriptionRef?: string;
    amountMinor?: number;
    paymentMethodToken?: string;
    brandHint?: string;
    last4Hint?: string;
  };
}

export interface PaymentProcessorPort {
  createOrder(input: {
    amountMinor: number;
    currency: string;
  }): Promise<ProcessorOrder>;
  createSubscription(input: { planKey: string }): Promise<ProcessorSubscription>;
  attachPaymentMethod(input: { token: string }): Promise<ProcessorPaymentMethod>;
  /** Verify the HMAC over the EXACT raw body bytes (fail-closed before billing logic). */
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
  /** Parse + normalize the raw body to a ProcessorEvent (throws on unparseable JSON). */
  parseWebhookEvent(rawBody: string): ProcessorEvent;
  /** Test/dev helper: compute the signature a real processor would send. */
  signPayload(rawBody: string): string;
}

export const PAYMENT_PROCESSOR_PORT = Symbol('PAYMENT_PROCESSOR_PORT');

const NORMALIZED_TYPES = new Set<string>(PAYMENT_EVENT_TYPES);

/**
 * Deterministic mock: stable `mock_order_*` / `mock_sub_*` / `tok_*` ids and a
 * verifiable HMAC-SHA256 signature over the raw body with WEBHOOK_SIGNING_SECRET.
 * NO network, NO vendor SDK. The webhook payload may carry a payment-method
 * TOKEN only — never raw card data.
 */
@Injectable()
export class MockRazorpayAdapter implements PaymentProcessorPort {
  private counter = 0;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async createOrder(input: {
    amountMinor: number;
    currency: string;
  }): Promise<ProcessorOrder> {
    this.counter += 1;
    return {
      orderId: `mock_order_${this.counter}`,
      amountMinor: input.amountMinor,
      currency: input.currency,
    };
  }

  async createSubscription(input: {
    planKey: string;
  }): Promise<ProcessorSubscription> {
    this.counter += 1;
    return { subscriptionRef: `mock_sub_${input.planKey}_${this.counter}` };
  }

  async attachPaymentMethod(input: {
    token: string;
  }): Promise<ProcessorPaymentMethod> {
    return { token: input.token, brandHint: 'visa', last4Hint: '4242' };
  }

  signPayload(rawBody: string): string {
    return createHmac('sha256', this.env.webhookSigningSecret)
      .update(rawBody, 'utf8')
      .digest('hex');
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    if (typeof signatureHeader !== 'string' || signatureHeader.length === 0) {
      return false;
    }
    const expected = this.signPayload(rawBody);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  parseWebhookEvent(rawBody: string): ProcessorEvent {
    const parsed: unknown = JSON.parse(rawBody);
    if (parsed === null || typeof parsed !== 'object') {
      throw new Error('webhook body is not an object');
    }
    const obj = parsed as Record<string, unknown>;
    const id = typeof obj['id'] === 'string' ? obj['id'] : '';
    const type = typeof obj['type'] === 'string' ? obj['type'] : '';
    const createdAt = typeof obj['created_at'] === 'number' ? obj['created_at'] : 0;
    const rawPayload =
      obj['payload'] !== null && typeof obj['payload'] === 'object'
        ? (obj['payload'] as Record<string, unknown>)
        : {};
    const sub =
      rawPayload['subscription'] !== null &&
      typeof rawPayload['subscription'] === 'object'
        ? (rawPayload['subscription'] as Record<string, unknown>)
        : {};

    const payload: ProcessorEvent['payload'] = {};
    if (typeof sub['id'] === 'string') payload.subscriptionRef = sub['id'];
    if (typeof rawPayload['amount'] === 'number') {
      payload.amountMinor = rawPayload['amount'];
    }
    if (typeof rawPayload['paymentMethodToken'] === 'string') {
      payload.paymentMethodToken = rawPayload['paymentMethodToken'];
    }
    if (typeof rawPayload['brandHint'] === 'string') {
      payload.brandHint = rawPayload['brandHint'];
    }
    if (typeof rawPayload['last4Hint'] === 'string') {
      payload.last4Hint = rawPayload['last4Hint'];
    }

    return {
      id,
      type: NORMALIZED_TYPES.has(type)
        ? (type as PaymentEventTypeValue)
        : ('PAYMENT_SUCCEEDED' as PaymentEventTypeValue),
      createdAt,
      payload,
    };
  }
}
