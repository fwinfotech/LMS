import {
  HttpStatus,
  Inject,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { Prisma, type PrismaClient, type WebhookDelivery } from '@repo/database';
import { correlationId, type WebhookPayload } from '@repo/shared';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { AppException } from '../../common/app.exception.js';
import { buildPage, pageLimit } from '../../common/pagination.js';
import type { RequestActor } from '../../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import {
  IntegrationEventBus,
  type WebhookDomainEvent,
  type WebhookEventHandler,
} from '../integration-event-bus.js';
import { IntegrationEvents } from '../integration-events.js';
import {
  WEBHOOK_SENDER_PORT,
  type WebhookSenderPort,
} from './webhook-sender.port.js';
import {
  backoff,
  buildWebhookHeaders,
  decryptSigningSecret,
} from './webhook-signer.js';
import type {
  ListDeliveriesQueryDto,
  ReplayAckDto,
  WebhookDeliveryDetailDto,
  WebhookDeliveryItemDto,
  WebhookDeliveryListDto,
} from '../dto/webhooks.dto.js';

/**
 * T034 — the webhook delivery pipeline (feature 019, US2). Registered as the
 * webhook handler on the IntegrationEventBus: a fanned catalog event enqueues a
 * minimum-metadata, idempotent WebhookDelivery per ENABLED matching subscription.
 * `deliverOne` signs the canonical bytes (HMAC over the decrypted signing secret),
 * POSTs via the WEBHOOK_SENDER_PORT (mock in tests), appends a per-attempt log, and
 * transitions (2xx → DELIVERED; else backoff → RETRYING; at the bound → FAILED).
 * Replay mints a NEW delivery reusing the same idempotency key. All audited.
 */
@Injectable()
export class DeliveriesService implements WebhookEventHandler, OnModuleInit {
  constructor(
    private readonly audit: AuditRecorder,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(WEBHOOK_SENDER_PORT) private readonly sender: WebhookSenderPort,
    private readonly bus: IntegrationEventBus,
  ) {}

  onModuleInit(): void {
    this.bus.registerWebhookHandler(this);
  }

  async handleWebhookEvent(event: WebhookDomainEvent): Promise<void> {
    await this.enqueueForEvent(event);
  }

  /** Fan out an event to every ENABLED subscription that listed its type. */
  async enqueueForEvent(event: WebhookDomainEvent): Promise<void> {
    const subscriptions = await this.prisma.webhookSubscription.findMany({
      where: {
        organizationId: event.organizationId,
        status: 'ENABLED',
        deletedAt: null,
        eventTypes: { has: event.type },
      },
    });
    for (const subscription of subscriptions) {
      const idempotencyKey = `${event.type}:${event.organizationId}:${
        event.data['id'] ?? event.occurredAt.toISOString()
      }`;
      const payload: WebhookPayload = {
        id: idempotencyKey,
        type: event.type,
        occurredAt: event.occurredAt.toISOString(),
        organizationId: event.organizationId,
        data: event.data,
      };
      try {
        await this.prisma.webhookDelivery.create({
          data: {
            organizationId: event.organizationId,
            subscriptionId: subscription.id,
            eventType: event.type,
            idempotencyKey,
            payload: payload as unknown as Prisma.InputJsonValue,
            maxAttempts: this.env.webhookMaxAttempts,
            nextAttemptAt: new Date(),
            correlationId: correlationId(),
          },
        });
      } catch (error) {
        // A re-fanned event never double-enqueues (the unique guard). Ignore P2002.
        if (
          !(
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )
        ) {
          throw error;
        }
      }
    }
  }

  /** Deliver a single due delivery: sign, POST, log the attempt, transition. */
  async deliverOne(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { subscription: true },
    });
    if (
      delivery === null ||
      delivery.status === 'DELIVERED' ||
      delivery.status === 'FAILED'
    ) {
      return;
    }
    const secret = decryptSigningSecret(
      delivery.subscription.signingSecretEnc,
      this.env.integrationSigningEncKey,
    );
    const body = JSON.stringify(delivery.payload);
    const headers = buildWebhookHeaders({
      payload: delivery.payload,
      secret,
      eventId: delivery.idempotencyKey,
      eventType: delivery.eventType,
      occurredAt:
        (delivery.payload as { occurredAt?: string }).occurredAt ??
        delivery.createdAt.toISOString(),
    });

    const result = await this.sender.send({
      url: delivery.subscription.url,
      headers,
      body,
    });
    const attemptNumber = delivery.attempt + 1;
    const succeeded = 'statusCode' in result && result.statusCode < 300;
    const responseCode = 'statusCode' in result ? result.statusCode : null;
    const outcome = succeeded
      ? 'success'
      : 'statusCode' in result
        ? 'http_error'
        : 'unreachable';

    await this.prisma.$transaction(async (tx) => {
      await tx.webhookDeliveryAttempt.create({
        data: {
          deliveryId: delivery.id,
          attemptNumber,
          ...(responseCode !== null ? { responseCode } : {}),
          outcome,
        },
      });
      if (succeeded) {
        await tx.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'DELIVERED',
            attempt: attemptNumber,
            lastResponseCode: responseCode,
            deliveredAt: new Date(),
          },
        });
        await this.audit.record(
          IntegrationEvents.webhookDeliverySucceeded({
            organizationId: delivery.organizationId,
            correlationId: delivery.correlationId,
            deliveryId: delivery.id,
            newValue: { attempt: attemptNumber, responseCode },
          }),
          tx,
        );
        return;
      }

      if (attemptNumber >= delivery.maxAttempts) {
        await tx.webhookDelivery.update({
          where: { id: delivery.id },
          data: {
            status: 'FAILED',
            attempt: attemptNumber,
            lastResponseCode: responseCode,
            failedAt: new Date(),
          },
        });
        await this.audit.record(
          IntegrationEvents.webhookDeliveryFailed({
            organizationId: delivery.organizationId,
            correlationId: delivery.correlationId,
            deliveryId: delivery.id,
            newValue: { attempt: attemptNumber, responseCode },
          }),
          tx,
        );
        return;
      }

      const delaySec = backoff(attemptNumber, this.env.webhookBackoffBaseSec);
      await tx.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'RETRYING',
          attempt: attemptNumber,
          lastResponseCode: responseCode,
          nextAttemptAt: new Date(Date.now() + delaySec * 1000),
        },
      });
    });
  }

  private toItem(d: WebhookDelivery): WebhookDeliveryItemDto {
    return {
      id: d.id,
      subscriptionId: d.subscriptionId,
      eventType: d.eventType,
      idempotencyKey: d.idempotencyKey,
      status: d.status,
      attempt: d.attempt,
      lastResponseCode: d.lastResponseCode,
      deliveredAt: d.deliveredAt?.toISOString() ?? null,
      failedAt: d.failedAt?.toISOString() ?? null,
      replayOfDeliveryId: d.replayOfDeliveryId,
      createdAt: d.createdAt.toISOString(),
    };
  }

  async list(
    orgId: string,
    query: ListDeliveriesQueryDto,
  ): Promise<WebhookDeliveryListDto> {
    const limit = pageLimit(query.limit);
    // Explicit org filter (this service is a singleton — it runs from the sweeper too —
    // so it cannot use the request-scoped tenant client; the org is the route param).
    const rows = await this.prisma.webhookDelivery.findMany({
      where: {
        organizationId: orgId,
        ...(query.subscriptionId !== undefined
          ? { subscriptionId: query.subscriptionId }
          : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.eventType !== undefined ? { eventType: query.eventType } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const page = buildPage(rows, limit, (row) => this.toItem(row));
    return { items: page.items, nextCursor: page.nextCursor };
  }

  async get(orgId: string, id: string): Promise<WebhookDeliveryDetailDto> {
    const row = await this.prisma.webhookDelivery.findFirst({
      where: { id, organizationId: orgId },
      include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
    });
    if (row === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Delivery not found');
    }
    return {
      ...this.toItem(row),
      payload: row.payload as Record<string, unknown>,
      attempts: row.attempts.map((a) => ({
        attemptNumber: a.attemptNumber,
        responseCode: a.responseCode,
        outcome: a.outcome,
        occurredAt: a.occurredAt.toISOString(),
      })),
    };
  }

  async replay(
    orgId: string,
    id: string,
    actor: RequestActor,
  ): Promise<ReplayAckDto> {
    const source = await this.prisma.webhookDelivery.findFirst({
      where: { id, organizationId: orgId },
      include: { subscription: true },
    });
    if (source === null) {
      throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Delivery not found');
    }
    if (source.subscription.deletedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        'DELIVERY_NOT_REPLAYABLE',
        'The target subscription has been deleted',
      );
    }

    const replay = await this.prisma.$transaction(async (tx) => {
      const row = await tx.webhookDelivery.create({
        data: {
          organizationId: orgId,
          subscriptionId: source.subscriptionId,
          eventType: source.eventType,
          idempotencyKey: source.idempotencyKey,
          payload: source.payload as Prisma.InputJsonValue,
          maxAttempts: this.env.webhookMaxAttempts,
          nextAttemptAt: new Date(),
          replayOfDeliveryId: source.id,
          correlationId: correlationId(),
        },
      });
      await this.audit.record(
        IntegrationEvents.webhookDeliveryReplayed({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          deliveryId: row.id,
          replayOfDeliveryId: source.id,
        }),
        tx,
      );
      return row;
    });

    return {
      deliveryId: replay.id,
      replayOfDeliveryId: source.id,
      status: replay.status,
    };
  }
}
