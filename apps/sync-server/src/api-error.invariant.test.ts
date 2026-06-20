import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

/**
 * INV-NO-500-ON-BAD-INPUT (046, FR-008, FR-009, SC-004, SC-010; Acceptance 5): every malformed
 * multi-hop query (and every bad input to the new roll-up routes) returns a machine-readable error
 * code inside the `{ error, meta }` envelope — parse errors carry line/col — and NEVER a 500.
 */
describe.skipIf(!hasTestDb)('INV-NO-500-ON-BAD-INPUT (multi-hop + roll-up routes)', () => {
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
  const h = (ws: string) => ({ 'x-account-id': 'acct', 'x-workspace-id': ws });

  const malformedMultiHop = [
    'goals ->part_of<- tasks', // mismatched closing arrow
    'goals <-part_of-> tasks',
    'goals ->part_of-> depth(2)', // depth on non-recursive
    'goals ->part_of*-> depth(0)', // non-positive depth
    'goals ->part_of*-> depth(abc)',
    'goals <-', // truncated
    'goals ->*->', // missing edge type
    'goals ->part_of*-> depth(65)', // cost guard: over the max depth
  ];

  it('every malformed multi-hop query returns a typed code and never a 500', async () => {
    const ws = await newWs();
    for (const query of malformedMultiHop) {
      const res = await app.inject({ method: 'POST', url: '/v1/query', headers: h(ws), payload: { query } });
      expect(res.statusCode, `status for "${query}"`).not.toBe(500);
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      const body = res.json();
      expect(body.error, `error body for "${query}"`).toBeDefined();
      expect(typeof body.error.code).toBe('string');
      expect(body.meta).toBeDefined();
    }
  });

  it('a parse error carries line/col in the envelope details', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: 'goals ->part_of<- tasks' },
    });
    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body.error.code).toBe('PARSE_ERROR');
    expect(typeof body.error.details.line).toBe('number');
    expect(typeof body.error.details.column).toBe('number');
  });

  it('an over-depth recursive query returns a typed limit code, not a 500', async () => {
    const ws = await newWs();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/query',
      headers: h(ws),
      payload: { query: 'goals ->part_of*-> depth(65)' },
    });
    expect(res.statusCode).not.toBe(500);
    expect(res.json().error.code).toBe('QUOTA_EXCEEDED');
  });

  // 046 T052: bad input to the three roll-up routes → typed codes, 0 × 500.
  it('roll-up routes return typed codes for unknown ids / malformed scope (never a 500)', async () => {
    const ws = await newWs();
    const fakeId = '00000000-0000-0000-0000-000000000000';

    // Unknown goal id → NOT_FOUND.
    const goal = await app.inject({ method: 'GET', url: `/v1/goals/${fakeId}/progress`, headers: h(ws) });
    expect(goal.statusCode).toBe(404);
    expect(goal.json().error.code).toBe('NOT_FOUND');

    // Unknown sprint id → NOT_FOUND.
    const sprint = await app.inject({ method: 'GET', url: `/v1/sprints/${fakeId}`, headers: h(ws) });
    expect(sprint.statusCode).toBe(404);
    expect(sprint.json().error.code).toBe('NOT_FOUND');

    // A non-Goal node addressed as a goal → NOT_FOUND (never reveals the real type).
    const taskId = (
      await app.inject({ method: 'POST', url: '/v1/nodes', headers: h(ws), payload: { type: 'Task', properties: { title: 't' } } })
    ).json().data.id as string;
    const wrongType = await app.inject({ method: 'GET', url: `/v1/goals/${taskId}/progress`, headers: h(ws) });
    expect(wrongType.statusCode).toBe(404);

    // Malformed sprint view → VALIDATION_FAILED (schema enum), never a 500.
    const sprintId = (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws),
        payload: { type: 'Sprint', properties: { name: 'S' } },
      })
    ).json().data.id as string;
    const badView = await app.inject({ method: 'GET', url: `/v1/sprints/${sprintId}?view=bogus`, headers: h(ws) });
    expect(badView.statusCode).not.toBe(500);
    expect(badView.json().error.code).toBe('VALIDATION_FAILED');

    // Malformed workload sort → VALIDATION_FAILED.
    const badSort = await app.inject({ method: 'GET', url: '/v1/workload?sort=bogus', headers: h(ws) });
    expect(badSort.statusCode).not.toBe(500);
    expect(badSort.json().error.code).toBe('VALIDATION_FAILED');
  });
});
