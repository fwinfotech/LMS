import { createHash } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

/**
 * Notifications PII adapter (037, store `notifications`). A `Notification` row holds per-recipient
 * free-text `title`/`body` and a JSON `data` payload, any of which can carry the recipient's personal
 * data (021). 033 adds two CONTACT-bearing tables under this same store: `delivery_attempt` (the rendered
 * destination `address` = email/push token + a per-channel `last_error`) and `suppression_entry` (a
 * suppressed contact `address`). Rows are keyed by `recipientId` (delivery attempts) or by the recipient's
 * verified `email`/address (suppression), so the subject's records are matched directly.
 *
 * On erasure the cleartext content is redacted — notification title/body/data blanked, the delivery
 * attempt's `address`/`last_error` blanked, and the subject's suppression addresses hashed to a
 * non-reversible token — so no contact PII survives; the rows themselves are kept so read/unread counts,
 * delivery history, and the suppression guarantee (a hashed marker still blocks re-sends) stay consistent.
 * The provider includes the subject's notifications + delivery attempts in their export.
 */
@Injectable()
export class NotificationsPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'notifications';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const rows = await db().notification.findMany({
      where: { tenantId, recipientId: subjectId },
      orderBy: { createdAt: 'asc' },
    });
    const attempts = await db().deliveryAttempt.findMany({
      where: { tenantId, recipientId: subjectId },
      orderBy: { updatedAt: 'asc' },
    });
    return {
      source: 'notifications',
      data: [
        ...rows.map((n) => ({
          id: n.id,
          kind: 'notification',
          type: n.type,
          title: n.title,
          body: n.body,
          data: n.data,
          read: n.readAt !== null,
          createdAt: n.createdAt.toISOString(),
        })),
        ...attempts.map((a) => ({
          id: a.id,
          kind: 'delivery_attempt',
          channel: a.channel,
          category: a.category,
          status: a.status,
          address: a.address,
          createdAt: a.updatedAt.toISOString(),
        })),
      ],
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Redact free-text + JSON content that can carry recipient PII (FR-008/015); keep the row so
    // read/unread state and the delivery record remain consistent.
    await db().notification.updateMany({
      where: { tenantId, recipientId: subjectId },
      data: { title: '', body: '', data: {} },
    });
    // 033: blank the rendered contact address + any error on the subject's delivery attempts; keep the
    // row so the per-channel delivery history (status counts) stays consistent.
    await db().deliveryAttempt.updateMany({
      where: { tenantId, recipientId: subjectId },
      data: { address: null, lastError: null, providerMessageId: null },
    });
    // 033: suppression entries are keyed by the contact address (no recipientId), so resolve the subject's
    // known addresses and replace them with a non-reversible hash — the suppression still blocks delivery,
    // but the cleartext address no longer survives.
    const account = await db().account.findFirst({
      where: { id: subjectId, tenantId },
      select: { email: true },
    });
    if (account?.email !== undefined && account.email !== null && account.email !== '') {
      const hashed = `erased-${createHash('sha256')
        .update(`${tenantId}:${account.email}`)
        .digest('hex')
        .slice(0, 24)}`;
      await db().suppressionEntry.updateMany({
        where: { tenantId, address: account.email },
        data: { address: hashed },
      });
    }
  }
}
