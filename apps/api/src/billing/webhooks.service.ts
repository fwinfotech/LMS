import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@repo/database';
import {
  correlationId,
  webhookEventSchema,
  type PaymentEventTypeValue,
} from '@repo/shared';
import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import { API_ENV, type ApiEnv } from '../config/env.js';
import { PRISMA } from '../database/database.module.js';
import { BillingEvents } from './billing-events.js';
import { DunningService } from './dunning.service.js';
import { InvoiceIssuer } from './invoice-issuer.service.js';
import {
  PAYMENT_PROCESSOR_PORT,
  type PaymentProcessorPort,
} from './payment-processor.port.js';

export interface WebhookResult {
  received: boolean;
  applied: boolean;
  eventId: string;
}

/**
 * T044 — the WebhooksService: the fail-closed, exactly-once inbound pipeline
 * (contracts/webhooks.md). (1) signature; (2) Zod parse; (3) org mapping via the
 * stored processorSubscriptionRef (never a client org id); (4) stale guard;
 * (5) exactly-once apply in one tx (insert the unique (processor,eventId) ledger
 * row → a duplicate is a caught no-op, apply the effect, advance
 * lastAppliedEventAt, issue the period invoice on PAYMENT_SUCCEEDED, emit
 * payment.event_applied) — all atomic. Stores tokens/refs only; never raw card
 * data; financial/PII redacted in logs.
 */
@Injectable()
export class WebhooksService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(PAYMENT_PROCESSOR_PORT)
    private readonly processor: PaymentProcessorPort,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditRecorder,
    private readonly invoices: InvoiceIssuer,
    private readonly dunning: DunningService,
  ) {}

  async handle(
    processorName: string,
    rawBody: string,
    signatureHeader: string,
  ): Promise<WebhookResult> {
    if (processorName !== 'razorpay') {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Unknown processor');
    }

    // (1) Signature — fail-closed before any billing logic.
    if (!this.processor.verifyWebhookSignature(rawBody, signatureHeader)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_VALIDATION_FAILED',
        'Invalid webhook signature',
      );
    }

    // (2) Parse + Zod validate (rejects malformed/extra-field payloads).
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_VALIDATION_FAILED',
        'Malformed webhook body',
      );
    }
    const validation = webhookEventSchema.safeParse(parsedJson);
    if (!validation.success) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_VALIDATION_FAILED',
        'Webhook payload failed validation',
      );
    }
    const event = validation.data;
    const cid = correlationId();

    // (3) Map to org via the stored processorSubscriptionRef (never a client org id).
    const subscriptionRef = event.payload.subscription?.id;
    const subscription =
      subscriptionRef === undefined
        ? null
        : await this.prisma.subscription.findUnique({
            where: { processorSubscriptionRef: subscriptionRef },
          });
    if (subscription === null) {
      await this.audit.record(
        BillingEvents.paymentEventRejected({
          organizationId: null,
          correlationId: cid,
          eventId: event.id,
          reason: 'unmappable',
        }),
      );
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Webhook could not be mapped to a subscription',
      );
    }

    // (4) Stale guard — an older event must not overwrite newer state.
    const eventTimestamp = new Date(event.created_at * 1000);
    if (
      subscription.lastAppliedEventAt !== null &&
      eventTimestamp.getTime() < subscription.lastAppliedEventAt.getTime()
    ) {
      await this.audit.record(
        BillingEvents.paymentEventRejected({
          organizationId: subscription.organizationId,
          correlationId: cid,
          eventId: event.id,
          reason: 'stale',
        }),
      );
      throw new AppException(
        HttpStatus.CONFLICT,
        'WEBHOOK_STALE_EVENT',
        'Webhook event is older than the last applied event',
      );
    }

    // (5) Exactly-once apply in one transaction.
    try {
      return await this.prisma.$transaction(async (tx) => {
        // The unique (processor, eventId) row is the exactly-once primitive.
        await tx.processedWebhookEvent.create({
          data: {
            processor: processorName,
            eventId: event.id,
            eventType: event.type as PaymentEventTypeValue,
            eventTimestamp,
            organizationId: subscription.organizationId,
            subscriptionId: subscription.id,
            correlationId: cid,
          },
        });

        await this.applyEffect(tx, subscription.id, subscription.organizationId, event, cid);

        await tx.subscription.update({
          where: { id: subscription.id },
          data: { lastAppliedEventAt: eventTimestamp },
        });

        await this.audit.record(
          BillingEvents.paymentEventApplied({
            organizationId: subscription.organizationId,
            correlationId: cid,
            eventId: event.id,
            newValue: { eventType: event.type },
          }),
          tx,
        );

        return { received: true, applied: true, eventId: event.id };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Duplicate (processor, eventId) — already applied; idempotent no-op.
        return { received: true, applied: false, eventId: event.id };
      }
      throw error;
    }
  }

  private async applyEffect(
    tx: Prisma.TransactionClient,
    subscriptionId: string,
    organizationId: string,
    event: {
      type: PaymentEventTypeValue;
      payload: {
        paymentMethodToken?: string | undefined;
        brandHint?: string | undefined;
        last4Hint?: string | undefined;
      };
    },
    cid: string,
  ): Promise<void> {
    switch (event.type) {
      case 'PAYMENT_SUCCEEDED': {
        const now = new Date();
        const periodStart = now;
        const periodEnd = new Date(now.getTime() + 30 * 86_400_000);
        await tx.subscription.update({
          where: { id: subscriptionId },
          data: {
            status: 'ACTIVE',
            pastDueSince: null,
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
          },
        });
        // Store a tokenized payment method (NEVER raw card data) when provided.
        if (event.payload.paymentMethodToken !== undefined) {
          await tx.paymentMethodRef.create({
            data: {
              organizationId,
              subscriptionId,
              processor: 'razorpay',
              token: event.payload.paymentMethodToken,
              ...(event.payload.brandHint !== undefined
                ? { brandHint: event.payload.brandHint }
                : {}),
              ...(event.payload.last4Hint !== undefined
                ? { last4Hint: event.payload.last4Hint }
                : {}),
            },
          });
        }
        // Feature 040 — a successful payment RECOVERS any open dunning schedule (exactly-once,
        // inside this same webhook transaction).
        await this.dunning.recoverOnSuccess(tx, {
          organizationId,
          subscriptionId,
          correlationId: cid,
          at: now,
        });
        const sub = await tx.subscription.findUniqueOrThrow({
          where: { id: subscriptionId },
          include: { plan: true },
        });
        await this.invoices.issueInvoice(tx, {
          organizationId,
          subscription: sub,
          periodStart,
          periodEnd,
          correlationId: cid,
        });
        break;
      }
      case 'PAYMENT_FAILED': {
        await tx.subscription.update({
          where: { id: subscriptionId },
          data: { status: 'PAST_DUE', pastDueSince: new Date() },
        });
        // Feature 040 — a failed payment OPENS a server-authoritative dunning schedule (idempotent:
        // a replayed PAYMENT_FAILED opens exactly one — the @@unique([subscriptionId, status])
        // guard, SC-003). Runs inside this same exactly-once webhook transaction.
        await this.dunning.openOnFailure(tx, {
          organizationId,
          subscriptionId,
          correlationId: cid,
        });
        break;
      }
      case 'SUBSCRIPTION_CANCELLED': {
        await tx.subscription.update({
          where: { id: subscriptionId },
          data: { status: 'CANCELLED', cancelledAt: new Date() },
        });
        break;
      }
      case 'SUBSCRIPTION_UPDATED': {
        // Reconcile is a no-op at MVP beyond recording the applied event.
        void cid;
        break;
      }
    }
  }
}
