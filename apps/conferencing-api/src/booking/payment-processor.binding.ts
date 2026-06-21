import { createHmac, timingSafeEqual } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * Feature 034 — the SEPARATE collection-webhook signer (FR-002/FR-007). The client→
 * practitioner collection callback is verified with BOOKING_PAYMENT_WEBHOOK_SECRET — DISJOINT
 * from the SaaS WEBHOOK_SIGNING_SECRET — so the two pipelines never share a secret and a SaaS
 * webhook can never be replayed against the booking route (or vice versa). Deterministic
 * HMAC-SHA256 over the EXACT raw body bytes; fail-closed (an empty/mismatched signature is
 * rejected before any collection logic). NO network, NO vendor SDK.
 *
 * NOTE: order CREATION reuses the locally re-provided MockRazorpayAdapter (via
 * PAYMENT_PROCESSOR_PORT) — see booking.module.ts. Only the webhook SECRET differs, hence this
 * dedicated signer rather than touching BillingModule's adapter.
 */
@Injectable()
export class BookingWebhookSigner {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  /** Compute the signature a real processor would send for `rawBody` (test/dev helper). */
  sign(rawBody: string): string {
    return createHmac('sha256', this.env.bookingPaymentWebhookSecret)
      .update(rawBody, 'utf8')
      .digest('hex');
  }

  /** Verify the HMAC over the EXACT raw body bytes (fail-closed, constant-time). */
  verify(rawBody: string, signatureHeader: string): boolean {
    if (typeof signatureHeader !== 'string' || signatureHeader.length === 0) {
      return false;
    }
    const expected = this.sign(rawBody);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
