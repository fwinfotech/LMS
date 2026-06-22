import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PgEdgeRepository } from '../infrastructure/pg-edge-repository';
import { PgNodeRepository } from '../infrastructure/pg-node-repository';
import { GraphService } from './graph-service';

describe.skipIf(!hasTestDb)('GraphService (integration)', () => {
  let pool: Pool;
  let svc: GraphService;
  let edges: PgEdgeRepository;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    edges = new PgEdgeRepository(pool);
    svc = new GraphService({ nodes: new PgNodeRepository(pool), edges });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWorkspace = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;
  const mkTask = async (ws: string, title: string) =>
    (await svc.createNode({ workspaceId: ws, type: 'Task', properties: { title } })).id;

  it('creates a Task with validated defaults and reads it back', async () => {
    const ws = await newWorkspace();
    const task = await svc.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'Ship' } });
    expect(task.properties).toEqual({ title: 'Ship', status: 'open' });
    expect((await svc.getNode(ws, task.id)).id).toBe(task.id);
  });

  it('links nodes and traverses both directions', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'A');
    const b = await mkTask(ws, 'B');
    await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    expect((await svc.outgoing(ws, a, 'depends_on'))[0]!.to).toBe(b);
    expect((await svc.incoming(ws, b, 'depends_on'))[0]!.from).toBe(a);
  });

  it('computes impact across a dependency chain', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'A');
    const b = await mkTask(ws, 'B');
    const c = await mkTask(ws, 'C');
    await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    await svc.linkNodes({ workspaceId: ws, from: b, to: c, type: 'depends_on' });
    const r = await svc.impact(ws, b);
    expect(r.upstream).toEqual([c]); // b needs c
    expect(r.downstream).toEqual([a]); // a needs b
    expect(r.cycles).toEqual([]);
  });

  it('updates then soft-deletes a node', async () => {
    const ws = await newWorkspace();
    const id = await mkTask(ws, 'x');
    expect((await svc.updateNode(ws, id, { status: 'done' })).properties.status).toBe('done');
    await svc.deleteNode(ws, id);
    await expect(svc.getNode(ws, id)).rejects.toThrow(/not found/);
  });

  it('rejects an unknown edge type', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'a');
    const b = await mkTask(ws, 'b');
    await expect(
      svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'frobnicate' }),
    ).rejects.toThrow(/Unknown edge type/);
  });

  it('edgesByType returns only edges of the requested type (FR-006)', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'a');
    const b = await mkTask(ws, 'b');
    const c = await mkTask(ws, 'c');
    const dep = await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    await svc.linkNodes({ workspaceId: ws, from: b, to: c, type: 'blocks' });

    const got = await svc.edgesByType(ws, 'depends_on');
    expect(got.map((e) => e.id)).toEqual([dep.id]);
    expect(got[0]!.type).toBe('depends_on');
    expect(got[0]!.from).toBe(a);
    expect(got[0]!.to).toBe(b);
  });

  it('edgesByType excludes soft-deleted edges (FR-004)', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'a');
    const b = await mkTask(ws, 'b');
    const c = await mkTask(ws, 'c');
    const kept = await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    const removed = await svc.linkNodes({ workspaceId: ws, from: a, to: c, type: 'depends_on' });
    expect(await edges.softDelete(ws, removed.id)).toBe(true);

    const got = await svc.edgesByType(ws, 'depends_on');
    expect(got.map((e) => e.id)).toEqual([kept.id]);
  });

  it('edgesByType returns an empty array for an unmatched type', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'a');
    const b = await mkTask(ws, 'b');
    await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    expect(await svc.edgesByType(ws, 'mentions')).toEqual([]);
  });

  it('edgesByType throws ValidationFailedError for a blank type (FR-002)', async () => {
    const ws = await newWorkspace();
    await expect(svc.edgesByType(ws, '')).rejects.toThrow(ValidationFailedError);
    await expect(svc.edgesByType(ws, '   ')).rejects.toThrow(ValidationFailedError);
  });

  it('edgesByType trims surrounding whitespace before querying', async () => {
    const ws = await newWorkspace();
    const a = await mkTask(ws, 'a');
    const b = await mkTask(ws, 'b');
    const edge = await svc.linkNodes({ workspaceId: ws, from: a, to: b, type: 'depends_on' });
    expect((await svc.edgesByType(ws, '  depends_on  ')).map((e) => e.id)).toEqual([edge.id]);
  });

  // 056 US1 (FR-001/FR-002): created_by is persisted at create time from input and returned on read.
  it('persists createdBy at create time and returns it on read', async () => {
    const ws = await newWorkspace();
    const created = await svc.createNode({
      workspaceId: ws,
      type: 'Task',
      properties: { title: 'Owned' },
      createdBy: 'creator-account',
    });
    expect(created.createdBy).toBe('creator-account');
    const read = await svc.getNode(ws, created.id);
    expect(read.createdBy).toBe('creator-account');
  });

  it('leaves createdBy null when none is supplied (pre-existing/system nodes)', async () => {
    const ws = await newWorkspace();
    const created = await svc.createNode({ workspaceId: ws, type: 'Task', properties: { title: 'x' } });
    expect(created.createdBy).toBeNull();
    expect((await svc.getNode(ws, created.id)).createdBy).toBeNull();
  });

  // 056 US2 (FR-008/FR-011): grant edges via the edge port (createGrant/listGrants/revokeGrant).
  it('creates, lists, and revokes a grant edge through the edge port', async () => {
    const ws = await newWorkspace();
    const subject = await mkTask(ws, 'subject'); // a stand-in subject node
    const target = await mkTask(ws, 'target');
    const grant = await svc.createGrant({
      workspaceId: ws,
      subjectId: subject,
      targetId: target,
      properties: { level: 'write', grantor: 'A' },
    });
    expect(grant.type).toBe('granted_access');
    expect((await svc.listGrants(ws, target)).map((e) => e.id)).toEqual([grant.id]);

    expect(await svc.revokeGrant(ws, grant.id)).toBe(true);
    expect(await svc.listGrants(ws, target)).toEqual([]); // soft-deleted ⇒ not listed
  });
});
