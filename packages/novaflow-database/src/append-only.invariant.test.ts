import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from './testing/harness';

/**
 * APPEND-ONLY (Art. V): crdt_ops and audit_log are tamper-evident — UPDATE and DELETE
 * are blocked at the database, so history (time-travel) and audit cannot be rewritten.
 */
describe.skipIf(!hasTestDb)('APPEND-ONLY: crdt_ops + audit_log reject UPDATE/DELETE', () => {
  // Pool created in beforeAll so the suite skips cleanly when the DB env is absent.
  let pool: Pool;
  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const seedWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  const seedOp = async (ws: string) => {
    const doc = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    await pool.query(
      `INSERT INTO crdt_ops(workspace_id, doc_id, op, lamport, client_id) VALUES ($1,$2,$3,1,'c1')`,
      [ws, doc, Buffer.from([1, 2, 3])],
    );
  };

  it('blocks UPDATE on crdt_ops', async () => {
    const ws = await seedWs();
    await seedOp(ws);
    await expect(pool.query(`UPDATE crdt_ops SET lamport = 99`)).rejects.toThrow(/append-only/);
  });

  it('blocks DELETE on crdt_ops', async () => {
    const ws = await seedWs();
    await seedOp(ws);
    await expect(pool.query(`DELETE FROM crdt_ops`)).rejects.toThrow(/append-only/);
  });

  it('blocks UPDATE on audit_log', async () => {
    const ws = await seedWs();
    await pool.query(`INSERT INTO audit_log(workspace_id, action, hash) VALUES ($1,'created','h0')`, [
      ws,
    ]);
    await expect(pool.query(`UPDATE audit_log SET action='x'`)).rejects.toThrow(/append-only/);
  });

  it('blocks DELETE on audit_log', async () => {
    const ws = await seedWs();
    await pool.query(`INSERT INTO audit_log(workspace_id, action, hash) VALUES ($1,'created','h0')`, [
      ws,
    ]);
    await expect(pool.query(`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
  });

  // 060 SC-006 (Art. V): recorded usage is immutable — a billable event cannot be edited away or
  // deleted; corrections are new compensating rows, never overwrites.
  const seedUsage = async (ws: string) =>
    pool.query(
      `INSERT INTO usage_records(workspace_id, metric, quantity, period, idempotency_key, source)
       VALUES ($1,'metered_action',1,'2026-06','k1','test')`,
      [ws],
    );

  it('blocks UPDATE on usage_records (usage-append-only, SC-006)', async () => {
    const ws = await seedWs();
    await seedUsage(ws);
    await expect(pool.query(`UPDATE usage_records SET quantity = 99`)).rejects.toThrow(/append-only/);
  });

  it('blocks DELETE on usage_records (usage-append-only, SC-006)', async () => {
    const ws = await seedWs();
    await seedUsage(ws);
    await expect(pool.query(`DELETE FROM usage_records`)).rejects.toThrow(/append-only/);
  });

  it('still allows TRUNCATE for the test reset (row triggers are exempt)', async () => {
    const ws = await seedWs();
    await pool.query(`INSERT INTO audit_log(workspace_id, action, hash) VALUES ($1,'created','h0')`, [
      ws,
    ]);
    await seedOp(ws);
    await resetDatabase(pool);
    const n = await pool.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM audit_log)::int + (SELECT count(*) FROM crdt_ops)::int AS n`,
    );
    expect(n.rows[0]!.n).toBe(0);
  });
});
