import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgMembershipRepository } from './pg-membership-repo';

describe.skipIf(!hasTestDb)('PgMembershipRepository (DB-backed)', () => {
  let pool: Pool;
  let repo: PgMembershipRepository;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    repo = new PgMembershipRepository(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const ws = async (name = 'W'): Promise<string> =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES($1) RETURNING id`, [name]))
      .rows[0]!.id;
  const acct = async (email: string): Promise<string> =>
    (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email]))
      .rows[0]!.id;
  const member = async (w: string, a: string, role: string): Promise<void> => {
    await pool.query(
      `INSERT INTO workspace_members(workspace_id, account_id, role) VALUES ($1,$2,$3)`,
      [w, a, role],
    );
  };

  it('reads the stored role for a member', async () => {
    const w = await ws();
    const a = await acct('a@test.dev');
    await member(w, a, 'org_admin');
    expect(await repo.getRole(w, a)).toBe('org_admin');
  });

  it('returns null when there is no membership', async () => {
    const w = await ws();
    const a = await acct('stranger@test.dev');
    expect(await repo.getRole(w, a)).toBeNull();
  });

  it('resolves the per-workspace role for an account in multiple workspaces', async () => {
    const wa = await ws('A');
    const wb = await ws('B');
    const a = await acct('multi@test.dev');
    await member(wa, a, 'org_owner');
    await member(wb, a, 'member');
    expect(await repo.getRole(wa, a)).toBe('org_owner');
    expect(await repo.getRole(wb, a)).toBe('member');
  });

  it('lists members scoped to a workspace', async () => {
    const wa = await ws('A');
    const wb = await ws('B');
    const a1 = await acct('one@test.dev');
    const a2 = await acct('two@test.dev');
    const a3 = await acct('other@test.dev');
    await member(wa, a1, 'org_owner');
    await member(wa, a2, 'member');
    await member(wb, a3, 'member');

    const members = await repo.listMembers(wa);
    expect(members.map((m) => m.accountId).sort()).toEqual([a1, a2].sort());
    expect(members.every((m) => m.workspaceId === wa)).toBe(true);
  });
});
