import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { GraphService, PgEdgeRepository, PgNodeRepository } from '@repo/graph-core';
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

  // --- 046 T011: recursive / reverse / traverse-then-aggregate (Acceptance 1, 2, 4) ---

  it('returns every transitive descendant exactly once (recursive reverse part_of)', async () => {
    const ws = await newWs();
    const epic = await graph.createNode({ workspaceId: ws, type: 'Epic', properties: { title: 'E' } });
    const t1 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'T1' } });
    const t2 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'T2' } });
    const t3 = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'T3' } });
    const sub = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'Sub' } });
    for (const t of [t1, t2, t3]) {
      await graph.linkNodes({ workspaceId: ws, from: t.id, to: epic.id, type: 'part_of' });
    }
    await graph.linkNodes({ workspaceId: ws, from: sub.id, to: t1.id, type: 'part_of' });
    const r = await exec.run(ws, `epics(filter: {id: "${epic.id}"}) <-part_of*<- tasks`, anon);
    expect(r.kind).toBe('nodes');
    if (r.kind === 'nodes') {
      expect(r.nodes.map((n) => n.properties.title).sort()).toEqual(['Sub', 'T1', 'T2', 'T3']);
    }
  });

  it('traverse-then-aggregate sums estimate over reverse assigned_to', async () => {
    const ws = await newWs();
    const person = await graph.createNode({ workspaceId: ws, type: 'Person', properties: { name: 'P' } });
    for (const e of [1, 2, 3, 4, 5]) {
      const t = await graph.createNode({
        workspaceId: ws,
        type: 'Task',
        properties: { title: `t${e}`, estimate: e },
      });
      await graph.linkNodes({ workspaceId: ws, from: t.id, to: person.id, type: 'assigned_to' });
    }
    const r = await exec.run(
      ws,
      `people(filter: {id: "${person.id}"}) <-assigned_to<- tasks aggregate: sum estimate`,
      anon,
    );
    expect(r.kind).toBe('aggregate');
    if (r.kind === 'aggregate') expect(Number(r.rows[0]!.sum)).toBe(15);
  });

  it('respects an explicit depth bound', async () => {
    const ws = await newWs();
    const root = await graph.createNode({ workspaceId: ws, type: 'Goal', properties: { title: 'root' } });
    const a = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'a' } });
    const b = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'b' } });
    const c = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'c' } });
    await graph.linkNodes({ workspaceId: ws, from: a.id, to: root.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: b.id, to: a.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: c.id, to: b.id, type: 'part_of' });
    const r = await exec.run(ws, `goals(filter: {id: "${root.id}"}) <-part_of*<- depth(2)`, anon);
    if (r.kind === 'nodes') {
      expect(r.nodes.map((n) => n.properties.title).sort()).toEqual(['a', 'b']);
    }
  });

  it('excludes soft-deleted nodes from a recursive traversal', async () => {
    const ws = await newWs();
    const epic = await graph.createNode({ workspaceId: ws, type: 'Epic', properties: { title: 'E' } });
    const live = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'live' } });
    const gone = await graph.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'gone' } });
    await graph.linkNodes({ workspaceId: ws, from: live.id, to: epic.id, type: 'part_of' });
    await graph.linkNodes({ workspaceId: ws, from: gone.id, to: epic.id, type: 'part_of' });
    await graph.deleteNode(ws, gone.id);
    const r = await exec.run(ws, `epics(filter: {id: "${epic.id}"}) <-part_of*<- tasks`, anon);
    if (r.kind === 'nodes') expect(r.nodes.map((n) => n.properties.title)).toEqual(['live']);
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
