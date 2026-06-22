import { captureUpdate, createDoc, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('temporal routes (integration)', () => {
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

  it('exposes op history and as-of state for a doc', async () => {
    const ws = (
      await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)
    ).rows[0]!.id;
    const docId = (await pool.query<{ id: string }>(`SELECT gen_random_uuid() AS id`)).rows[0]!.id;
    const headers = { 'x-account-id': 'a', 'x-workspace-id': ws };

    const d = createDoc();
    const update = captureUpdate(d, () => text(d).insert(0, 'hi'));
    await app.inject({
      method: 'POST',
      url: `/v1/docs/${docId}/ops`,
      headers,
      payload: { op: Buffer.from(update).toString('base64'), clientId: 'c1' },
    });

    const history = await app.inject({ method: 'GET', url: `/v1/docs/${docId}/history`, headers });
    expect(history.statusCode).toBe(200);
    expect(history.json().data).toHaveLength(1);
    expect(history.json().data[0]).toHaveProperty('created');

    const version = history.json().data[0].serverSeq as number;
    const at = await app.inject({ method: 'GET', url: `/v1/docs/${docId}/at/${version}`, headers });
    expect(at.statusCode).toBe(200);
    const restored = createDoc();
    const { applyUpdate } = await import('@repo/crdt');
    applyUpdate(restored, new Uint8Array(Buffer.from(at.json().data.state, 'base64')));
    expect(text(restored).toString()).toBe('hi');
  });
});
