import type { Pool } from '@novaflow/database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@novaflow/database/testing';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@novaflow/graph-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeContext } from './context';
import { NovaqlExecutor } from './executor';

describe.skipIf(!hasTestDb)('NovaqlExecutor (integration)', () => {
  let pool: Pool;
  let exec: NovaqlExecutor;
  let graph: GraphService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    exec = new NovaqlExecutor(pool);
    graph = new GraphService({ nodes: new PgNodeRepository(pool), edges: new PgEdgeRepository(pool) });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const anon = makeContext(null);

  it('filters by property equality', async () => {
    const ws = await newWs();
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'A', status: 'open' } });
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'B', status: 'done' } });
    const r = await exec.run(ws, 'tasks(filter: {status: "open"})', anon);
    expect(r.kind).toBe('nodes');
    if (r.kind === 'nodes') expect(r.nodes.map((n) => n.properties.title)).toEqual(['A']);
  });

  it('sorts and limits', async () => {
    const ws = await newWs();
    for (const t of ['C', 'A', 'B']) {
      await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: t } });
    }
    const r = await exec.run(ws, 'tasks() sort: title asc limit: 2', anon);
    if (r.kind === 'nodes') expect(r.nodes.map((n) => n.properties.title)).toEqual(['A', 'B']);
  });

  it('aggregates count by status', async () => {
    const ws = await newWs();
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'a', status: 'open' } });
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'b', status: 'open' } });
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'c', status: 'done' } });
    const r = await exec.run(ws, 'tasks() aggregate: count by status', anon);
    expect(r.kind).toBe('aggregate');
    if (r.kind === 'aggregate') {
      const map = Object.fromEntries(r.rows.map((row) => [row.group, Number(row.count)]));
      expect(map).toEqual({ open: 2, done: 1 });
    }
  });

  it('resolves me() to the principal', async () => {
    const ws = await newWs();
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'mine', assignee: 'u1' } });
    await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'theirs', assignee: 'u2' } });
    const r = await exec.run(ws, 'tasks(filter: {assignee: me()})', makeContext('u1'));
    if (r.kind === 'nodes') expect(r.nodes.map((n) => n.properties.title)).toEqual(['mine']);
  });

  it('executes a single-hop traversal', async () => {
    const ws = await newWs();
    const a = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'A' } });
    const b = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'B' } });
    await graph.linkNodes({ workspaceId: ws, from: a.id, to: b.id, type: 'depends_on' });
    const r = await exec.run(ws, 'tasks(filter: {title: "A"}) ->depends_on-> tasks', anon);
    if (r.kind === 'nodes') expect(r.nodes.map((n) => n.properties.title)).toEqual(['B']);
  });
});
