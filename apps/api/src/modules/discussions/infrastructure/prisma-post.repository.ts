import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  DiscussionPostRepository,
  DiscussionSettingsRepository,
  EffectiveSettings,
  PostRow,
} from '../domain/ports';
import { isDmScope } from '../domain/value-objects';

const db = () => getClient('primary');

const toRow = (p: {
  id: string;
  tenantId: string;
  threadId: string;
  authorId: string;
  body: string;
  createdAt: Date;
  parentPostId: string | null;
  depth: number;
  editedAt: Date | null;
  hiddenAt: Date | null;
  removedAt: Date | null;
  deletedAt: Date | null;
}): PostRow => p;

/**
 * 049 — the extended 022 post store. Reply inserts emit `discussion.reply.added` (to the parent author)
 * and one `discussion.user.mentioned` per eligible mention to the 003 outbox IN THE SAME tx (INV-10);
 * each event carries a `sourceId` so 033's subscriber dedups on redelivery. Tree reads exclude
 * soft-deleted rows; the body of hidden/removed posts is retained on the row (INV-7) and tombstoned at
 * the read boundary by the service for ordinary members.
 */
@Injectable()
export class PrismaPostRepository implements DiscussionPostRepository {
  async findById(tenantId: string, threadId: string, postId: string): Promise<PostRow | null> {
    const p = await db().discussionPost.findFirst({
      where: { id: postId, tenantId, threadId, deletedAt: null },
    });
    return p ? toRow(p) : null;
  }

  async findByIdAnyThread(tenantId: string, postId: string): Promise<PostRow | null> {
    const p = await db().discussionPost.findFirst({
      where: { id: postId, tenantId, deletedAt: null },
    });
    return p ? toRow(p) : null;
  }

  async insert(input: {
    id: string;
    tenantId: string;
    threadId: string;
    courseId: string;
    authorId: string;
    body: string;
    createdAt: Date;
    parentPostId: string | null;
    depth: number;
    parentAuthorId: string | null;
    mentionRecipientIds: readonly string[];
  }): Promise<void> {
    await db().$transaction(async (tx) => {
      await tx.discussionPost.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          threadId: input.threadId,
          authorId: input.authorId,
          body: input.body,
          createdAt: input.createdAt,
          parentPostId: input.parentPostId,
          depth: input.depth,
        },
      });
      // Reply event → notify the parent author (FR-013), deduped per (post, recipient).
      if (input.parentPostId !== null && input.parentAuthorId !== null) {
        await appendToOutbox(
          tx,
          {
            name: 'discussion.reply.added',
            occurredAt: input.createdAt,
            tenantId: input.tenantId,
            payload: {
              tenantId: input.tenantId,
              courseId: input.courseId,
              threadId: input.threadId,
              postId: input.id,
              parentPostId: input.parentPostId,
              replyAuthorId: input.authorId,
              recipientId: input.parentAuthorId,
              sourceId: `discussion.reply.added:${input.id}:${input.parentAuthorId}`,
            },
          },
          { aggregateType: 'DiscussionPost', aggregateId: input.id, tenantId: input.tenantId },
        );
      }
      // Mention events → one per distinct eligible recipient (FR-012/INV-11), deduped per (post, recipient).
      for (const recipientId of input.mentionRecipientIds) {
        await appendToOutbox(
          tx,
          {
            name: 'discussion.user.mentioned',
            occurredAt: input.createdAt,
            tenantId: input.tenantId,
            payload: {
              tenantId: input.tenantId,
              courseId: input.courseId,
              threadId: input.threadId,
              postId: input.id,
              mentionedById: input.authorId,
              recipientId,
              sourceId: `discussion.user.mentioned:${input.id}:${recipientId}`,
            },
          },
          { aggregateType: 'DiscussionPost', aggregateId: input.id, tenantId: input.tenantId },
        );
      }
    });
  }

  async markEdited(tenantId: string, postId: string, editedAt: Date, body: string): Promise<void> {
    await db().discussionPost.updateMany({
      where: { id: postId, tenantId },
      data: { body, editedAt },
    });
  }

  async markRemoved(tenantId: string, postId: string, removedAt: Date): Promise<void> {
    // tombstone (structure + children preserved); body retained, soft-deleted from ordinary reads.
    await db().discussionPost.updateMany({
      where: { id: postId, tenantId },
      data: { removedAt },
    });
  }

  async listThreadPosts(tenantId: string, threadId: string): Promise<PostRow[]> {
    const rows = await db().discussionPost.findMany({
      where: { tenantId, threadId, deletedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toRow);
  }
}

/** 049 — per-org discussion settings lookup (D2). */
@Injectable()
export class PrismaDiscussionSettingsRepository implements DiscussionSettingsRepository {
  async findByTenant(tenantId: string): Promise<EffectiveSettings | null> {
    const row = await db().discussionSettings.findUnique({ where: { tenantId } });
    if (!row) return null;
    return {
      maxReplyDepth: row.maxReplyDepth,
      dmScope: isDmScope(row.dmScope) ? row.dmScope : 'share_course',
      editWindowMinutes: row.editWindowMinutes,
    };
  }
}
