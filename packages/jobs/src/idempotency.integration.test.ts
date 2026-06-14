import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { runOnce } from './idempotency';

describe.skipIf(!hasTestDb)('idempotency runOnce (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('runs the effect once; a duplicate message is a no-op', async () => {
    let count = 0;
    const fn = async () => {
      count += 1;
    };
    const a = await runOnce('msg-1', 'h', fn, db);
    const b = await runOnce('msg-1', 'h', fn, db);
    expect(a.ran).toBe(true);
    expect(b.ran).toBe(false);
    expect(count).toBe(1);
  });

  it('rolls back the dedup row when the effect throws, allowing a later retry', async () => {
    await expect(
      runOnce(
        'msg-2',
        'h',
        async () => {
          throw new Error('effect failed');
        },
        db,
      ),
    ).rejects.toThrow('effect failed');

    let ran = false;
    const retry = await runOnce(
      'msg-2',
      'h',
      async () => {
        ran = true;
      },
      db,
    );
    expect(retry.ran).toBe(true);
    expect(ran).toBe(true);
  });
});
