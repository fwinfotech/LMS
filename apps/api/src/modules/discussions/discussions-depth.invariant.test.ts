import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import type { EntitlementPort } from '../auth/domain/ports';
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
import { DmContactabilityPolicy } from './application/dm-contactability.policy';
import { MentionParser } from './application/mention-parser';
import { DirectMessagesService } from './direct-messages/application/direct-messages.service';
import { PrismaConversationRepository } from './direct-messages/infrastructure/prisma-conversation.repository';
import { EditWindowClosedError } from './domain/errors';
import {
  CourseMentionResolverAdapter,
  EnrollmentDmContactabilityAdapter,
} from './infrastructure/discussions-adapters';
import {
  PrismaDiscussionSettingsRepository,
  PrismaPostRepository,
} from './infrastructure/prisma-post.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();
const allowAll: EntitlementPort = { isAllowed: async () => true };

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

/**
 * 049 safety invariants (Art. II — wired into test:invariants:gate). Each is named loudly. A movable
 * test clock is injected for the EDIT-WINDOW property; the rest use real time.
 */
describe.skipIf(!hasTestDb)('049 discussions-depth safety invariants', () => {
  const db = createTestClient();
  let now = new Date();
  const clock = { now: () => now };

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
  const settings = new DiscussionSettingsService(new PrismaDiscussionSettingsRepository());
  const mentions = new MentionParser(new CourseMentionResolverAdapter());

  const buildDiscussions = (entitlement: EntitlementPort) =>
    new DiscussionsService(
      enrollments,
      ids,
      clock,
      entitlement,
      new PrismaPostRepository(),
      settings,
      mentions,
      audit,
    );
  const discussions = buildDiscussions(allowAll);
  const dm = new DirectMessagesService(
    new PrismaConversationRepository(),
    new DmContactabilityPolicy(new EnrollmentDmContactabilityAdapter()),
    settings,
    ids,
    clock,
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
    now = new Date();
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('BOUNDED-DEPTH: no reply ever persists with depth > maxReplyDepth (re-parents at the cap)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'root' });
    const root = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    let parent = root.id;
    for (let i = 0; i < 8; i += 1) {
      const r = await discussions.addReply(me, courseId, thread.id, parent, `r${i}`);
      parent = r.id;
    }
    const rows = await db.discussionPost.findMany({ where: { tenantId, threadId: thread.id } });
    expect(rows.every((p) => p.depth <= 3)).toBe(true);
    expect(Math.max(...rows.map((p) => p.depth))).toBe(3);
  });

  it('EDIT-WINDOW: an edit within the window succeeds; after the window it is refused (delete still works)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'opening' });
    const post = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;

    // within 15 min → ok
    now = new Date(now.getTime() + 5 * 60_000);
    await discussions.editPost(me, courseId, post.id, 'edited in time');

    // past 15 min → refused
    now = new Date(now.getTime() + 20 * 60_000);
    await expect(discussions.editPost(me, courseId, post.id, 'too late')).rejects.toBeInstanceOf(
      EditWindowClosedError,
    );
    // delete remains available at any time
    await discussions.deletePost(me, courseId, post.id);
    const row = await db.discussionPost.findUniqueOrThrow({ where: { id: post.id } });
    expect(row.removedAt).not.toBeNull();
    expect(row.body).toBe('edited in time'); // body retained on tombstone
  });

  it('DM-CONTACTABILITY-FAIL-CLOSED: a stranger send is refused and creates no conversation/message', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    await publishedCourse(me);
    const stranger = randomUUID();
    await expect(dm.send(me, stranger, 'hi')).rejects.toThrow();
    expect(await db.directConversation.count({ where: { tenantId } })).toBe(0);
    expect(await db.directMessage.count({ where: { tenantId } })).toBe(0);
  });

  it('ONE-CONVERSATION-PER-PAIR: repeated sends between the same two members reuse one conversation with two participants', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);
    const a = await dm.send(learner, me.accountId, '1');
    const b = await dm.send(me, learner.accountId, '2');
    const c = await dm.send(learner, me.accountId, '3');
    expect(new Set([a.conversationId, b.conversationId, c.conversationId]).size).toBe(1);
    expect(await db.directConversation.count({ where: { tenantId } })).toBe(1);
    expect(
      await db.conversationParticipant.count({
        where: { tenantId, conversationId: a.conversationId },
      }),
    ).toBe(2);
  });

  it('CONTENT-RETAINED-ON-MODERATION: a deleted post keeps its body + children survive (no destructive delete)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, {
      title: 'T',
      body: 'parent body',
    });
    const parent = (await discussions.listThreadTree(me, courseId, thread.id)).items[0]!;
    const child = await discussions.addReply(me, courseId, thread.id, parent.id, 'child body');
    await discussions.deletePost(me, courseId, parent.id);

    const row = await db.discussionPost.findUniqueOrThrow({ where: { id: parent.id } });
    expect(row.body).toBe('parent body'); // retained
    // the child still exists and is still attached
    const childRow = await db.discussionPost.findUniqueOrThrow({ where: { id: child.id } });
    expect(childRow.parentPostId).toBe(parent.id);
  });

  it('TENANT-ISOLATION: a thread/conversation in org A is invisible to org B', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    await discussions.createThread(me, courseId, { title: 'T', body: 'b' });
    // another org cannot list this course's threads
    await expect(
      discussions.listThreads(
        { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' },
        courseId,
      ),
    ).rejects.toThrow();
  });

  it('035-PAYWALL-PRESERVED: a deny-mode entitlement still gates discussion participation (regression guard)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const courseId = await publishedCourse(me);
    const thread = await discussions.createThread(me, courseId, { title: 'T', body: 'b' });

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, courseId);

    // a deny-mode entitlement port throws — the discussion service must surface the refusal on read+write.
    const denyError = new Error('ENTITLEMENT_UNAVAILABLE');
    const denying = buildDiscussions({
      isAllowed: async () => {
        throw denyError;
      },
    });
    await expect(denying.listThreadTree(learner, courseId, thread.id)).rejects.toThrow(denyError);
    await expect(denying.addPost(learner, courseId, thread.id, 'blocked')).rejects.toThrow(
      denyError,
    );
    // staff (the owner) is unaffected by the entitlement gate
    await denying.addPost(me, courseId, thread.id, 'owner still posts');
  });
});
