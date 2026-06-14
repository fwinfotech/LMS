import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, WebhookSubscription } from '@repo/database';
import { isWebhookEventType } from '@repo/shared';
import { AuditRecorder } from '../../audit/audit-recorder.service.js';
import { AppException } from '../../common/app.exception.js';
import { buildPage, pageLimit } from '../../common/pagination.js';
import type { RequestActor } from '../../common/request-actor.js';
import { API_ENV, type ApiEnv } from '../../config/env.js';
import { PRISMA } from '../../database/database.module.js';
import { TenantPrismaService } from '../../rbac/tenant-prisma.service.js';
import { IntegrationEvents } from '../integration-events.js';
import {
  encryptSigningSecret,
  generateSigningSecret,
} from './webhook-signer.js';
import { WEBHOOK_EVENT_TYPES } from './event-catalog.js';
import type {
  CreateWebhookSubscriptionDto,
  EventCatalogDto,
  IssuedWebhookSubscriptionDto,
  UpdateWebhookSubscriptionDto,
  WebhookSubscriptionItemDto,
  WebhookSubscriptionListDto,
} from '../dto/webhooks.dto.js';
import type { CursorPaginationQueryDto } from '../../common/pagination.js';

/** Redact a URL to its host for the audit record (no query/path/secret in path). */
function urlHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}

/**
 * T032 — the webhook subscription service (feature 019, US2). create/list/get/
 * update/delete + the event catalog. Event types are catalog-validated
 * (default-deny on unknown → 400 UNKNOWN_EVENT_TYPE). The signing secret is
 * generated, AES-256-GCM-encrypted at rest (never one-way hashed — it must be
 * reproducible to sign HMACs), shown ONCE. Every write is audited in-tx; secrets
 * are never logged/audited.
 */
@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly audit: AuditRecorder,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  eventCatalog(): EventCatalogDto {
    return { eventTypes: [...WEBHOOK_EVENT_TYPES] };
  }

  private assertCatalog(eventTypes: readonly string[]): void {
    for (const type of eventTypes) {
      if (!isWebhookEventType(type)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          'UNKNOWN_EVENT_TYPE',
          `Unknown webhook event type: ${type}`,
        );
      }
    }
  }

  private toItem(s: WebhookSubscription): WebhookSubscriptionItemDto {
    return {
      id: s.id,
      url: s.url,
      eventTypes: s.eventTypes,
      status: s.status,
      createdAt: s.createdAt.toISOString(),
    };
  }

  async create(
    orgId: string,
    dto: CreateWebhookSubscriptionDto,
    actor: RequestActor,
  ): Promise<IssuedWebhookSubscriptionDto> {
    this.assertCatalog(dto.eventTypes);
    const signingSecret = generateSigningSecret();
    const signingSecretEnc = encryptSigningSecret(
      signingSecret,
      this.env.integrationSigningEncKey,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.webhookSubscription.create({
        data: {
          organizationId: orgId,
          url: dto.url,
          eventTypes: dto.eventTypes,
          signingSecretEnc,
          createdByAccountId: actor.accountId,
        },
      });
      await this.audit.record(
        IntegrationEvents.webhookSubscriptionCreated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          subscriptionId: row.id,
          newValue: { urlHost: urlHost(row.url), eventTypes: row.eventTypes },
        }),
        tx,
      );
      return row;
    });

    return {
      id: created.id,
      url: created.url,
      eventTypes: created.eventTypes,
      status: created.status,
      signingSecret,
      createdAt: created.createdAt.toISOString(),
    };
  }

  async list(
    orgId: string,
    query: CursorPaginationQueryDto,
  ): Promise<WebhookSubscriptionListDto> {
    void orgId;
    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.webhookSubscription.findMany({
      where: { deletedAt: null },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined
        ? { cursor: { id: query.cursor }, skip: 1 }
        : {}),
    });
    const page = buildPage(rows, limit, (row) => this.toItem(row));
    return { items: page.items, nextCursor: page.nextCursor };
  }

  private async loadOwned(id: string): Promise<WebhookSubscription> {
    const row = await this.tenantPrisma.tenant.webhookSubscription.findUnique({
      where: { id },
    });
    if (row === null || row.deletedAt !== null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOT_FOUND',
        'Webhook subscription not found',
      );
    }
    return row;
  }

  async update(
    orgId: string,
    id: string,
    dto: UpdateWebhookSubscriptionDto,
    actor: RequestActor,
  ): Promise<WebhookSubscriptionItemDto> {
    const existing = await this.loadOwned(id);
    if (dto.eventTypes !== undefined) this.assertCatalog(dto.eventTypes);

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await this.tenantPrisma.tenant.webhookSubscription.update({
        where: { id },
        data: {
          ...(dto.url !== undefined ? { url: dto.url } : {}),
          ...(dto.eventTypes !== undefined ? { eventTypes: dto.eventTypes } : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
        },
      });
      await this.audit.record(
        IntegrationEvents.webhookSubscriptionUpdated({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          subscriptionId: row.id,
          oldValue: {
            urlHost: urlHost(existing.url),
            eventTypes: existing.eventTypes,
            status: existing.status,
          },
          newValue: {
            urlHost: urlHost(row.url),
            eventTypes: row.eventTypes,
            status: row.status,
          },
        }),
        tx,
      );
      return row;
    });
    return this.toItem(updated);
  }

  async remove(orgId: string, id: string, actor: RequestActor): Promise<void> {
    await this.loadOwned(id);
    await this.prisma.$transaction(async (tx) => {
      await this.tenantPrisma.tenant.webhookSubscription.update({
        where: { id },
        data: { status: 'DISABLED', deletedAt: new Date() },
      });
      await this.audit.record(
        IntegrationEvents.webhookSubscriptionDeleted({
          organizationId: orgId,
          actorAccountId: actor.accountId,
          correlationId: actor.correlationId,
          subscriptionId: id,
        }),
        tx,
      );
    });
  }
}
