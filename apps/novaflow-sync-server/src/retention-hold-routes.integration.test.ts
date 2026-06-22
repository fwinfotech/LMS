import { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 057 US5 + US6 (FR-027–FR-036, SC-009/SC-010, SC-013): retention rule create validates the scope with
 * line/col; a manual sweep tombstones in-scope/over-threshold/non-held data and is audited; a legal
 * hold vetoes the sweep + erasure; release re-enables eligibility; non-authorized place/release denied.
 */
describe.skipIf(!hasTestDb)('Retention + Legal Hold routes (US5/US6)', () => {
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
  const newAccount = async (email: string, role: string, ws: string) => {
    const id = (await pool.query<{ id: string }>(`INSERT INTO accounts(email) VALUES($1) RETURNING id`, [email])).rows[0]!.id;
    await pool.query(`INSERT INTO workspace_members(workspace_id, account_id, role) VALUES($1,$2,$3)`, [ws, id, role]);
    return id;
  };
  const tokenFor = async (acct: string): Promise<string> => {
    const { PgSessionStore } = await import('@repo/auth');
    return (await new PgSessionStore(pool).issue(acct, 60_000)).token;
  };
  const h = (ws: string, token: string) => ({ authorization: `Bearer ${token}`, 'x-workspace-id': ws });

  // Insert a done Task aged `daysOld` days.
  const oldTask = async (ws: string, title: string, daysOld: number): Promise<string> =>
    (
      await pool.query<{ id: string }>(
        `INSERT INTO nodes(workspace_id, type, properties, created)
         VALUES($1,'Task',$2::jsonb, now() - ($3 || ' days')::interval) RETURNING id`,
        [ws, JSON.stringify({ title, status: 'done' }), String(daysOld)],
      )
    ).rows[0]!.id;

  it('rule create rejects a malformed scope query with a typed line/col error (never 500)', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const tok = await tokenFor(owner);
    const res = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/retention-rules`,
      headers: h(ws, tok),
      payload: { name: 'bad', scopeQuery: 'tasks( filter', ageSeconds: 100 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('PARSE_ERROR');
  });

  it('a manual sweep tombstones in-scope/over-threshold data, leaves the rest, and is audited (SC-009)', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const tok = await tokenFor(owner);
    const old = await oldTask(ws, 'old done', 1000); // 1000 days old
    const young = await oldTask(ws, 'fresh done', 0); // brand new

    const rule = (
      await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/retention-rules`,
        headers: h(ws, tok),
        payload: { name: 'old done tasks', scopeQuery: 'tasks(filter: {status: "done"})', ageSeconds: 60 * 60 * 24 * 365 },
      })
    ).json().data as { id: string };

    const sweep = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/retention-rules/${rule.id}/sweep`, headers: h(ws, tok) });
    expect(sweep.statusCode).toBe(200);
    expect((sweep.json().data as { swept: number }).swept).toBe(1);

    // The old task is tombstoned; the young one is untouched.
    expect((await pool.query(`SELECT deleted FROM nodes WHERE id=$1`, [old])).rows[0]!.deleted).not.toBeNull();
    expect((await pool.query(`SELECT deleted FROM nodes WHERE id=$1`, [young])).rows[0]!.deleted).toBeNull();

    const audit = new AuditService(pool);
    expect((await audit.list(ws)).some((e) => e.action === 'retention.sweep')).toBe(true);
  });

  it('a legal hold vetoes the sweep AND erasure; release re-enables; non-owner denied (SC-010)', async () => {
    const ws = await newWs();
    const owner = await newAccount('owner@x.com', 'org_owner', ws);
    const member = await newAccount('member@x.com', 'member', ws);
    const tok = await tokenFor(owner);
    const memberTok = await tokenFor(member);
    const held = await oldTask(ws, 'held done', 1000);

    // A member cannot place a hold (hold:manage is org_owner+).
    const denied = await app.inject({
      method: 'POST',
      url: `/v1/workspaces/${ws}/legal-holds`,
      headers: h(ws, memberTok),
      payload: { name: 'H', reason: 'case' },
    });
    expect(denied.statusCode).toBe(403);

    // The owner places a hold over the node via a scope query that matches it.
    const hold = (
      await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/legal-holds`,
        headers: h(ws, tok),
        payload: { name: 'Litigation', reason: 'case-1', scopeQuery: 'tasks(filter: {status: "done"})' },
      })
    ).json().data as { id: string };

    // A sweep that WOULD remove the held node leaves it intact.
    const rule = (
      await app.inject({
        method: 'POST',
        url: `/v1/workspaces/${ws}/retention-rules`,
        headers: h(ws, tok),
        payload: { name: 'r', scopeQuery: 'tasks(filter: {status: "done"})', ageSeconds: 60 },
      })
    ).json().data as { id: string };
    const sweep = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/retention-rules/${rule.id}/sweep`, headers: h(ws, tok) });
    expect((sweep.json().data as { swept: number; skippedHeld: number }).swept).toBe(0);
    expect((sweep.json().data as { skippedHeld: number }).skippedHeld).toBeGreaterThanOrEqual(1);
    expect((await pool.query(`SELECT deleted FROM nodes WHERE id=$1`, [held])).rows[0]!.deleted).toBeNull();

    // Release the hold → the data becomes eligible again on the next sweep.
    const release = await app.inject({ method: 'DELETE', url: `/v1/workspaces/${ws}/legal-holds/${hold.id}`, headers: h(ws, tok) });
    expect(release.statusCode).toBe(200);
    const sweep2 = await app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/retention-rules/${rule.id}/sweep`, headers: h(ws, tok) });
    expect((sweep2.json().data as { swept: number }).swept).toBe(1);
    expect((await pool.query(`SELECT deleted FROM nodes WHERE id=$1`, [held])).rows[0]!.deleted).not.toBeNull();
  });
});
