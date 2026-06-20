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
 * data (021). Rows are keyed by `recipientId`, so the subject's notifications are matched directly.
 *
 * On erasure the cleartext content is redacted (title/body blanked, data emptied) so nothing identifying
 * survives; the row itself is kept so unread/read counts and delivery history stay consistent. The
 * provider includes the subject's notifications in their export.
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
    return {
      source: 'notifications',
      data: rows.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        data: n.data,
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
      })),
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Redact free-text + JSON content that can carry recipient PII (FR-008/015); keep the row so
    // read/unread state and the delivery record remain consistent.
    await db().notification.updateMany({
      where: { tenantId, recipientId: subjectId },
      data: { title: '', body: '', data: {} },
    });
  }
}
