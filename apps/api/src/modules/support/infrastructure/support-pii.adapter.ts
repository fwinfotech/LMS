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
 * Support PII adapter (054 → 037, classified under the existing `user_profile` store). A subject can be
 * the REQUESTER of a support ticket (subject/description free-text), the AUTHOR of a ticket reply
 * (free-text body), and the AUTHOR of a feedback item (free-text message). The subject's account id is
 * the link.
 *
 * The provider includes all three in the subject's export. On erasure we REDACT the free-text the
 * subject authored — ticket subject/description, their reply bodies, and feedback messages — so nothing
 * they wrote survives in cleartext, while RETAINING the rows (anonymized) so ticket threads / queue
 * counts / feedback counts stay structurally consistent (the same approach reviews and notifications
 * took). Audit records of staff actions are append-only and never touched (crypto-shred, Art. VI/IX).
 */
@Injectable()
export class SupportPiiAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'user_profile';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [tickets, replies, feedback] = await Promise.all([
      db().supportTicket.findMany({ where: { tenantId, requesterId: subjectId } }),
      db().ticketReply.findMany({ where: { tenantId, authorId: subjectId } }),
      db().feedbackItem.findMany({ where: { tenantId, authorId: subjectId } }),
    ]);
    return {
      source: 'support',
      data: {
        tickets: tickets.map((t) => ({
          id: t.id,
          subject: t.subject,
          description: t.description,
          category: t.category,
          status: t.status,
          openedAt: t.openedAt.toISOString(),
        })),
        ticketReplies: replies.map((r) => ({
          id: r.id,
          ticketId: r.ticketId,
          body: r.body,
          createdAt: r.createdAt.toISOString(),
        })),
        feedback: feedback.map((f) => ({
          id: f.id,
          kind: f.kind,
          message: f.message,
          createdAt: f.createdAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Redact every free-text field the subject authored; rows survive (anonymized) for consistency.
    await Promise.all([
      db().supportTicket.updateMany({
        where: { tenantId, requesterId: subjectId },
        data: { subject: '[redacted]', description: '[redacted]' },
      }),
      db().ticketReply.updateMany({
        where: { tenantId, authorId: subjectId },
        data: { body: '[redacted]' },
      }),
      db().feedbackItem.updateMany({
        where: { tenantId, authorId: subjectId },
        data: { message: '[redacted]' },
      }),
      // The subject's onboarding state is theirs alone — delete it (derived-on-read, nothing to retain).
      db().onboardingState.deleteMany({ where: { tenantId, learnerId: subjectId } }),
    ]);
  }
}
