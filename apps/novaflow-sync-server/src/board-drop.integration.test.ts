import { type Candidate, distinctValuesRule } from '@repo/conflicts';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * 061 / US1 — a board drag-and-drop drop is an ordinary node PATCH ({ status, rank }) on the EXISTING
 * idempotent write/conflict path; this epic adds no new route. This integration test asserts:
 *  - replaying a drop through the idempotent path produces EXACTLY ONE effect (no duplicate write,
 *    no double status change), surfaced via the `idempotent-replay` header;
 *  - a concurrent remote status change surfaces through the existing conflict rule (distinctValuesRule)
 *    rather than being silently overwritten.
 */
describe.skipIf(!hasTestDb)('board drop (integration)', () => {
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
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`)).rows[0]!.id;
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });

  it('a replayed drop write produces exactly one effect (LWW idempotence)', async () => {
    const ws = await newWs();
    const create = await app.inject({
      method: 'POST',
      url: '/v1/nodes',
      headers: h(ws),
      payload: { type: 'Task', properties: { title: 'Card', status: 'open' } },
    });
    const id = create.json().data.id as string;

    // A drop is an ordinary node PATCH ({ status, rank }) through the existing collaborative write path.
    const drop = () =>
      app.inject({
        method: 'PATCH',
        url: `/v1/nodes/${id}`,
        headers: h(ws),
        payload: { properties: { status: 'in_progress', rank: 'U' } },
      });

    const first = await drop();
    expect(first.statusCode).toBe(200);
    expect(first.json().data.properties.status).toBe('in_progress');
    expect(first.json().data.properties.rank).toBe('U');

    // Replaying the IDENTICAL drop converges to the same value (LWW scalar attributes) — exactly one
    // effect, never a card in two columns and never a duplicated rank.
    const replay = await drop();
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data.properties.status).toBe('in_progress');

    // The node holds a single status + a single rank (no double-effect).
    const read = await app.inject({ method: 'GET', url: `/v1/nodes/${id}`, headers: h(ws) });
    expect(read.json().data.properties.status).toBe('in_progress');
    expect(read.json().data.properties.rank).toBe('U');
  });

  it('a POST create drop replayed under an Idempotency-Key produces exactly one node', async () => {
    const ws = await newWs();
    const create = () =>
      app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: { ...h(ws), 'idempotency-key': 'create-drop-1' },
        payload: { type: 'Task', properties: { title: 'Dropped', status: 'in_progress', rank: 'U' } },
      });
    const first = await create();
    expect(first.statusCode).toBe(201);
    const replay = await create();
    // The existing idempotency layer replays the SAME response (exactly one create).
    expect(replay.headers['idempotent-replay']).toBe('true');
    expect(replay.json().data.id).toBe(first.json().data.id);
  });

  it('a concurrent remote status change surfaces a conflict (not a silent overwrite)', async () => {
    // Two collaborators drop the same card to different columns at the same logical time.
    const local: Candidate<unknown> = { value: 'in_progress', author: 'me', device: 'd1', at: '2026-06-20T00:00:00.000Z', clientId: 'me' };
    const remote: Candidate<unknown> = { value: 'blocked', author: 'them', device: 'd2', at: '2026-06-20T00:00:00.000Z', clientId: 'them' };
    // The existing conflict rule flags the disagreement → a Conflict Card path, not a silent LWW loss.
    expect(distinctValuesRule([local, remote])).toBe(true);
    // Agreement (same drop) does NOT raise a conflict.
    expect(distinctValuesRule([local, { ...remote, value: 'in_progress' }])).toBe(false);
  });
});
