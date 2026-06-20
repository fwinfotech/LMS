import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../auth/infrastructure/default-entitlement.adapter';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { DiscussionSettingsService } from './application/discussion-settings.service';
import { DiscussionsService } from './application/discussions.service';
import { MentionParser } from './application/mention-parser';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from './infrastructure/prisma-post.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);
const enrollments = new EnrollmentsService(
  new PrismaEnrollmentRepository(),
  new PrismaCourseLookup(),
  new DefaultEntitlementAdapter(new EntitlementRegistry()),
  policy,
  ids,
  clock,
  audit,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('049 discussions-depth integration (nesting, paging, events)', () => {
  const db = createTestClient();

  const discussions = new DiscussionsService(
    enrollments,
    ids,
    clock,
    { isAllowed: async () => true },
    new PrismaPostRepository(),
    new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
    new MentionParser({ resolve: async () => [] }),
    audit,
  );

  const publishedCourse = async (me: Principal) => {
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    return c.id;
  };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('BOUNDED-DEPTH: a reply past the cap re-parents to the deepest in-bounds ancestor (depth never exceeds 3)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'root' });

    // the opening post is the top-level (depth 0)
    const tree = await discussions.listThreadTree(me, courseId, thread.id);
    const root = tree.items[0]!;
    expect(root.depth).toBe(0);

    // chain replies deeper than the cap
    let parent = root.id;
    const depths: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const r = await discussions.addReply(me, courseId, thread.id, parent, `reply ${i}`);
      depths.push(r.depth);
      parent = r.id;
    }
    // depths climb 1,2,3 then pin at 3 (re-parented at the cap)
    expect(depths).toEqual([1, 2, 3, 3, 3, 3]);
    const maxDepth = Math.max(...depths);
    expect(maxDepth).toBeLessThanOrEqual(3);
    // no row in the DB exceeds the cap
    const rows = await db.discussionPost.findMany({ where: { tenantId, threadId: thread.id } });
    expect(rows.every((p) => p.depth <= 3)).toBe(true);
  });

  it('a reply parent must belong to the same thread (INV-2)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const t1 = await discussions.createThread(me, courseId, { title: 'T1', body: 'a' });
    const t2 = await discussions.createThread(me, courseId, { title: 'T2', body: 'b' });
    const t2Posts = await discussions.listThreadTree(me, courseId, t2.id);
    const foreignParent = t2Posts.items[0]!.id;
    await expect(
      discussions.addReply(me, courseId, t1.id, foreignParent, 'cross-thread reply'),
    ).rejects.toThrow();
  });

  it('cursor pagination returns every top-level post across pages with 0 omitted (FR-003/SC-001)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'opening' });
    // opening post + 24 more top-level posts = 25 top-level
    for (let i = 0; i < 24; i += 1) {
      await discussions.addPost(me, courseId, thread.id, `post ${i}`);
    }
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await discussions.listThreadTree(me, courseId, thread.id, { limit: 10, cursor });
      for (const n of page.items) seen.add(n.id);
      cursor = page.nextCursor ?? undefined;
      pages += 1;
      expect(pages).toBeLessThan(10); // guard against an infinite loop
    } while (cursor);
    expect(seen.size).toBe(25);
  });

  it('a reply emits exactly one discussion.reply.added to the parent author + one event per eligible mention (INV-10)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'opening' });
    const opening = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;

    // a learner replies to the instructor's opening post, mentioning two eligible accounts
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const mentionA = randomUUID();
    const mentionB = randomUUID();
    const mentioning = new DiscussionsService(
      enrollments,
      ids,
      clock,
      { isAllowed: async () => true },
      new PrismaPostRepository(),
      new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
      new MentionParser({ resolve: async () => [mentionA, mentionB] }),
      audit,
    );
    await mentioning.addReply(learner, courseId, thread.id, opening.id, 'thanks @a @b');

    const replyEvents = await db.outboxEvent.findMany({
      where: { tenantId, eventType: 'discussion.reply.added' },
    });
    expect(replyEvents).toHaveLength(1);
    expect((replyEvents[0]!.payload as { recipientId: string }).recipientId).toBe(me.accountId);

    const mentionEvents = await db.outboxEvent.findMany({
      where: { tenantId, eventType: 'discussion.user.mentioned' },
    });
    expect(mentionEvents).toHaveLength(2);
    const recipients = mentionEvents.map((e) => (e.payload as { recipientId: string }).recipientId);
    expect(new Set(recipients)).toEqual(new Set([mentionA, mentionB]));
  });

  it('CONTENT-RETAINED-ON-MODERATION via delete: a tombstoned (removed) post keeps its body + children survive', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'opening' });
    const opening = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    const reply = await discussions.addReply(me, courseId, thread.id, opening.id, 'child');

    await discussions.deletePost(me, courseId, opening.id);

    // body retained on the row (INV-7)
    const row = await db.discussionPost.findUniqueOrThrow({ where: { id: opening.id } });
    expect(row.body).toBe('opening');
    expect(row.removedAt).not.toBeNull();

    // ordinary member sees a tombstone but the child survives nested under it
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const tree = await discussions.listThreadTree(learner, courseId, thread.id);
    const node = tree.items.find((n) => n.id === opening.id)!;
    expect(node.state).toBe('removed');
    expect(node.body).toBe('[removed]'); // tombstone for the ordinary member
    expect(node.replies.map((r) => r.id)).toContain(reply.id); // structure preserved
  });
});
