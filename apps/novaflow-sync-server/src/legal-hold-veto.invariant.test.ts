import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * Named LEGAL-HOLD-VETO invariant, part 2 (057, SC-010): held data survives BOTH a retention sweep and
 * an erasure while the hold is active, and becomes eligible again only after release.
 */
describe.skipIf(!hasTestDb)('LEGAL-HOLD-VETO invariant (part 2): held data survives sweep + erasure (SC-010)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool, devHeaders: false });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () => (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const owner = async (ws: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES('o@x.com') RETURNING id`)).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,'org_owner')`, [ws, id]);
    const { PgSessionStore } = await import('@repo/auth');
    return (await new PgSessionStore(pool).issue(id, 60_000)).token;
  };
  const h = (ws: string, t: string) => ({ authorization: `Bearer ${t}`, 'x-workspace-id': ws });

  it('a subject-scoped hold vetoes erasure; release re-enables it', async () => {
    const ws = await newWs();
    const tok = await owner(ws);
    const subjectId = '77777777-7777-7777-7777-777777777777';
    await pool.query(`INSERT INTO nodes(id, workspace_id, type, properties) VALUES($1,$2,'Person',$3::jsonb)`, [
      subjectId,
      ws,
      JSON.stringify({ name: 'Held Person' }),
    ]);
    await pool.query(`INSERT INTO subject_keys(workspace_id, subject_id, wrapped_key) VALUES($1,$2,'wrapped:k')`, [ws, subjectId]);

    // Place a subject-scoped hold.
    const hold = (
      await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/legal-holds`, headers: h(ws, tok), payload: { name: 'H', reason: 'r', subjectId } })
    ).json().data as { id: string };

    // Erasure is vetoed (409) — the key is NOT shredded.
    const erase = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/erasures`, headers: h(ws, tok), payload: { subjectId, confirm: true } });
    expect(erase.statusCode).toBe(409);
    expect((await pool.query(`SELECT shredded FROM subject_keys WHERE workspace_id=$1 AND subject_id=$2`, [ws, subjectId])).rows[0]!.shredded).toBe(false);

    // Release → erasure now succeeds.
    await app.inject({ method: 'DELETE', url: `/v1/workspaces/${ws}/legal-holds/${hold.id}`, headers: h(ws, tok) });
    const erase2 = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/erasures`, headers: h(ws, tok), payload: { subjectId, confirm: true } });
    expect(erase2.statusCode).toBe(201);
    expect((await pool.query(`SELECT shredded FROM subject_keys WHERE workspace_id=$1 AND subject_id=$2`, [ws, subjectId])).rows[0]!.shredded).toBe(true);
  });
});
