import { randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createTenantClient, TenantIsolationError } from './tenant';
import { createTestClient, hasTestDb, resetDatabase } from './testing/harness';

/**
 * Behavioral safety net for createTenantClient — the VideoMeet org-scoping $extends. The review flagged
 * that this security-critical machinery had NO behavioral test, which is exactly why building an LMS
 * equivalent (H1 runtime client) or a nested-write guard on top of it was deemed risky. This proves its
 * core guarantees against the LIVE schema: reads/creates on a tenant-owned model (Membership) are forced
 * to the client's org; addressing another org explicitly throws; a non-tenant-owned model (VmAccount,
 * account-keyed) passes through unscoped.
 */
describe.skipIf(!hasTestDb)('createTenantClient — VideoMeet org isolation', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  async function seedOrg(name: string) {
    const owner = await db.vmAccount.create({
      data: { email: `o-${randomUUID()}@t`, displayName: 'O', passwordHash: 'x' },
    });
    const org = await db.organization.create({ data: { name, createdByAccountId: owner.id } });
    await db.membership.create({
      data: { organizationId: org.id, accountId: owner.id, role: 'OWNER' },
    });
    return { orgId: org.id, ownerId: owner.id };
  }

  it('a read on a tenant-owned model returns ONLY the client org’s rows', async () => {
    const a = await seedOrg('A');
    await seedOrg('B');
    const rows = await createTenantClient(db, a.orgId).membership.findMany();
    expect(rows).toHaveLength(1);
    expect(rows.every((r) => r.organizationId === a.orgId)).toBe(true);
  });

  it('addressing another org explicitly throws TenantIsolationError (read)', async () => {
    const a = await seedOrg('A');
    const b = await seedOrg('B');
    await expect(
      createTenantClient(db, a.orgId).membership.findMany({ where: { organizationId: b.orgId } }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('a matching-org create lands in the client org; a cross-org create throws', async () => {
    const a = await seedOrg('A');
    const b = await seedOrg('B');
    const acct = await db.vmAccount.create({
      data: { email: `m-${randomUUID()}@t`, displayName: 'M', passwordHash: 'x' },
    });
    const ok = await createTenantClient(db, a.orgId).membership.create({
      data: { organizationId: a.orgId, accountId: acct.id, role: 'PARTICIPANT' },
    });
    expect(ok.organizationId).toBe(a.orgId);

    const acct2 = await db.vmAccount.create({
      data: { email: `m2-${randomUUID()}@t`, displayName: 'M', passwordHash: 'x' },
    });
    await expect(
      createTenantClient(db, a.orgId).membership.create({
        data: { organizationId: b.orgId, accountId: acct2.id, role: 'PARTICIPANT' },
      }),
    ).rejects.toThrow(TenantIsolationError);
  });

  it('a non-tenant-owned model (VmAccount) passes through unscoped', async () => {
    await seedOrg('A');
    await seedOrg('B');
    const a = await seedOrg('A2');
    const accounts = await createTenantClient(db, a.orgId).vmAccount.findMany();
    expect(accounts.length).toBeGreaterThanOrEqual(3);
  });

  it('forbids a NESTED write into a tenant-owned relation (fail-closed, not unscoped)', async () => {
    const a = await seedOrg('A');
    // Meeting.occurrences targets MeetingOccurrence (tenant-owned). A nested create would escape org
    // scoping, so the tenant client refuses it (the guard throws before any DB write — other Meeting
    // fields are irrelevant).
    await expect(
      createTenantClient(db, a.orgId).meeting.create({
        data: { occurrences: { create: {} } } as never,
      }),
    ).rejects.toThrow(TenantIsolationError);
  });
});
