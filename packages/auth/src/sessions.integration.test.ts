import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { fixedClock } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { digestToken, PgSessionStore } from './sessions';

describe.skipIf(!hasTestDb)('PgSessionStore (DB-backed)', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const mkAccount = async (): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO accounts(email) VALUES('s@test.dev') RETURNING id`,
      )
    ).rows[0]!.id;

  it('issue → verify round-trips and never stores the plaintext token', async () => {
    const account = await mkAccount();
    const store = new PgSessionStore(pool);
    const { token, session } = await store.issue(account, 60_000);

    expect(token).toBeTruthy();
    const verified = await store.verify(token);
    expect(verified?.accountId).toBe(account);
    expect(verified?.id).toBe(session.id);

    // Only the digest is persisted; plaintext never appears in the row.
    const row = await pool.query<{ token_digest: string }>(
      `SELECT token_digest FROM sessions WHERE id=$1`,
      [session.id],
    );
    expect(row.rows[0]!.token_digest).toBe(digestToken(token));
    expect(row.rows[0]!.token_digest).not.toBe(token);
  });

  it('expired sessions do not verify', async () => {
    const account = await mkAccount();
    const past = fixedClock(new Date('2020-01-01T00:00:00Z'));
    const store = new PgSessionStore(pool, past);
    const { token } = await store.issue(account, 1_000); // expires at 2020-01-01T00:00:01Z
    // verify with a clock well past expiry
    const future = new PgSessionStore(pool, fixedClock(new Date('2030-01-01T00:00:00Z')));
    expect(await future.verify(token)).toBeNull();
  });

  it('revoke invalidates a session', async () => {
    const account = await mkAccount();
    const store = new PgSessionStore(pool);
    const { token } = await store.issue(account, 60_000);
    expect(await store.verify(token)).not.toBeNull();
    await store.revoke(token);
    expect(await store.verify(token)).toBeNull();
  });

  it('unknown token verifies to null', async () => {
    const store = new PgSessionStore(pool);
    expect(await store.verify('nope')).toBeNull();
    expect(await store.verify('')).toBeNull();
  });
});
