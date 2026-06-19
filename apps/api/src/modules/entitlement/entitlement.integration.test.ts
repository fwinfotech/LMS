import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaCourseAccessRequirement } from './infrastructure/prisma-course-access-requirement';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const baseCourse = (tenantId: string, over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  tenantId,
  ownerId: randomUUID(),
  slug: `c-${randomUUID()}`,
  title: 'C',
  lifecycleState: 'published',
  ...over,
});

describe.skipIf(!hasTestDb)('course access-requirement (integration, 035)', () => {
  const db = createTestClient();
  const access = new PrismaCourseAccessRequirement();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('T011: a freshly created course defaults to access_requirement = free and the column is non-null', async () => {
    const tenantId = randomUUID();
    const row = baseCourse(tenantId);
    await db.course.create({ data: row });
    const stored = await db.course.findUniqueOrThrow({ where: { id: row.id } });
    expect(stored.accessRequirement).toBe('free');
  });

  it('returns paid / free for the tenant’s course', async () => {
    const tenantId = randomUUID();
    const free = baseCourse(tenantId);
    const paid = baseCourse(tenantId, { accessRequirement: 'paid' });
    await db.course.createMany({ data: [free, paid] });

    expect(await access.accessRequirement(tenantId, free.id)).toBe('free');
    expect(await access.accessRequirement(tenantId, paid.id)).toBe('paid');
  });

  it('TENANT-ISOLATED + fail-closed: a paid course in another org reads as paid (not-this-tenant), never the raw row', async () => {
    const orgA = randomUUID();
    const orgB = randomUUID();
    const paidInB = baseCourse(orgB, { accessRequirement: 'paid' });
    await db.course.create({ data: paidInB });

    // From org A's perspective the course is not found → fail-closed 'paid', so it is never granted.
    expect(await access.accessRequirement(orgA, paidInB.id)).toBe('paid');
    // A missing / unknown course id is likewise fail-closed.
    expect(await access.accessRequirement(orgA, randomUUID())).toBe('paid');
  });

  it('fail-closed: a soft-deleted course reads as paid (not visible)', async () => {
    const tenantId = randomUUID();
    const row = baseCourse(tenantId, { accessRequirement: 'free', deletedAt: new Date() });
    await db.course.create({ data: row });
    expect(await access.accessRequirement(tenantId, row.id)).toBe('paid');
  });
});
