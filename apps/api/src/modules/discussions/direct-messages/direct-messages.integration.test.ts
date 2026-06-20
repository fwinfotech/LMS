import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../../auth/infrastructure/default-entitlement.adapter';
import { CourseContentRegistry } from '../../courses/application/course-content.registry';
import { CoursesService } from '../../courses/application/courses.service';
import { PrismaCourseRepository } from '../../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../../enrollments/infrastructure/prisma-enrollment.repository';
import { DiscussionSettingsService } from '../application/discussion-settings.service';
import { DmContactabilityPolicy } from '../application/dm-contactability.policy';
import { DmNotPermittedError } from '../domain/errors';
import { EnrollmentDmContactabilityAdapter } from '../infrastructure/discussions-adapters';
import { PrismaDiscussionSettingsRepository } from '../infrastructure/prisma-post.repository';
import { DirectMessagesService } from './application/direct-messages.service';
import { PrismaConversationRepository } from './infrastructure/prisma-conversation.repository';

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

const dm = new DirectMessagesService(
  new PrismaConversationRepository(),
  new DmContactabilityPolicy(new EnrollmentDmContactabilityAdapter()),
  new DiscussionSettingsService(new PrismaDiscussionSettingsRepository()),
  ids,
  clock,
  audit,
);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)(
  '049 direct-messages integration (DM-CONTACTABILITY + one-per-pair)',
  () => {
    const db = createTestClient();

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

    it('DM-CONTACTABILITY-FAIL-CLOSED: a stranger cannot be messaged and NOTHING is created (INV-6)', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      await publishedCourse(me); // me owns a course but the stranger shares no course
      const stranger = randomUUID();
      await expect(dm.send(me, stranger, 'hi')).rejects.toBeInstanceOf(DmNotPermittedError);
      expect(await db.directConversation.count({ where: { tenantId } })).toBe(0);
      expect(await db.directMessage.count({ where: { tenantId } })).toBe(0);
    });

    it('a learner may DM the owning instructor of a course they share; re-send continues the SAME conversation (INV-4)', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const courseId = await publishedCourse(me);
      const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
      await enrollments.enroll(learner, courseId);

      const first = await dm.send(learner, me.accountId, 'hello prof');
      const second = await dm.send(me, learner.accountId, 'hi back');
      expect(second.conversationId).toBe(first.conversationId); // one conversation per pair
      expect(await db.directConversation.count({ where: { tenantId } })).toBe(1);
      expect(
        await db.conversationParticipant.count({
          where: { tenantId, conversationId: first.conversationId },
        }),
      ).toBe(2); // exactly two participants

      // DirectMessageSent emitted once per message
      const events = await db.outboxEvent.findMany({
        where: { tenantId, eventType: 'discussion.dm.sent' },
      });
      expect(events).toHaveLength(2);
    });

    it('per-participant unread reflects lastReadAt; markRead is idempotent (FR-006)', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const courseId = await publishedCourse(me);
      const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
      await enrollments.enroll(learner, courseId);

      const { conversationId } = await dm.send(learner, me.accountId, 'hi');
      // the instructor has 1 unread; the sender (learner) has 0
      expect((await dm.unreadCount(me)).count).toBe(1);
      expect((await dm.unreadCount(learner)).count).toBe(0);

      await dm.markRead(me, conversationId);
      await dm.markRead(me, conversationId); // idempotent
      expect((await dm.unreadCount(me)).count).toBe(0);

      // inbox shows the other participant + last message + unread flag
      const inbox = await dm.listInbox(me);
      expect(inbox.items).toHaveLength(1);
      expect(inbox.items[0]!.otherParticipantId).toBe(learner.accountId);
      expect(inbox.items[0]!.unread).toBe(false);
    });

    it('DM-PRIVACY: a third party cannot read the conversation; an org-admin may (INV-5)', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const courseId = await publishedCourse(me);
      const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
      await enrollments.enroll(learner, courseId);
      const { conversationId } = await dm.send(learner, me.accountId, 'secret');

      const thirdParty: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
      await expect(dm.listMessages(thirdParty, conversationId)).rejects.toThrow();

      const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
      const asAdmin = await dm.listMessages(admin, conversationId);
      expect(asAdmin.items).toHaveLength(1);
      expect(asAdmin.items[0]!.body).toBe('secret');
    });

    it('TENANT-ISOLATION: a same-id actor in another org sees no conversations / cannot read (SC-007)', async () => {
      const tenantId = randomUUID();
      const me = instructor(tenantId);
      const courseId = await publishedCourse(me);
      const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
      await enrollments.enroll(learner, courseId);
      const { conversationId } = await dm.send(learner, me.accountId, 'hi');

      const otherOrgAdmin: Principal = {
        accountId: me.accountId,
        tenantId: randomUUID(),
        role: 'org_admin',
      };
      await expect(dm.listMessages(otherOrgAdmin, conversationId)).rejects.toThrow();
      expect((await dm.listInbox(otherOrgAdmin)).items).toHaveLength(0);
    });
  },
);
