import type { GraphNode } from '@novaflow/graph-core';
import { PolicyService, type Principal } from '@novaflow/permissions';
import { fixedClock } from '@novaflow/shared-kernel';
import { loadStorageConfig, MemoryStorageAdapter } from '@novaflow/storage';
import { beforeEach, describe, expect, it } from 'vitest';

import { AttachmentsService } from './attachments-service';

/**
 * Service unit tests against the MemoryStorageAdapter + an in-memory fake graph/audit/pool — no DB.
 * Covers US1 presign/finalize, US2 download, US3 list/remove (T020, T032, T041).
 */

interface Edge {
  id: string;
  workspaceId: string;
  from: string;
  to: string;
  type: string;
  deleted: string | null;
}

let nodeSeq = 0;
let edgeSeq = 0;

/** A tiny in-memory graph implementing the surface AttachmentsService uses. */
class FakeGraph {
  nodes = new Map<string, GraphNode>();
  edges: Edge[] = [];

  createNode(input: { id?: string; workspaceId: string; type: string; properties: Record<string, unknown>; createdBy?: string }) {
    // Always advance the sequence so `created` is strictly monotonic per node — even when the caller
    // supplies an id (attachments do), so list ordering is deterministic in the test.
    nodeSeq += 1;
    const id = input.id ?? `n${nodeSeq}`;
    const node: GraphNode = {
      id,
      workspaceId: input.workspaceId,
      type: input.type,
      properties: { ...input.properties },
      createdBy: input.createdBy ?? null,
      created: new Date(Date.UTC(2026, 0, 1) + nodeSeq * 1000).toISOString(),
      updated: new Date().toISOString(),
      deleted: null,
    };
    this.nodes.set(id, node);
    return Promise.resolve(node);
  }

  getNode(workspaceId: string, id: string) {
    const node = this.nodes.get(id);
    if (!node || node.workspaceId !== workspaceId || node.deleted) {
      return Promise.reject(new (class extends Error { code = 'NOT_FOUND'; })(`Node ${id} not found`));
    }
    return Promise.resolve(node);
  }

  updateNode(workspaceId: string, id: string, patch: Record<string, unknown>) {
    const node = this.nodes.get(id);
    if (!node || node.workspaceId !== workspaceId) return Promise.reject(new Error('not found'));
    node.properties = { ...node.properties, ...patch };
    return Promise.resolve(node);
  }

  deleteNode(workspaceId: string, id: string) {
    const node = this.nodes.get(id);
    if (node && node.workspaceId === workspaceId) node.deleted = new Date().toISOString();
    return Promise.resolve();
  }

  outgoing(workspaceId: string, from: string, type?: string) {
    return Promise.resolve(
      this.edges.filter((e) => e.workspaceId === workspaceId && e.from === from && !e.deleted && (!type || e.type === type)),
    );
  }

  incoming(workspaceId: string, to: string, type?: string) {
    return Promise.resolve(
      this.edges.filter((e) => e.workspaceId === workspaceId && e.to === to && !e.deleted && (!type || e.type === type)),
    );
  }
}

/** A fake pool whose connect() returns a client that records edge inserts + soft-deletes. */
function fakePool(graph: FakeGraph) {
  const exec = (sql: string, params: unknown[]) => {
    if (/INSERT INTO edges/i.test(sql)) {
      graph.edges.push({
        id: `e${(edgeSeq += 1)}`,
        workspaceId: params[0] as string,
        from: params[1] as string,
        to: params[2] as string,
        type: 'attached_to',
        deleted: null,
      });
    } else if (/UPDATE edges SET deleted/i.test(sql)) {
      const edge = graph.edges.find((e) => e.workspaceId === params[0] && e.id === params[1]);
      if (edge) edge.deleted = new Date().toISOString();
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  };
  const client = { query: exec, release: () => undefined };
  return {
    query: exec,
    connect: () => Promise.resolve(client),
  } as never;
}

const fakeAudit = () => {
  const entries: Array<{ action: string; target: string | null }> = [];
  return {
    port: {
      append: (_c: unknown, input: { action: string; target?: string | null }) => {
        entries.push({ action: input.action, target: input.target ?? null });
        return Promise.resolve({} as never);
      },
    } as never,
    entries,
  };
};

const member: Principal = { accountId: 'u1', workspaceId: 'ws1', role: 'member' };
const guest: Principal = { accountId: 'g1', workspaceId: 'ws1', role: 'guest' };

function setup() {
  const graph = new FakeGraph();
  const storage = new MemoryStorageAdapter();
  const audit = fakeAudit();
  const config = loadStorageConfig({ STORAGE_MAX_FILE_SIZE: '1000' });
  const service = new AttachmentsService({
    pool: fakePool(graph),
    graph: graph as never,
    storage,
    audit: audit.port,
    policy: new PolicyService(),
    config,
    clock: fixedClock(new Date('2026-06-20T00:00:00Z')),
  });
  return { graph, storage, audit, service, config };
}

async function makeTarget(graph: FakeGraph, owner = 'u1'): Promise<string> {
  const t = await graph.createNode({ workspaceId: 'ws1', type: 'Task', properties: { title: 'T' }, createdBy: owner });
  return t.id;
}

describe('AttachmentsService.presign (US1)', () => {
  beforeEach(() => {
    nodeSeq = 0;
    edgeSeq = 0;
  });

  it('creates a pending node + one attached_to edge and returns a single-key URL (Acc 1)', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const res = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    expect(res.status).toBe('pending');
    expect(res.uploadUrl).toContain('mem://upload/');
    const node = graph.nodes.get(res.attachmentId)!;
    expect(node.properties['status']).toBe('pending');
    expect(node.properties['uploadedBy']).toBe('u1');
    const edges = graph.edges.filter((e) => e.from === res.attachmentId && e.type === 'attached_to' && !e.deleted);
    expect(edges).toHaveLength(1);
    expect(edges[0]!.to).toBe(target);
  });

  it('refuses an oversized declared size, creating no node (FR-007)', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const before = graph.nodes.size;
    await expect(service.presign(member, target, 'big', 'text/plain', 5000)).rejects.toMatchObject({
      code: 'QUOTA_EXCEEDED',
    });
    expect(graph.nodes.size).toBe(before);
  });

  it('refuses a disallowed content type, creating no node (FR-007)', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const before = graph.nodes.size;
    await expect(service.presign(member, target, 'evil.exe', 'application/x-msdownload', 10)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(graph.nodes.size).toBe(before);
  });

  it('rejects a guest, creating no node (Acc 5)', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const before = graph.nodes.size;
    await expect(service.presign(guest, target, 'a.txt', 'text/plain', 10)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(graph.nodes.size).toBe(before);
  });
});

describe('AttachmentsService.finalize (US1)', () => {
  beforeEach(() => {
    nodeSeq = 0;
    edgeSeq = 0;
  });

  it('verifies head, re-checks size/type, flips to ready, records storedSize+checksum (Acc 3)', async () => {
    const { graph, storage, service, audit } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1, 2, 3]), 'text/plain');
    const fin = await service.finalize(member, pre.attachmentId);
    expect(fin.status).toBe('ready');
    expect(fin.storedSize).toBe(3);
    expect(fin.checksum).toBeTruthy();
    expect(audit.entries.some((e) => e.action === 'attachment.finalized')).toBe(true);
  });

  it('refuses finalize when no bytes were uploaded and never marks ready', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    await expect(service.finalize(member, pre.attachmentId)).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
    });
    expect(graph.nodes.get(pre.attachmentId)!.properties['status']).toBe('pending');
  });

  it('refuses finalize on a declared/actual size mismatch (edge case)', async () => {
    const { graph, storage, service, config } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    // Place an oversized object directly under the key (simulating a larger upload than the cap).
    storage.putObjectDirect(pre.storageKey, new Uint8Array(config.maxFileSize + 1), 'text/plain');
    await expect(service.finalize(member, pre.attachmentId)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect(graph.nodes.get(pre.attachmentId)!.properties['status']).toBe('pending');
  });

  it('is idempotent on an already-ready attachment (FR-009)', async () => {
    const { graph, storage, service, audit } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1]), 'text/plain');
    await service.finalize(member, pre.attachmentId);
    await service.finalize(member, pre.attachmentId);
    const finalizedCount = audit.entries.filter((e) => e.action === 'attachment.finalized').length;
    expect(finalizedCount).toBe(1);
  });
});

describe('AttachmentsService.downloadUrl (US2)', () => {
  beforeEach(() => {
    nodeSeq = 0;
    edgeSeq = 0;
  });

  it('returns a single-object URL + expiry for a ready attachment and audits download.issued', async () => {
    const { graph, storage, service, audit } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1]), 'text/plain');
    await service.finalize(member, pre.attachmentId);
    const dl = await service.downloadUrl(member, pre.attachmentId);
    expect(dl.url).toContain('mem://download/');
    expect(dl.expiresAt).toBeGreaterThan(0);
    expect(audit.entries.some((e) => e.action === 'download.issued')).toBe(true);
  });

  it('refuses a pending attachment with a distinct code (FR-011)', async () => {
    const { graph, service } = setup();
    const target = await makeTarget(graph);
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    await expect(service.downloadUrl(member, pre.attachmentId)).rejects.toMatchObject({
      code: 'INVALID_STATE_TRANSITION',
    });
  });

  it('refuses when the principal cannot read the linked entity (FR-011)', async () => {
    const { graph, storage, service } = setup();
    const target = await makeTarget(graph, 'u1');
    const pre = await service.presign(member, target, 'a.txt', 'text/plain', 10);
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1]), 'text/plain');
    await service.finalize(member, pre.attachmentId);
    await expect(service.downloadUrl(guest, pre.attachmentId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('AttachmentsService.list + remove (US3)', () => {
  beforeEach(() => {
    nodeSeq = 0;
    edgeSeq = 0;
  });

  const attachReady = async (
    service: AttachmentsService,
    storage: MemoryStorageAdapter,
    target: string,
    name: string,
  ) => {
    const pre = await service.presign(member, target, name, 'text/plain', 5);
    storage.putBytes(pre.uploadUrl, pre.storageKey, new Uint8Array([1]), 'text/plain');
    await service.finalize(member, pre.attachmentId);
    return pre.attachmentId;
  };

  it('list returns only ready attachments, newest first, excluding pending/removed (FR-012)', async () => {
    const { graph, storage, service } = setup();
    const target = await makeTarget(graph);
    const a1 = await attachReady(service, storage, target, 'first');
    const a2 = await attachReady(service, storage, target, 'second');
    // A pending one is excluded.
    await service.presign(member, target, 'pending', 'text/plain', 5);
    const list = await service.list(member, target);
    expect(list.map((a) => a.id)).toEqual([a2, a1]); // newest first
    expect(list.every((a) => a.status === 'ready')).toBe(true);
  });

  it('remove detaches the edge, soft-deletes the node, deletes the object, audits (FR-013)', async () => {
    const { graph, storage, service, audit } = setup();
    const target = await makeTarget(graph);
    const a = await attachReady(service, storage, target, 'doomed');
    const key = (graph.nodes.get(a)!.properties as { storageKey: string }).storageKey;
    expect(storage.has(key)).toBe(true);
    await service.remove(member, a);
    expect(graph.nodes.get(a)!.deleted).not.toBeNull();
    expect(graph.edges.filter((e) => e.from === a && !e.deleted)).toHaveLength(0);
    expect(storage.has(key)).toBe(false);
    expect(audit.entries.some((e) => e.action === 'attachment.removed')).toBe(true);
  });

  it('remove succeeds even when the object is already gone (edge case)', async () => {
    const { graph, storage, service } = setup();
    const target = await makeTarget(graph);
    const a = await attachReady(service, storage, target, 'doomed');
    const key = (graph.nodes.get(a)!.properties as { storageKey: string }).storageKey;
    await storage.deleteObject(key); // bytes already gone
    await expect(service.remove(member, a)).resolves.toBeUndefined();
    expect(graph.nodes.get(a)!.deleted).not.toBeNull();
  });

  it('a non-owner member cannot remove another member attachment (FR-013)', async () => {
    const { graph, storage, service } = setup();
    const target = await makeTarget(graph);
    const a = await attachReady(service, storage, target, 'mine');
    const other: Principal = { accountId: 'u2', workspaceId: 'ws1', role: 'member' };
    await expect(service.remove(other, a)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(graph.nodes.get(a)!.deleted).toBeNull();
  });
});
