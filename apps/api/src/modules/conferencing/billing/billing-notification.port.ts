import { Injectable } from '@nestjs/common';
import { Logger } from 'nestjs-pino';

/**
 * T015 — billing notification/dunning seam (feature 016 owns DELIVERY). This
 * feature OWNS the trigger decisions (trial-ending / payment-failure / receipt)
 * and fires the INTENT here; it does NOT send email/SMS (FR-030). The default
 * adapter logs the intent and sends nothing (financial/PII redacted — no card
 * data ever passes through this port).
 *
 * NOTE: the audit of each transition is emitted by the sweeper/webhook handler
 * (the component performing the state change) — NOT this adapter — so it is
 * exactly-once regardless of which adapter is bound (the 002 NotificationPort
 * precedent).
 */
export type BillingNotificationKind =
  | 'trial_converted'
  | 'trial_lapsed'
  | 'payment_failed'
  | 'payment_receipt'
  | 'subscription_cancelled';

export interface BillingNotificationIntent {
  organizationId: string;
  kind: BillingNotificationKind;
  correlationId: string;
}

export interface BillingNotificationPort {
  notify(intent: BillingNotificationIntent): Promise<void>;
}

export const BILLING_NOTIFICATION_PORT = Symbol('BILLING_NOTIFICATION_PORT');

/** Default binding: log the intent only (no email sent — feature 016 seam). */
@Injectable()
export class LoggingBillingNotificationAdapter implements BillingNotificationPort {
  constructor(private readonly logger: Logger) {}

  async notify(intent: BillingNotificationIntent): Promise<void> {
    this.logger.log(
      {
        notification: 'billing_intent',
        organizationId: intent.organizationId,
        kind: intent.kind,
        correlationId: intent.correlationId,
      },
      'billing notification intent (no send — feature 016 seam)',
    );
  }
}
