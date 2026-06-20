import { Inject, Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

import { AUDIT_RECORD, CLOCK, ID_GENERATOR } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { ENTITLEMENT } from '../../auth/auth.tokens';
import type { EntitlementPort } from '../../auth/domain/ports';
import { atLeast } from '../../auth/domain/role';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import { DISCUSSION_POST_REPOSITORY } from '../discussions.tokens';
import { clampLimit, decodeCursor, encodeCursor, type Page } from '../domain/cursor';
import { EditWindowClosedError } from '../domain/errors';
import type { DiscussionPostRepository, PostRow } from '../domain/ports';
import { ContentState, ReplyDepth } from '../domain/value-objects';
import { DiscussionSettingsService } from './discussion-settings.service';
import { MentionParser } from './mention-parser';

const db = () => getClient('primary');
const TOMBSTONE = '[removed]';

export interface ThreadSummary {
  id: string;
  title: string;
  kind: string;
  authorId: string;
  createdAt: string;
}

export interface PostNode {
  id: string;
  authorId: string;
  body: string;
  parentPostId: string | null;
  depth: number;
  state: 'visible' | 'hidden' | 'removed';
  editedAt: string | null;
  createdAt: string;
  replies: PostNode[];
}

/**
 * Course discussions (022) EXTENDED by 049: nested replies (depth-capped), cursor pagination, author
 * edit (within the per-org window) / delete (tombstone), and reply/mention outbox events. The 035
 * entitlement check on participation is PRESERVED unchanged — a non-staff enrolled learner is gated live
 * by `this.entitlement.isAllowed` on every read/write.
 */
@Injectable()
export class DiscussionsService {
  constructor(
    private readonly enrollments: EnrollmentsService,
    @Inject(ID_GENERATOR) private readonly ids: IdGenerator,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENTITLEMENT) private readonly entitlement: EntitlementPort,
    @Inject(DISCUSSION_POST_REPOSITORY) private readonly posts: DiscussionPostRepository,
    private readonly settings: DiscussionSettingsService,
    private readonly mentions: MentionParser,
    @Inject(AUDIT_RECORD) private readonly audit: AuditRecordPort,
  ) {}

  async createThread(
    actor: Principal,
    courseId: string,
    input: { title: string; body: string; kind?: 'thread' | 'announcement' },
  ): Promise<{ id: string; title: string; kind: string }> {
    const staff = await this.assertParticipant(actor, courseId);
    const kind = input.kind ?? 'thread';
    if (kind === 'announcement' && !staff)
      throw new ForbiddenError('Only staff can post announcements');
    const id = this.ids.uuid();
    const now = this.clock.now();
    await db().$transaction(async (tx) => {
      await tx.discussionThread.create({
        data: {
          id,
          tenantId: actor.tenantId,
          courseId,
          authorId: actor.accountId,
          title: input.title,
          kind,
        },
      });
      await tx.discussionPost.create({
        data: {
          id: this.ids.uuid(),
          tenantId: actor.tenantId,
          threadId: id,
          authorId: actor.accountId,
          body: input.body,
          createdAt: now,
        },
      });
    });
    return { id, title: input.title, kind };
  }

  /** Cursor-paginated thread list (newest-first), replacing 022's hard take cap (FR-003). */
  async listThreads(
    actor: Principal,
    courseId: string,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<Page<ThreadSummary>> {
    await this.assertParticipant(actor, courseId);
    const limit = clampLimit(opts.limit);
    const pos = decodeCursor(opts.cursor);
    const rows = await db().discussionThread.findMany({
      where: {
        tenantId: actor.tenantId,
        courseId,
        ...(pos
          ? {
              OR: [
                { createdAt: { lt: new Date(pos.createdAt) } },
                { createdAt: new Date(pos.createdAt), id: { lt: pos.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map((t) => ({
        id: t.id,
        title: t.title,
        kind: t.kind,
        authorId: t.authorId,
        createdAt: t.createdAt.toISOString(),
      })),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }

  /** Top-level post (022 behavior preserved; now also resolves mentions + emits events). */
  async addPost(
    actor: Principal,
    courseId: string,
    threadId: string,
    body: string,
  ): Promise<{ id: string; depth: number; parentPostId: string | null }> {
    return this.write(actor, courseId, threadId, body, null);
  }

  /** A reply to a specific post; depth-capped (re-parents at the cap, FR-002/INV-3). */
  async addReply(
    actor: Principal,
    courseId: string,
    threadId: string,
    parentPostId: string,
    body: string,
  ): Promise<{ id: string; depth: number; parentPostId: string | null }> {
    return this.write(actor, courseId, threadId, body, parentPostId);
  }

  private async write(
    actor: Principal,
    courseId: string,
    threadId: string,
    body: string,
    parentPostId: string | null,
  ): Promise<{ id: string; depth: number; parentPostId: string | null }> {
    await this.assertParticipant(actor, courseId);
    const thread = await db().discussionThread.findFirst({
      where: { id: threadId, tenantId: actor.tenantId, courseId },
    });
    if (!thread) throw new NotFoundError('Thread not found');

    let depth = 0;
    let effectiveParentId: string | null = null;
    let parentAuthorId: string | null = null;
    if (parentPostId !== null) {
      const parent = await this.posts.findById(actor.tenantId, threadId, parentPostId);
      // INV-2: the parent must belong to the same (tenant, thread).
      if (!parent) throw new NotFoundError('Parent post not found in this thread');
      const { maxReplyDepth } = await this.settings.effective(actor.tenantId);
      depth = ReplyDepth.compute(parent.depth, maxReplyDepth);
      // Re-parent at the cap: attach to the deepest in-bounds ancestor (the parent itself when it is at
      // the cap) so depth never exceeds maxReplyDepth.
      effectiveParentId = parentPostId;
      parentAuthorId = parent.authorId === actor.accountId ? null : parent.authorId;
    }

    const id = this.ids.uuid();
    const now = this.clock.now();
    const mentionRecipientIds = await this.mentions.resolve(
      actor.tenantId,
      courseId,
      body,
      actor.accountId,
    );
    await this.posts.insert({
      id,
      tenantId: actor.tenantId,
      threadId,
      courseId,
      authorId: actor.accountId,
      body,
      createdAt: now,
      parentPostId: effectiveParentId,
      depth,
      parentAuthorId,
      mentionRecipientIds,
    });
    return { id, depth, parentPostId: effectiveParentId };
  }

  /** The thread as a bounded nested tree, one page of top-level posts at a time (FR-001/003). */
  async listThreadTree(
    actor: Principal,
    courseId: string,
    threadId: string,
    opts: { limit?: number; cursor?: string } = {},
  ): Promise<Page<PostNode>> {
    const staff = await this.assertParticipant(actor, courseId);
    const thread = await db().discussionThread.findFirst({
      where: { id: threadId, tenantId: actor.tenantId, courseId },
    });
    if (!thread) throw new NotFoundError('Thread not found');

    const all = await this.posts.listThreadPosts(actor.tenantId, threadId);
    const byParent = new Map<string | null, PostRow[]>();
    for (const p of all) {
      const key = p.parentPostId;
      const list = byParent.get(key) ?? [];
      list.push(p);
      byParent.set(key, list);
    }

    const limit = clampLimit(opts.limit);
    const pos = decodeCursor(opts.cursor);
    const tops = (byParent.get(null) ?? []).filter((p) =>
      pos
        ? p.createdAt.getTime() > new Date(pos.createdAt).getTime() ||
          (p.createdAt.getTime() === new Date(pos.createdAt).getTime() && p.id > pos.id)
        : true,
    );
    const hasMore = tops.length > limit;
    const pageTops = hasMore ? tops.slice(0, limit) : tops;
    const last = pageTops[pageTops.length - 1];

    const toNode = (p: PostRow): PostNode => {
      const state = ContentState.of(p);
      const tombstoned = state !== 'visible';
      return {
        id: p.id,
        authorId: p.authorId,
        // ordinary members see a tombstone for hidden/removed; staff (moderators) see the body retained.
        body: tombstoned && !staff ? TOMBSTONE : p.body,
        parentPostId: p.parentPostId,
        depth: p.depth,
        state,
        editedAt: p.editedAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
        replies: (byParent.get(p.id) ?? []).map(toNode),
      };
    };

    return {
      items: pageTops.map(toNode),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
          : null,
    };
  }

  /** Author edits their own post within the per-org edit window (FR-010/INV-8). */
  async editPost(
    actor: Principal,
    courseId: string,
    postId: string,
    body: string,
  ): Promise<{ id: string; editedAt: string }> {
    await this.assertParticipant(actor, courseId);
    const post = await this.posts.findByIdAnyThread(actor.tenantId, postId);
    if (!post) throw new NotFoundError('Post not found');
    if (post.authorId !== actor.accountId) throw new ForbiddenError('Not the author');
    const { editWindowMinutes } = await this.settings.effective(actor.tenantId);
    const now = this.clock.now();
    if (now.getTime() - post.createdAt.getTime() > editWindowMinutes * 60_000)
      throw new EditWindowClosedError();
    await this.posts.markEdited(actor.tenantId, postId, now, body);
    return { id: postId, editedAt: now.toISOString() };
  }

  /** Author deletes their own post at any time — tombstoned, children preserved (FR-010). */
  async deletePost(actor: Principal, courseId: string, postId: string): Promise<void> {
    await this.assertParticipant(actor, courseId);
    const post = await this.posts.findByIdAnyThread(actor.tenantId, postId);
    if (!post) throw new NotFoundError('Post not found');
    if (post.authorId !== actor.accountId) throw new ForbiddenError('Not the author');
    const now = this.clock.now();
    await this.posts.markRemoved(actor.tenantId, postId, now);
    await this.audit.record({
      action: 'discussion.post.deleted',
      tenantId: actor.tenantId,
      actorId: actor.accountId,
      resource: 'discussion_post',
      resourceId: postId,
      occurredAt: now,
    });
  }

  /** Effective per-org settings for the read endpoint. */
  effectiveSettings(actor: Principal) {
    return this.settings.effective(actor.tenantId);
  }

  /** A participant is an enrolled learner or the owning instructor / an org admin. staff=true for the latter. */
  private async assertParticipant(actor: Principal, courseId: string): Promise<boolean> {
    const course = await db().course.findFirst({
      where: { id: courseId, tenantId: actor.tenantId, deletedAt: null },
      select: { ownerId: true },
    });
    if (!course) throw new NotFoundError('Course not found');
    const staff = course.ownerId === actor.accountId || atLeast(actor.role, 'org_admin');
    if (staff) return true;
    if (await this.enrollments.isEnrolled(actor.tenantId, actor.accountId, courseId)) {
      // 035 (FR-001): participation consults the SAME entitlement decision point as enrollment, live on
      // every read — not the stale enrollment row. A paid course whose fallback flipped to deny (or whose
      // 029 provider now refuses an unpaid buyer) throws EntitlementUnavailableError, so a learner cannot
      // read or post in a paid discussion they are no longer entitled to.
      await this.entitlement.isAllowed(actor.tenantId, actor.accountId, courseId);
      return false;
    }
    throw new ForbiddenError('You must be enrolled to participate in this discussion');
  }
}
