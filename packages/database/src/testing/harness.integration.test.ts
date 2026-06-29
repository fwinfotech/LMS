import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import { createTestClient, hasTestDb, resetDatabase } from './harness';

/**
 * resetDatabase must clear EVERY schema the tests write to — Lumen (public), VideoMeet (vm_*, public), and
 * NovaFlow (the novaflow schema). The previous hand-curated list covered only LMS tables, so the
 * VideoMeet + NovaFlow rows leaked across test files and the gate flaked. This asserts a representative
 * table in each schema is truncated, so the information_schema-derived list can't silently drop a product.
 */
describe.skipIf(!hasTestDb)('resetDatabase clears LMS + VideoMeet + NovaFlow tables', () => {
  const db = createTestClient();
  afterAll(async () => {
    await db.$disconnect();
  });

  it('truncates a representative table in public (LMS + vm_*) and novaflow', async () => {
    await db.account.create({
      data: { tenantId: randomUUID(), email: `acc-${randomUUID()}@t`, passwordHash: 'x' },
    });
    await db.vmAccount.create({
      data: { email: `vm-${randomUUID()}@t`, displayName: 'x', passwordHash: 'x' },
    });
    await db.nfAccount.create({ data: { email: `nf-${randomUUID()}@t` } });

    expect(await db.account.count()).toBeGreaterThan(0);
    expect(await db.vmAccount.count()).toBeGreaterThan(0);
    expect(await db.nfAccount.count()).toBeGreaterThan(0);

    await resetDatabase(db);

    expect(await db.account.count()).toBe(0);
    expect(await db.vmAccount.count()).toBe(0);
    expect(await db.nfAccount.count()).toBe(0);
  });
});
