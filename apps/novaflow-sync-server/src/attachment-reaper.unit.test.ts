import { fixedClock } from '@repo/novaflow-shared-kernel';
import { MemoryStorageAdapter } from '@repo/storage';
import { describe, expect, it } from 'vitest';

import { runReaperOnce } from './attachment-reaper';

/**
 * Reaper unit test (T042, FR-017, SC-005): a pending attachment older than the upload TTL is selected,
 * soft-deleted, and its object deleted; ready or fresh-pending attachments are untouched. The pool is
 * faked to return the rows the partial-index query would yield + record the soft-deletes.
 */

interface NodeRow {
  id: string;
  workspace_id: string;
  status: string;
  created: number; // epoch ms
  storage_key: string;
  deleted: boolean;
}

function fakePool(nodes: NodeRow[]) {
  const exec = (sql: string, params: unknown[]) => {
    if (/SELECT id, workspace_id/i.test(sql)) {
      const cutoff = new Date(params[0] as string).getTime();
      const rows = nodes
        .filter((n) => n.status === 'pending' && !n.deleted && n.created < cutoff)
        .sort((a, b) => a.created - b.created)
        .map((n) => ({ id: n.id, workspace_id: n.workspace_id, storage_key: n.storage_key }));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
    if (/UPDATE nodes SET/i.test(sql)) {
      const node = nodes.find((n) => n.workspace_id === params[0] && n.id === params[1]);
      if (node) {
        node.deleted = true;
        node.status = 'removed';
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  };
  const client = { query: exec, release: () => undefined };
  return { query: exec, connect: () => Promise.resolve(client) } as never;
}

const NOW = new Date('2026-06-20T01:00:00Z');
const minutesAgo = (m: number) => NOW.getTime() - m * 60_000;

describe('attachment reaper (T042)', () => {
  it('reaps a pending attachment older than the TTL and deletes its object', async () => {
    const nodes: NodeRow[] = [
      { id: 'old', workspace_id: 'ws1', status: 'pending', created: minutesAgo(60), storage_key: 'attachments/ws1/old', deleted: false },
    ];
    const storage = new MemoryStorageAdapter();
    storage.putObjectDirect('attachments/ws1/old', new Uint8Array([1]), 'text/plain');

    const reaped = await runReaperOnce({
      pool: fakePool(nodes),
      storage,
      uploadTtlSec: 15 * 60,
      clock: fixedClock(NOW),
    });

    expect(reaped).toBe(1);
    expect(nodes[0]!.deleted).toBe(true);
    expect(storage.has('attachments/ws1/old')).toBe(false);
  });

  it('leaves a fresh pending and a ready attachment untouched', async () => {
    const nodes: NodeRow[] = [
      { id: 'fresh', workspace_id: 'ws1', status: 'pending', created: minutesAgo(2), storage_key: 'attachments/ws1/fresh', deleted: false },
      { id: 'ready', workspace_id: 'ws1', status: 'ready', created: minutesAgo(120), storage_key: 'attachments/ws1/ready', deleted: false },
    ];
    const storage = new MemoryStorageAdapter();
    storage.putObjectDirect('attachments/ws1/fresh', new Uint8Array([1]), 'text/plain');
    storage.putObjectDirect('attachments/ws1/ready', new Uint8Array([2]), 'text/plain');

    const reaped = await runReaperOnce({
      pool: fakePool(nodes),
      storage,
      uploadTtlSec: 15 * 60,
      clock: fixedClock(NOW),
    });

    expect(reaped).toBe(0);
    expect(nodes.find((n) => n.id === 'fresh')!.deleted).toBe(false);
    expect(nodes.find((n) => n.id === 'ready')!.deleted).toBe(false);
    expect(storage.has('attachments/ws1/fresh')).toBe(true);
    expect(storage.has('attachments/ws1/ready')).toBe(true);
  });
});
