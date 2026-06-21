import { Inject, Injectable } from '@nestjs/common';
import type { NotificationKind, PrismaClient } from '@repo/database';
import { PRISMA } from '../../database/database.module.js';
import type {
  BillingNotificationIntent,
  BillingNotificationKind,
  BillingNotificationPort,
} from '../../billing/billing-notification.port.js';
import {
  NotificationDeliveryService,
  type DeliveryRecipient,
} from '../notification-delivery.service.js';

const KIND_MAP: Record<BillingNotificationKind, NotificationKind> = {
  trial_converted: 'BILLING_TRIAL_CONVERTED',
  trial_lapsed: 'BILLING_TRIAL_LAPSED',
  payment_failed: 'BILLING_PAYMENT_FAILED',
  payment_receipt: 'BILLING_PAYMENT_RECEIPT',
  subscription_cancelled: 'BILLING_SUBSCRIPTION_CANCELLED',
};

/**
 * T058 — the real binding for 015's BILLING_NOTIFICATION_PORT. Maps each
 * BillingNotificationKind to its NotificationKind, delivers one notice to the
 * billing contact (the org Owner), deduped per (org, billing event). The intent
 * carries only org + kind + correlationId (already finance/PII-free) — NO card or
 * financial-sensitive data passes through this path.
 */
@Injectable()
export class BillingNotificationAdapter implements BillingNotificationPort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly delivery: NotificationDeliveryService,
  ) {}

  async notify(intent: BillingNotificationIntent): Promise<void> {
    const recipient = await this.billingContact(intent.organizationId);
    if (recipient === null) return;

    const org = await this.prisma.organization.findUnique({
      where: { id: intent.organizationId },
      select: { name: true },
    });

    await this.delivery.deliver({
      organizationId: intent.organizationId,
      kind: KIND_MAP[intent.kind],
      sourceRef: `billing:${intent.kind}`,
      recipients: [recipient],
      placeholders: {
        organizationName: org?.name ?? 'your organization',
      },
      correlationId: intent.correlationId,
      auditNotable: true,
    });
  }

  /** The billing contact = the org Owner (the active OWNER membership). */
  private async billingContact(
    organizationId: string,
  ): Promise<DeliveryRecipient | null> {
    const owner = await this.prisma.membership.findFirst({
      where: { organizationId, role: 'OWNER', status: 'ACTIVE' },
      select: { account: { select: { id: true, email: true, displayName: true } } },
    });
    if (owner === null) return null;
    return {
      email: owner.account.email,
      displayName: owner.account.displayName,
      accountId: owner.account.id,
    };
  }
}
