import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 089 safety invariants for the VideoMeet Organization → LMS Tenant binding (tenant-scoped identity). The
 * binding is FK-enforced (an org can bind to at most one real tenant), nullable+additive (existing orgs are
 * unaffected), and tenant-isolated (a tenant-scoped query never leaks another tenant's orgs). 090 will
 * populate the binding during tenant-aware provisioning.
 */
describe.skipIf(!hasTestDb)('INVARIANT organization→LMS tenant binding (089)', () => {
  const db = createTestClient();
  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const tenant = () => db.tenant.create({ data: { slug: randomUUID(), name: 'T' } });
  const org = (tenantId?: string) =>
    db.organization.create({ data: { name: 'O', createdByAccountId: randomUUID(), ...(tenantId ? { tenantId } : {}) } });

  it('BOUND: an organization binds to an LMS tenant (round-trips)', async () => {
    const t = await tenant();
    const o = await org(t.id);
    expect(o.tenantId).toBe(t.id);
  });

  it('NULLABLE: an organization with no tenant is valid (additive — existing orgs unaffected)', async () => {
    const o = await org();
    expect(o.tenantId).toBeNull();
  });

  it('FK-ENFORCED: binding to a non-existent tenant is rejected', async () => {
    await expect(org(randomUUID())).rejects.toThrow();
  });

  it('TENANT-ISOLATED: a query scoped to tenant A never returns an org bound to tenant B', async () => {
    const a = await tenant();
    const b = await tenant();
    const oa = await org(a.id);
    await org(b.id);
    const found = await db.organization.findMany({ where: { tenantId: a.id } });
    expect(found.map((x) => x.id)).toEqual([oa.id]);
  });
});
