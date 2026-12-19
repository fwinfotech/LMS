import { randomUUID } from 'node:crypto';

import { afterAll, describe, expect, it } from 'vitest';

import { createTestClient, hasTestDb, resetDatabase } from './harness';

/**
 * resetDatabase must clear every table the tests write to. The list is derived from information_schema
 * rather than hand-curated (a hand-curated list drifted and leaked rows across test files, flaking the
 * gate); this asserts a representative table is actually truncated.
 */
describe.skipIf(!hasTestDb)('resetDatabase clears LMS tables', () => {
  const db = createTestClient();
  afterAll(async () => {
    await db.$disconnect();
  });

  it('truncates a representative table in public', async () => {
    await db.account.create({
      data: { tenantId: randomUUID(), email: `acc-${randomUUID()}@t`, passwordHash: 'x' },
    });

    expect(await db.account.count()).toBeGreaterThan(0);

    await resetDatabase(db);

    expect(await db.account.count()).toBe(0);
  });
});
