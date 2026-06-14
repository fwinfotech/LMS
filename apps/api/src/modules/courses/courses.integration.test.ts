import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { CourseContentRegistry } from './application/course-content.registry';
import { CoursesService } from './application/courses.service';
import {
  CourseConcurrencyError,
  CourseNotFoundError,
  CourseNotPublishableError,
  NotCourseOwnerError,
} from './domain/errors';
import { PrismaCourseRepository } from './infrastructure/prisma-courses.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const courses = new CoursesService(
  new PrismaCourseRepository(),
  new PolicyService(),
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);

const instructor = (tenantId: string, accountId = randomUUID()): Principal => ({
  accountId,
  tenantId,
  role: 'instructor',
});

describe.skipIf(!hasTestDb)('courses (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('creates a draft with a tenant-unique slug derived from the title (FR-001/002)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const a = await courses.create(me, { title: 'Intro to Algebra', description: 'Basics' });
    expect(a.slug).toBe('intro-to-algebra');
    expect(a.lifecycleState).toBe('draft');

    const b = await courses.create(me, { title: 'Intro to Algebra', description: 'Dup' });
    expect(b.slug).toBe('intro-to-algebra-2'); // collision-suffixed, never reused

    const events = await db.outboxEvent.findMany({ where: { eventType: 'CourseCreated' } });
    expect(events.length).toBe(2);
  });

  it('publishing is refused until the required-content rule is met, then succeeds with one announcement', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'WIP Course', description: '' });

    await expect(courses.publish(me, c.id)).rejects.toBeInstanceOf(CourseNotPublishableError);
    expect((await courses.get(me, c.id)).lifecycleState).toBe('draft');

    await courses.update(me, c.id, { description: 'Now described' });
    await courses.setSections(me, c.id, [{ title: 'Module 1' }]);
    const published = await courses.publish(me, c.id);
    expect(published.lifecycleState).toBe('published');
    expect(published.publishedAt).not.toBeNull();

    // idempotent: publishing again does not announce twice
    await courses.publish(me, c.id);
    const announces = await db.outboxEvent.findMany({ where: { eventType: 'CoursePublished' } });
    expect(announces.length).toBe(1);
  });

  it('edits metadata + slug and reorders sections while a draft', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'Editable', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'One' }, { title: 'Two' }]);
    const withSections = await courses.get(me, c.id);
    const [s1, s2] = withSections.sections;
    const reordered = await courses.setSections(me, c.id, [
      { id: s2!.id, title: 'Two' },
      { id: s1!.id, title: 'One' },
    ]);
    expect(reordered.sections.map((s) => s.title)).toEqual(['Two', 'One']);

    const renamed = await courses.update(me, c.id, { title: 'Renamed', slug: 'custom-address' });
    expect(renamed.title).toBe('Renamed');
    expect(renamed.slug).toBe('custom-address');
  });

  it('lists the owner’s courses, filterable by lifecycle state', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c1 = await courses.create(me, { title: 'Alpha', description: 'd' });
    await courses.create(me, { title: 'Beta', description: 'd' });
    await courses.setSections(me, c1.id, [{ title: 'S' }]);
    await courses.publish(me, c1.id);

    expect((await courses.listMine(me, { page: 1, limit: 50 })).total).toBe(2);
    const drafts = await courses.listMine(me, { page: 1, limit: 50, state: 'draft' });
    expect(drafts.items).toHaveLength(1);
    expect(drafts.items[0]?.title).toBe('Beta');
  });

  it('optimistic concurrency: two racing publishes yield exactly one announcement (FR-013)', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'Race', description: 'd' });
    await courses.setSections(me, c.id, [{ title: 'S' }]);

    const repo = new PrismaCourseRepository();
    const [a, b] = await Promise.all([
      repo.findById(tenantId, c.id),
      repo.findById(tenantId, c.id),
    ]);
    a!.publish(new Date());
    b!.publish(new Date());
    await repo.save(a!); // first writer wins
    await expect(repo.save(b!)).rejects.toBeInstanceOf(CourseConcurrencyError); // stale version

    expect(
      await db.outboxEvent.count({ where: { eventType: 'CoursePublished', aggregateId: c.id } }),
    ).toBe(1);
  });

  it('duplicate section ids in one request never collapse onto one row', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const c = await courses.create(me, { title: 'Dup', description: 'd' });
    const first = await courses.setSections(me, c.id, [{ title: 'A' }, { title: 'B' }]);
    const idA = first.sections[0]!.id;

    const second = await courses.setSections(me, c.id, [
      { id: idA, title: 'A' },
      { id: idA, title: 'A again' },
    ]);
    expect(second.sections).toHaveLength(2);
    expect(new Set(second.sections.map((s) => s.id)).size).toBe(2); // distinct ids, no collapse
  });

  it('refuses cross-tenant access and non-owner management (FR-009/010)', async () => {
    const tenantA = randomUUID();
    const me = instructor(tenantA);
    const c = await courses.create(me, { title: 'Owned', description: 'd' });

    const otherTenant = instructor(randomUUID());
    await expect(courses.get(otherTenant, c.id)).rejects.toBeInstanceOf(CourseNotFoundError);

    const otherInstructor = instructor(tenantA); // same org, different person
    await expect(courses.get(otherInstructor, c.id)).rejects.toBeInstanceOf(NotCourseOwnerError);
    await expect(courses.publish(otherInstructor, c.id)).rejects.toBeInstanceOf(
      NotCourseOwnerError,
    );

    // an org admin in the same tenant may manage it
    const admin: Principal = { accountId: randomUUID(), tenantId: tenantA, role: 'org_admin' };
    expect((await courses.get(admin, c.id)).id).toBe(c.id);
  });
});
