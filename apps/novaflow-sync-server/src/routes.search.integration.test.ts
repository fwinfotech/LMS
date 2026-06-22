/**
 * US1 endpoint integration test (T019). GET /v1/search finds nodes by a title fragment within the
 * caller's workspace and returns { id, type, title } summaries usable to open the inspector with no
 * UUID. Asserts the { data, meta } envelope, case-insensitive matching, workspace scoping,
 * soft-delete exclusion, empty/whitespace empty-success, oversized → typed error (NOT a 500), and a
 * page past the last → empty page (FR-005/006/007/012/013/014/015, SC-001/006). Skips without
 * TEST_DATABASE_URL.
 */
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { buildApp } from './app';

describe.skipIf(!hasTestDb)('GET /v1/search (integration)', () => {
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
  const h = (ws: string, role = 'member') => ({ 'x-account-id': 'acct', 'x-workspace-id': ws, 'x-role': role });

  const mk = async (ws: string, title: string) =>
    (
      await app.inject({
        method: 'POST',
        url: '/v1/nodes',
        headers: h(ws),
        payload: { type: 'Task', properties: { title } },
      })
    ).json().data.id as string;

  it('requires authentication (401 without a principal)', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/search?term=x' });
    expect(res.statusCode).toBe(401);
  });

  it('finds nodes by a case-insensitive title fragment, in the { data, meta } envelope (FR-005/011/015)', async () => {
    const ws = await newWs();
    const a = await mk(ws, 'Quarterly Roadmap');
    const b = await mk(ws, 'Roadmap Review');
    await mk(ws, 'Budget');

    const res = await app.inject({ method: 'GET', url: '/v1/search?term=Roadmap', headers: h(ws) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toHaveProperty('data');
    expect(body).toHaveProperty('meta');
    const ids = (body.data.hits as Array<{ id: string }>).map((x) => x.id);
    expect(ids).toContain(a);
    expect(ids).toContain(b);
    // each hit carries id, type, title — sufficient to open the inspector with no UUID typed by hand.
    for (const hit of body.data.hits as Array<{ id: string; type: string; title: string }>) {
      expect(typeof hit.id).toBe('string');
      expect(typeof hit.type).toBe('string');
      expect(typeof hit.title).toBe('string');
    }
    // the non-matching budget node is absent.
    const titles = (body.data.hits as Array<{ title: string }>).map((x) => x.title);
    expect(titles).not.toContain('Budget');
  });

  it('scopes results to the caller workspace — a cross-workspace match is absent (FR-006)', async () => {
    const a = await newWs();
    const b = await newWs();
    await mk(b, 'Secret Roadmap');
    const own = await mk(a, 'Own Roadmap');

    const res = await app.inject({ method: 'GET', url: '/v1/search?term=roadmap', headers: h(a) });
    const ids = (res.json().data.hits as Array<{ id: string }>).map((x) => x.id);
    expect(ids).toEqual([own]);
  });

  it('excludes soft-deleted nodes (FR-007)', async () => {
    const ws = await newWs();
    const live = await mk(ws, 'Live Roadmap');
    const gone = await mk(ws, 'Gone Roadmap');
    await app.inject({ method: 'DELETE', url: `/v1/nodes/${gone}`, headers: h(ws) });

    const res = await app.inject({ method: 'GET', url: '/v1/search?term=roadmap', headers: h(ws) });
    const ids = (res.json().data.hits as Array<{ id: string }>).map((x) => x.id);
    expect(ids).toEqual([live]);
  });

  it('returns an empty-success result for an empty / whitespace-only term (FR-013)', async () => {
    const ws = await newWs();
    await mk(ws, 'Roadmap');
    const empty = await app.inject({ method: 'GET', url: '/v1/search?term=', headers: h(ws) });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().data.hits).toEqual([]);
    const ws2 = await app.inject({ method: 'GET', url: '/v1/search?term=%20%20', headers: h(ws) });
    expect(ws2.statusCode).toBe(200);
    expect(ws2.json().data.hits).toEqual([]);
  });

  it('rejects an oversized term with a typed validation error, NOT a 500 (FR-014, SC-006)', async () => {
    const ws = await newWs();
    const term = 'x'.repeat(5000);
    const res = await app.inject({ method: 'GET', url: `/v1/search?term=${term}`, headers: h(ws) });
    expect(res.statusCode).toBeLessThan(500);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('VALIDATION_FAILED');
  });

  it('returns an empty page for a page past the last (FR-012)', async () => {
    const ws = await newWs();
    await mk(ws, 'Roadmap one');
    await mk(ws, 'Roadmap two');
    const res = await app.inject({
      method: 'GET',
      url: '/v1/search?term=roadmap&limit=10&offset=1000',
      headers: h(ws),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.hits).toEqual([]);
  });

  it('never 500s on special FTS characters in the term (FR-010, SC-006)', async () => {
    const ws = await newWs();
    await mk(ws, 'Roadmap');
    const res = await app.inject({ method: 'GET', url: '/v1/search?term=roadmap%20%26%20budget', headers: h(ws) });
    expect(res.statusCode).toBe(200);
  });
});
