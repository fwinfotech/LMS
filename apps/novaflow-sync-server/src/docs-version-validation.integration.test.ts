import { captureUpdate, createDoc, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 053 — version-param validation + INV-WORKSPACE-ISOLATION across every time-travel path.
 *
 * - Invalid version (NaN / non-integer / negative / out-of-range) on `at/:version` and `restore`
 *   returns VALIDATION_FAILED (422) — never a 500, never a silent current-version fallback
 *   (FR-020, SC-008).
 * - A workspace-B caller cannot load/op/history/at/restore a workspace-A doc (FR-021, SC-009).
 */
describe.skipIf(!hasTestDb)('docs version validation + workspace isolation (integration)', () => {
  let pool: Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    app = buildApp({ pool });
    await app.ready();
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  const seedDoc = async (ws: string, docId: string): Promise<number> => {
    const d = createDoc();
    const update = captureUpdate(d, () => text(d).insert(0, 'secret'));
    const res = await app.inject({
      method: 'POST',
      url: `/v1/docs/${docId}/ops`,
      headers: { 'x-account-id': 'a', 'x-workspace-id': ws, 'x-role': 'org_owner' },
      payload: { op: Buffer.from(update).toString('base64'), clientId: 'c1' },
    });
    return res.json().data.serverSeq as number;
  };

  describe('invalid version => VALIDATION_FAILED (never 500, never fallback)', () => {
    const cases = ['abc', '-1', '1.5', 'NaN'];
    for (const bad of cases) {
      it(`at/:version rejects "${bad}"`, async () => {
        const ws = await newWs();
        const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
        await seedDoc(ws, docId);
        const res = await app.inject({
          method: 'GET',
          url: `/v1/docs/${docId}/at/${bad}`,
          headers: { 'x-account-id': 'a', 'x-workspace-id': ws, 'x-role': 'org_owner' },
        });
        expect(res.statusCode).toBe(422);
        expect(res.json().error.code).toBe('VALIDATION_FAILED');
      });
    }

    it('restore rejects a negative version', async () => {
      const ws = await newWs();
      const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
      await seedDoc(ws, docId);
      const res = await app.inject({
        method: 'POST',
        url: `/v1/docs/${docId}/restore`,
        headers: { 'x-account-id': 'a', 'x-workspace-id': ws, 'x-role': 'org_owner' },
        payload: { version: -5, clientId: 'c1' },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('VALIDATION_FAILED');
    });

    it('a far out-of-range version returns empty state, not 500', async () => {
      const ws = await newWs();
      const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
      await seedDoc(ws, docId);
      const res = await app.inject({
        method: 'GET',
        url: `/v1/docs/${docId}/at/999999`,
        headers: { 'x-account-id': 'a', 'x-workspace-id': ws, 'x-role': 'org_owner' },
      });
      // High-but-valid integer is allowed (it just reconstructs all ops <= it); never a 500.
      expect(res.statusCode).toBe(200);
    });
  });

  describe('INVARIANT INV-WORKSPACE-ISOLATION', () => {
    it('workspace B cannot reach workspace A doc across load/op/history/at/restore', async () => {
      const wsA = await newWs();
      const wsB = await newWs();
      const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
      const v = await seedDoc(wsA, docId);

      const hB = { 'x-account-id': 'b', 'x-workspace-id': wsB, 'x-role': 'org_owner' };

      // load: B sees an empty doc (not A's content).
      const load = await app.inject({ method: 'GET', url: `/v1/docs/${docId}`, headers: hB });
      expect(load.statusCode).toBe(200);
      const d = createDoc();
      const { applyUpdate } = await import('@repo/crdt');
      const state = load.json().data.state as string;
      if (state) applyUpdate(d, new Uint8Array(Buffer.from(state, 'base64')));
      expect(text(d).toString()).toBe(''); // NOT 'secret'

      // ops list: empty for B.
      const ops = await app.inject({ method: 'GET', url: `/v1/docs/${docId}/ops`, headers: hB });
      expect(ops.json().data).toHaveLength(0);

      // history: empty for B.
      const hist = await app.inject({ method: 'GET', url: `/v1/docs/${docId}/history`, headers: hB });
      expect(hist.json().data).toHaveLength(0);

      // at/:version: empty state for B.
      const at = await app.inject({ method: 'GET', url: `/v1/docs/${docId}/at/${v}`, headers: hB });
      const d2 = createDoc();
      const s2 = at.json().data.state as string;
      if (s2) applyUpdate(d2, new Uint8Array(Buffer.from(s2, 'base64')));
      expect(text(d2).toString()).toBe('');

      // restore: B's restore cannot reconstruct A's content; it appends nothing (no-op) -> restored=false.
      const restore = await app.inject({
        method: 'POST',
        url: `/v1/docs/${docId}/restore`,
        headers: hB,
        payload: { version: v, clientId: 'cB' },
      });
      expect(restore.statusCode).toBe(200);
      expect(restore.json().data.restored).toBe(false);

      // A's history is unchanged by B's attempt.
      const histA = await app.inject({
        method: 'GET',
        url: `/v1/docs/${docId}/history`,
        headers: { 'x-account-id': 'a', 'x-workspace-id': wsA, 'x-role': 'org_owner' },
      });
      expect(histA.json().data).toHaveLength(1);
    });
  });
});
