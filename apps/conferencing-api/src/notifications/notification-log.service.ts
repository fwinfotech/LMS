import { HttpStatus, Injectable } from '@nestjs/common';
import type { NotificationLog } from '@repo/conferencing-db';

import { AppException } from '../common/app.exception.js';
import { buildPage, type Page, pageLimit } from '../common/pagination.js';
import { TenantPrismaService } from '../rbac/tenant-prisma.service.js';
import type {
  NotificationKindValue,
  NotificationLogEntryDto,
  NotificationLogItemDto,
} from './dto/notification-log.dto.js';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_STATUSES,
  type NotificationChannelValue,
  type NotificationStatusValue,
} from './dto/notification-log.dto.js';

/**
 * T051 — the delivery-log read surface (US6; contracts/delivery-log.md).
 * Cursor-paginated list (newest first, optional kind/status/channel filters) +
 * get-one (with the rendered content). Org-scoped via TenantPrismaService (another
 * org is NOT_FOUND). NEVER returns the raw recipient address (recipientRef only).
 */
@Injectable()
export class NotificationLogService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  async list(query: {
    limit?: number;
    cursor?: string;
    kind?: NotificationKindValue;
    status?: NotificationStatusValue;
    channel?: NotificationChannelValue;
  }): Promise<Page<NotificationLogItemDto>> {
    if (query.kind !== undefined) this.requireKind(query.kind);
    if (query.status !== undefined) this.requireStatus(query.status);
    if (query.channel !== undefined) this.requireChannel(query.channel);

    const limit = pageLimit(query.limit);
    const rows = await this.tenantPrisma.tenant.notificationLog.findMany({
      where: {
        organizationId: this.tenantPrisma.organizationId,
        ...(query.kind !== undefined ? { kind: query.kind } : {}),
        ...(query.status !== undefined ? { status: query.status } : {}),
        ...(query.channel !== undefined ? { channel: query.channel } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor !== undefined ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    return buildPage(rows, limit, (row) => this.toItem(row));
  }

  async getOne(id: string): Promise<NotificationLogEntryDto> {
    const row = await this.tenantPrisma.tenant.notificationLog.findFirst({
      where: { id, organizationId: this.tenantPrisma.organizationId },
    });
    if (row === null) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'NOTIFICATION_NOT_FOUND',
        'Notification not found',
      );
    }
    return {
      ...this.toItem(row),
      renderedSubject: row.renderedSubject,
      renderedBody: row.renderedBody,
      providerMessageId: row.providerMessageId,
      lastWebhookAt: row.lastWebhookAt?.toISOString() ?? null,
    };
  }

  private toItem(row: NotificationLog): NotificationLogItemDto {
    return {
      id: row.id,
      kind: row.kind as NotificationKindValue,
      channel: row.channel as NotificationChannelValue,
      state: row.state,
      locale: row.locale,
      status: row.status as NotificationStatusValue,
      dedupeKey: row.dedupeKey,
      sourceRef: row.sourceRef,
      recipientRef: row.recipientRef,
      recipientDisplayName: row.recipientDisplayName,
      reason: row.reason,
      correlationId: row.correlationId,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private requireKind(kind: string): void {
    if (
      !(
        [
          'MEETING_REMINDER',
          'MEETING_CANCELLED',
          'MEETING_RESCHEDULED',
          'SOMEONE_WAITING',
          'RECORDING_STARTED',
          'NO_SHOW_FOLLOW_UP',
          'FEEDBACK_REQUEST',
          'CERTIFICATE_READY',
          'BILLING_TRIAL_CONVERTED',
          'BILLING_TRIAL_LAPSED',
          'BILLING_PAYMENT_FAILED',
          'BILLING_PAYMENT_RECEIPT',
          'BILLING_SUBSCRIPTION_CANCELLED',
        ] as readonly string[]
      ).includes(kind)
    ) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Unknown kind filter');
    }
  }

  private requireStatus(status: string): void {
    if (!(NOTIFICATION_STATUSES as readonly string[]).includes(status)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Unknown status filter');
    }
  }

  private requireChannel(channel: string): void {
    if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', 'Unknown channel filter');
    }
  }
}
