import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  SubjectData,
  SubjectDataEraser,
  SubjectDataProvider,
} from '../../consent/domain/ports';
import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';

const db = () => getClient('primary');

const ERASED_BODY = '[erased]';

/**
 * Discussions PII adapter (037, store `discussions`). Exports — and on erasure scrubs — the free-text a
 * person authored across the forum and the 049 collaboration surfaces (threads/posts they wrote, the
 * direct messages they sent, and the abuse reports they filed), while keeping the surrounding structure
 * intact for other participants.
 *
 * 049 coverage:
 * - `direct_message` (body) — the subject's sent messages: exported, body scrubbed on erasure.
 * - `abuse_report` (reason) — reports the subject filed: exported, reason scrubbed on erasure.
 * - `direct_conversation` / `conversation_participant` — the subject's conversation memberships:
 *   exported (links + read state); the participant row is removed-from-inbox on erasure but the
 *   conversation survives for the other participant.
 * - `moderation_action` (reason) — moderator actions the subject performed: exported for the subject,
 *   but the row itself is APPEND-ONLY (Art. II/IX), so it is NOT destructively scrubbed; the moderator
 *   id is resolved to a pseudonym on read (same treatment as `audit_log`).
 */
@Injectable()
export class DiscussionsSubjectDataAdapter implements SubjectDataProvider, SubjectDataEraser {
  storeKey(): StoreKey {
    return 'discussions';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const [threads, posts, participantRows, sentMessages, reports, moderations] = await Promise.all(
      [
        db().discussionThread.findMany({ where: { tenantId, authorId: subjectId } }),
        db().discussionPost.findMany({ where: { tenantId, authorId: subjectId } }),
        db().conversationParticipant.findMany({ where: { tenantId, memberId: subjectId } }),
        db().directMessage.findMany({ where: { tenantId, senderId: subjectId } }),
        db().abuseReport.findMany({ where: { tenantId, reporterId: subjectId } }),
        db().moderationAction.findMany({ where: { tenantId, moderatorId: subjectId } }),
      ],
    );
    return {
      source: 'discussions',
      data: {
        threads: threads.map((t) => ({
          courseId: t.courseId,
          title: t.title,
          kind: t.kind,
          createdAt: t.createdAt.toISOString(),
        })),
        posts: posts.map((p) => ({
          threadId: p.threadId,
          body: p.body,
          parentPostId: p.parentPostId,
          depth: p.depth,
          createdAt: p.createdAt.toISOString(),
        })),
        conversations: participantRows.map((c) => ({
          conversationId: c.conversationId,
          lastReadAt: c.lastReadAt?.toISOString() ?? null,
        })),
        directMessages: sentMessages.map((m) => ({
          conversationId: m.conversationId,
          body: m.body,
          createdAt: m.createdAt.toISOString(),
        })),
        abuseReports: reports.map((r) => ({
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        })),
        moderationActions: moderations.map((a) => ({
          targetType: a.targetType,
          targetId: a.targetId,
          action: a.action,
          reason: a.reason,
          createdAt: a.createdAt.toISOString(),
        })),
      },
    };
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    // Free-text the subject authored is scrubbed; rows are retained so structure/counts survive for
    // other participants. `moderation_action` is append-only and intentionally NOT mutated here (its
    // moderator id is pseudonymized on read, same as the audit trail).
    await db().discussionThread.updateMany({
      where: { tenantId, authorId: subjectId },
      data: { title: ERASED_BODY },
    });
    await db().discussionPost.updateMany({
      where: { tenantId, authorId: subjectId },
      data: { body: ERASED_BODY },
    });
    await db().directMessage.updateMany({
      where: { tenantId, senderId: subjectId },
      data: { body: ERASED_BODY },
    });
    await db().abuseReport.updateMany({
      where: { tenantId, reporterId: subjectId },
      data: { reason: ERASED_BODY },
    });
    // Detach the subject from their conversation inboxes (archive their participant rows); the
    // conversation + the other participant survive.
    await db().conversationParticipant.updateMany({
      where: { tenantId, memberId: subjectId, archivedAt: null },
      data: { archivedAt: new Date() },
    });
  }
}
