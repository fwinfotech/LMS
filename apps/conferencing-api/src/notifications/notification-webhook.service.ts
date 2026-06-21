import { Inject, Injectable } from '@nestjs/common';
import { type NotificationDeliveryStatus, type PrismaClient } from '@repo/conferencing-db';
import { correlationId } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { PRISMA } from '../database/database.module.js';
import type { NotificationWebhookPayload } from './dto/notification-webhook.dto.js';
import { NotificationEvents } from './notification-events.js';

/**
 * T054 — the provider delivery/bounce reconciliation (R9). Matches by
 * `providerMessageId` → its row's org is authoritative; the terminal status is
 * monotonic (a backwards/duplicate event → noop); an unknown / cross-tenant id is
 * IGNORED (never creates a row). A bounce/failure emits `notification.bounced` and
 * stamps `lastWebhookAt`. Idempotent.
 */
@Injectable()
export class NotificationWebhookService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  async handle(
    payload: NotificationWebhookPayload,
  ): Promise<{ status: 'applied' | 'noop' | 'ignored' }> {
    const row = await this.prisma.notificationLog.findFirst({
      where: { providerMessageId: payload.providerMessageId },
    });
    // Unknown provider id → ignore; never create (FR-024/SC-009).
    if (row === null) {
      return { status: 'ignored' };
    }

    const target = this.targetStatus(payload.event);
    // Monotonic: do not move a row back from a terminal status to an equal/earlier one.
    if (!this.canAdvance(row.status)) {
      return { status: 'noop' };
    }

    const cid = correlationId();
    const occurredAt = this.parseDate(payload.occurredAt);
    await this.prisma.$transaction(async (tx) => {
      await tx.notificationLog.update({
        where: { id: row.id },
        data: {
          status: target,
          lastWebhookAt: occurredAt,
          ...(payload.reason !== undefined ? { reason: payload.reason } : {}),
        },
      });
      if (target === 'BOUNCED' || target === 'FAILED') {
        await this.audit.record(
          NotificationEvents.bounced({
            organizationId: row.organizationId,
            notificationLogId: row.id,
            status: target,
            reason: payload.reason ?? null,
            correlationId: cid,
          }),
          tx,
        );
      }
    });
    return { status: 'applied' };
  }

  private targetStatus(event: NotificationWebhookPayload['event']): NotificationDeliveryStatus {
    switch (event) {
      case 'delivered':
        return 'DELIVERED';
      case 'bounced':
        return 'BOUNCED';
      case 'failed':
        return 'FAILED';
    }
  }

  /**
   * Reconciliation is only valid from a non-terminal send state (RENDERED/SENT).
   * A row already DELIVERED/BOUNCED/FAILED is terminal — any further event is a
   * no-op (duplicate/stale, the WEBHOOK_STALE_EVENT semantics).
   */
  private canAdvance(current: NotificationDeliveryStatus): boolean {
    return current === 'RENDERED' || current === 'SENT';
  }

  private parseDate(value: string): Date {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? new Date() : date;
  }
}
