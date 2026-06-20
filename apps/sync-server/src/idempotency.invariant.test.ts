import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { envelope } from '@novaflow/shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * EXACTLY-ONCE (Art. VI): a POST replayed with the same Idempotency-Key produces exactly one
 * effect; the replay returns the cached response. Different keys each run the effect.
 */
describe.skipIf(!hasTestDb)('EXACTLY-ONCE: idempotent POST replay', () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const appWithCounter = () => {
    const app = buildApp({ pool });
    let count = 0;
    app.post('/effect', async () => {
      count += 1;
      return envelope({ count });
    });
    return { app, getCount: () => count };
  };

  const headers = (key: string) => ({
    'x-account-id': 'a',
    'x-workspace-id': 'w',
    'idempotency-key': key,
  });

  it('runs the effect once across a replay and returns the cached response', async () => {
    const { app, getCount } = appWithCounter();
    const r1 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    const r2 = await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });

    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json()).toEqual(r2.json());
    expect(r1.json()).toEqual({ data: { count: 1 }, meta: {} });
    expect(getCount()).toBe(1);
    await app.close();
  });

  it('runs the effect for each distinct key', async () => {
    const { app, getCount } = appWithCounter();
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k1') });
    await app.inject({ method: 'POST', url: '/effect', headers: headers('k2') });
    expect(getCount()).toBe(2);
    await app.close();
  });

  // 056 US2 (FR-014, SC-009): a retried grant create under the same Idempotency-Key produces exactly
  // one grant edge AND exactly one audit entry — the grant write is an unsafe edge write (Art. VI).
  it('a retried grant create yields exactly one edge + one audit entry', async () => {
    const app = buildApp({ pool });
    await app.ready();

    const ws = (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('IDEM') RETURNING id`))
      .rows[0]!.id;
    const adminHdr = { 'x-account-id': 'adminA', 'x-workspace-id': ws, 'x-role': 'org_admin' };

    const mk = async (type: string, props: Record<string, unknown>) =>
      (
        await app.inject({ method: 'POST', url: '/v1/nodes', headers: adminHdr, payload: { type, properties: props } })
      ).json().data.id as string;
    const n = await mk('Task', { title: 'N' });
    const subject = await mk('Person', { name: 's' });

    const grantReq = {
      method: 'POST' as const,
      url: `/v1/nodes/${n}/grants`,
      headers: { ...adminHdr, 'idempotency-key': 'grant-k1' },
      payload: { subject, level: 'write' },
    };
    const r1 = await app.inject(grantReq);
    const r2 = await app.inject(grantReq);
    expect(r1.statusCode).toBe(201);
    expect(r2.statusCode).toBe(201);
    expect(r2.headers['idempotent-replay']).toBe('true');
    expect(r1.json().data.id).toBe(r2.json().data.id); // same single edge

    const edges = await pool.query(
      `SELECT id FROM edges WHERE workspace_id=$1 AND type='granted_access' AND deleted IS NULL`,
      [ws],
    );
    expect(edges.rowCount).toBe(1);
    const audits = await pool.query(
      `SELECT id FROM audit_log WHERE workspace_id=$1 AND action='grant.created'`,
      [ws],
    );
    expect(audits.rowCount).toBe(1);
    await app.close();
  });
});
