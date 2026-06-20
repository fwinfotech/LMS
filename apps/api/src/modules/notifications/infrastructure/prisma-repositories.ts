import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { IdGenerator } from '@repo/shared-kernel';

import { ID_GENERATOR } from '../../../common/tokens';
import type { Channel, ContactChannel } from '../domain/channel';
import type { DeliveryReason, DeliveryStatus } from '../domain/delivery-status';
import type { LeadTime } from '../domain/lead-time';
import type {
  DeliveryAttemptRecord,
  DeliveryAttemptRepositoryPort,
  NotificationPreferenceRepositoryPort,
  NotificationTemplateRepositoryPort,
  PreferenceRecord,
  RecipientProfile,
  RecipientProfileRepositoryPort,
  ReminderScheduleRecord,
  ReminderScheduleRepositoryPort,
  SuppressionRepositoryPort,
  TemplateRecord,
} from '../domain/ports';

const db = () => getClient('primary');

const isP2002 = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

@Injectable()
export class PrismaNotificationPreferenceRepository implements NotificationPreferenceRepositoryPort {
  constructor(@Inject(ID_GENERATOR) private readonly ids: IdGenerator) {}

  async list(tenantId: string, recipientId: string): Promise<PreferenceRecord[]> {
    const rows = await db().notificationPreference.findMany({ where: { tenantId, recipientId } });
    return rows.map((r) => ({
      tenantId: r.tenantId,
      recipientId: r.recipientId,
      category: r.category,
      channel: r.channel,
      enabled: r.enabled,
    }));
  }

  async upsert(
    tenantId: string,
    recipientId: string,
    items: ReadonlyArray<{ category: string; channel: string; enabled: boolean }>,
  ): Promise<void> {
    for (const item of items) {
      await db().notificationPreference.upsert({
        where: {
          tenantId_recipientId_category_channel: {
            tenantId,
            recipientId,
            category: item.category,
            channel: item.channel,
          },
        },
        create: {
          id: this.ids.uuid(),
          tenantId,
          recipientId,
          category: item.category,
          channel: item.channel,
          enabled: item.enabled,
        },
        update: { enabled: item.enabled },
      });
    }
  }
}

@Injectable()
export class PrismaNotificationTemplateRepository implements NotificationTemplateRepositoryPort {
  async resolve(
    tenantId: string,
    category: string,
    locale: string,
    channel: Channel,
  ): Promise<TemplateRecord | null> {
    // Prefer a tenant override; fall back to the platform default (tenant_id = NULL).
    const row =
      (await db().notificationTemplate.findFirst({
        where: { tenantId, category, locale, channel },
      })) ??
      (await db().notificationTemplate.findFirst({
        where: { tenantId: null, category, locale, channel },
      }));
    if (row === null) return null;
    return {
      category: row.category,
      locale: row.locale,
      channel: row.channel,
      titlePattern: row.titlePattern,
      bodyPattern: row.bodyPattern,
    };
  }
}

const toAttemptRecord = (r: {
  id: string;
  tenantId: string;
  recipientId: string;
  notificationId: string | null;
  sourceEventId: string;
  category: string;
  channel: string;
  status: string;
  reason: string | null;
  address: string | null;
  providerMessageId: string | null;
  attempts: number;
  lastError: string | null;
}): DeliveryAttemptRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  recipientId: r.recipientId,
  notificationId: r.notificationId,
  sourceEventId: r.sourceEventId,
  category: r.category,
  channel: r.channel,
  status: r.status as DeliveryStatus,
  reason: r.reason,
  address: r.address,
  providerMessageId: r.providerMessageId,
  attempts: r.attempts,
  lastError: r.lastError,
});

@Injectable()
export class PrismaDeliveryAttemptRepository implements DeliveryAttemptRepositoryPort {
  async ensure(input: {
    id: string;
    tenantId: string;
    recipientId: string;
    notificationId: string | null;
    sourceEventId: string;
    category: string;
    channel: string;
    status: DeliveryStatus;
    reason?: DeliveryReason | null;
    address?: string | null;
  }): Promise<{ record: DeliveryAttemptRecord; created: boolean }> {
    try {
      const row = await db().deliveryAttempt.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          recipientId: input.recipientId,
          notificationId: input.notificationId,
          sourceEventId: input.sourceEventId,
          category: input.category,
          channel: input.channel,
          status: input.status,
          reason: input.reason ?? null,
          address: input.address ?? null,
        },
      });
      return { record: toAttemptRecord(row), created: true };
    } catch (e) {
      if (!isP2002(e)) throw e;
      const existing = await db().deliveryAttempt.findUnique({
        where: {
          tenantId_recipientId_sourceEventId_channel: {
            tenantId: input.tenantId,
            recipientId: input.recipientId,
            sourceEventId: input.sourceEventId,
            channel: input.channel,
          },
        },
      });
      return { record: toAttemptRecord(existing!), created: false };
    }
  }

  async update(
    id: string,
    patch: Partial<{
      status: DeliveryStatus;
      reason: DeliveryReason | null;
      address: string | null;
      providerMessageId: string | null;
      attempts: number;
      lastError: string | null;
      notificationId: string | null;
    }>,
  ): Promise<void> {
    await db().deliveryAttempt.update({ where: { id }, data: patch });
  }

  async claimQueued(max: number): Promise<DeliveryAttemptRecord[]> {
    const limit = Math.min(Math.max(max, 1), 500);
    const claimed = await db().$queryRawUnsafe<Array<{ id: string }>>(
      `UPDATE "delivery_attempt" SET status = 'sent', updated_at = now()
         WHERE id IN (
           SELECT id FROM "delivery_attempt"
            WHERE status = 'queued' AND channel <> 'in_app'
            ORDER BY updated_at
            LIMIT ${limit}
            FOR UPDATE SKIP LOCKED
         )
       RETURNING id`,
    );
    // We flipped to 'sent' to mark the claim; reload full rows, then SendOnChannel sets the real outcome.
    if (claimed.length === 0) return [];
    const ids = claimed.map((r) => r.id);
    const rows = await db().deliveryAttempt.findMany({ where: { id: { in: ids } } });
    return rows.map(toAttemptRecord);
  }

  async findByProviderMessageId(
    tenantId: string,
    providerMessageId: string,
  ): Promise<DeliveryAttemptRecord | null> {
    const row = await db().deliveryAttempt.findFirst({
      where: { tenantId, providerMessageId },
    });
    return row === null ? null : toAttemptRecord(row);
  }

  async findInAppNotificationId(tenantId: string, sourceEventId: string): Promise<string | null> {
    const row = await db().deliveryAttempt.findFirst({
      where: { tenantId, sourceEventId, channel: 'in_app' },
      select: { notificationId: true },
    });
    return row?.notificationId ?? null;
  }
}

@Injectable()
export class PrismaSuppressionRepository implements SuppressionRepositoryPort {
  constructor(@Inject(ID_GENERATOR) private readonly ids: IdGenerator) {}

  async isSuppressed(tenantId: string, channel: ContactChannel, address: string): Promise<boolean> {
    const row = await db().suppressionEntry.findUnique({
      where: { tenantId_channel_address: { tenantId, channel, address } },
    });
    return row !== null;
  }

  async upsert(
    tenantId: string,
    channel: ContactChannel,
    address: string,
    reason: string,
  ): Promise<void> {
    await db().suppressionEntry.upsert({
      where: { tenantId_channel_address: { tenantId, channel, address } },
      create: { id: this.ids.uuid(), tenantId, channel, address, reason },
      update: { reason },
    });
  }
}

@Injectable()
export class PrismaReminderScheduleRepository implements ReminderScheduleRepositoryPort {
  async plan(
    rows: ReadonlyArray<{
      id: string;
      tenantId: string;
      recipientId: string;
      assessmentId: string;
      dueAt: Date;
      leadTime: LeadTime;
      fireAt: Date;
    }>,
  ): Promise<void> {
    await db().reminderSchedule.createMany({
      data: rows.map((r) => ({
        id: r.id,
        tenantId: r.tenantId,
        recipientId: r.recipientId,
        assessmentId: r.assessmentId,
        dueAt: r.dueAt,
        leadTime: r.leadTime,
        fireAt: r.fireAt,
      })),
      skipDuplicates: true, // idempotent re-plan via the unique (tenant,recipient,assessment,leadTime)
    });
  }

  async claimDue(now: Date, max: number): Promise<ReminderScheduleRecord[]> {
    const limit = Math.min(Math.max(max, 1), 500);
    const claimed = await db().$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM "reminder_schedule"
         WHERE fired_at IS NULL AND fire_at <= $1
         ORDER BY fire_at
         LIMIT ${limit}
         FOR UPDATE SKIP LOCKED`,
      now,
    );
    if (claimed.length === 0) return [];
    const ids = claimed.map((r) => r.id);
    const rows = await db().reminderSchedule.findMany({ where: { id: { in: ids } } });
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      recipientId: r.recipientId,
      assessmentId: r.assessmentId,
      dueAt: r.dueAt,
      leadTime: r.leadTime as LeadTime,
      fireAt: r.fireAt,
      firedAt: r.firedAt,
    }));
  }

  async markFired(id: string, firedAt: Date): Promise<void> {
    await db().reminderSchedule.update({ where: { id }, data: { firedAt } });
  }
}

@Injectable()
export class PrismaRecipientProfileRepository implements RecipientProfileRepositoryPort {
  async find(tenantId: string, recipientId: string): Promise<RecipientProfile | null> {
    const account = await db().account.findFirst({
      where: { id: recipientId, tenantId },
      select: { email: true, emailVerified: true, profile: true },
    });
    if (account === null) return null;
    const p = account.profile;
    return {
      locale: p?.locale ?? 'en',
      timezone: p?.timezone ?? 'Asia/Kolkata',
      notifyInApp: p?.notifyInApp ?? true,
      notifyEmail: p?.notifyEmail ?? true,
      notifyPush: p?.notifyPush ?? true,
      email: account.email ?? null,
      emailVerified: account.emailVerified,
    };
  }
}
