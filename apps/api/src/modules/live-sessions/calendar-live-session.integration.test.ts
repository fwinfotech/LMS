import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../auth/infrastructure/default-entitlement.adapter';
import { CalendarService } from '../calendar/calendar.module';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { PrismaLiveSessionRepository } from './infrastructure/prisma-live-session.repository';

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
const calendar = new CalendarService(enrollments);
const repo = new PrismaLiveSessionRepository();

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

const seedSession = async (
  tenantId: string,
  courseId: string,
  startAt: Date,
  state = 'scheduled',
): Promise<string> => {
  const id = randomUUID();
  await repo.createWithEvent(
    {
      id,
      tenantId,
      courseId,
      hostId: randomUUID(),
      title: 'Live Class',
      description: null,
      startAt,
      expectedDurationMinutes: 60,
      recordingEnabled: false,
      provider: 'hosted',
      provisioning: 'ready',
      providerMeetingId: `pm-${id}`,
      joinUrl: 'https://join',
      hostUrl: 'https://host',
    },
    { name: 'LiveSessionScheduled', tenantId, aggregateId: id, occurredAt: startAt, payload: {} },
  );
  if (state !== 'scheduled') await repo.patch(tenantId, id, { state: state as 'cancelled' });
  return id;
};

describe.skipIf(!hasTestDb)('043 live session surfaces on the 023 calendar', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('an upcoming live session appears on an enrolled learner calendar (and an unenrolled sees 0)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    await seedSession(tenantId, c.id, new Date('2026-12-01T10:00:00Z'));

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    expect(await calendar.upcoming(learner)).toHaveLength(0); // not enrolled → nothing

    await enrollments.enroll(learner, c.id);
    const events = await calendar.upcoming(learner);
    const live = events.filter((e) => e.type === 'live_session');
    expect(live).toHaveLength(1);
    expect(live[0]!.title).toBe('Live Class');
    expect(live[0]!.dueAt).toBe('2026-12-01T10:00:00.000Z'); // startAt carried, ISO UTC
    expect(await calendar.ics(learner)).toContain('Live Class');
  });

  it('a cancelled session drops off the calendar immediately (live read, INV-8)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'C', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);
    await courses.publish(me, c.id);
    await seedSession(tenantId, c.id, new Date('2026-12-01T10:00:00Z'), 'cancelled');

    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await enrollments.enroll(learner, c.id);
    const events = await calendar.upcoming(learner);
    expect(events.filter((e) => e.type === 'live_session')).toHaveLength(0);
  });
});
