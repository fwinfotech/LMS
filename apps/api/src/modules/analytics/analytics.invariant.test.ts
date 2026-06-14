import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { ForbiddenError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { AnalyticsService } from './analytics.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const svc = new AnalyticsService(new PolicyService());

describe.skipIf(!hasTestDb)('analytics access invariants (Art. IV/V)', () => {
  const db = createTestClient();
  const tenantId = randomUUID();
  const instA = randomUUID();
  const instB = randomUUID();

  beforeEach(async () => {
    await resetDatabase(db);
    await db.course.create({
      data: { tenantId, ownerId: instA, slug: 'a', title: 'A', lifecycleState: 'published' },
    });
    await db.course.create({
      data: { tenantId, ownerId: instB, slug: 'b', title: 'B', lifecycleState: 'published' },
    });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('OWNER-SCOPED: an instructor sees only their own courses, never another owner’s', async () => {
    const me: Principal = { accountId: instA, tenantId, role: 'instructor' };
    const titles = (await svc.completionSummary(me)).map((r) => r.title);
    expect(titles).toEqual(['A']); // B (owned by instB) is excluded
  });

  it('TENANT-ISOLATED: analytics never cross the org boundary', async () => {
    const otherTenantAdmin: Principal = {
      accountId: randomUUID(),
      tenantId: randomUUID(),
      role: 'org_admin',
    };
    expect(await svc.completionSummary(otherTenantAdmin)).toEqual([]);
  });

  it('DENIES learners and gates platform-health to platform admins', async () => {
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(svc.completionSummary(learner)).rejects.toBeInstanceOf(ForbiddenError);
    const orgAdmin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
    await expect(svc.platformHealth(orgAdmin)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
