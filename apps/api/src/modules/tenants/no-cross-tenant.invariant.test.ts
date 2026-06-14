import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { TenantService } from './application/tenant.service';
import {
  PrismaDepartmentRepository,
  PrismaPolicyRepository,
  PrismaTenantRepository,
} from './infrastructure/prisma-tenancy.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const departments = new PrismaDepartmentRepository();
const service = new TenantService(
  new PrismaTenantRepository(),
  departments,
  new PrismaPolicyRepository(),
  { uuid: () => randomUUID() },
  { now: () => new Date() },
);

// Article-II / Article-IV safety invariant: no cross-organization read or write.
describe.skipIf(!hasTestDb)('no cross-tenant access (Art. IV)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('isolates departments to their owning organization', async () => {
    const a = await service.createOrganization({ handle: 'org-a', name: 'A' });
    const b = await service.createOrganization({ handle: 'org-b', name: 'B' });
    const deptA = await service.createDepartment(a.id, 'A-Dept', null);
    await service.createDepartment(b.id, 'B-Dept', null);

    const aList = await service.listDepartments(a.id);
    expect(aList).toHaveLength(1);
    expect(aList[0]?.name).toBe('A-Dept');

    // Reading A's department under B's tenant context must yield nothing.
    expect(await departments.findById(b.id, deptA.id)).toBeNull();
    expect(await departments.childCount(b.id, deptA.id)).toBe(0);
  });
});
