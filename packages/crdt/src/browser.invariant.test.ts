import { describe, expect, it } from 'vitest';

import * as browser from './browser';
import {
  type AppendOpInput,
  captureUpdate,
  CrdtService,
  createDoc,
  type OpLogStore,
  type Snapshot,
  type StoredOp,
  text,
} from './browser';

/**
 * BROWSER-SAFE (frontend constitution Art. 5): the `@novaflow/crdt/browser` entry reconstructs a
 * document from ops identically to the server entry, while exposing NONE of the pg-backed surface —
 * so web/RN bundles get the full CRDT engine without a node-only dependency reaching the browser.
 */

class MemoryOpLogStore implements OpLogStore {
  private ops: StoredOp[] = [];
  private snap: Snapshot | null = null;
  private seq = 0;

  append(input: AppendOpInput): Promise<StoredOp> {
    this.seq += 1;
    const stored: StoredOp = { serverSeq: this.seq, docId: input.docId, op: input.op, lamport: this.seq, clientId: input.clientId, created: '2026-01-01T00:00:00.000Z' };
    this.ops.push(stored);
    return Promise.resolve(stored);
  }

  listOps(docId: string, since = 0): Promise<StoredOp[]> {
    return Promise.resolve(this.ops.filter((o) => o.docId === docId && o.serverSeq > since));
  }

  latestSnapshot(docId: string): Promise<Snapshot | null> {
    return Promise.resolve(this.snap && this.snap.docId === docId ? this.snap : null);
  }

  saveSnapshot(_workspaceId: string, snapshot: Snapshot): Promise<void> {
    this.snap = snapshot;
    return Promise.resolve();
  }
}

describe('INVARIANT BROWSER-SAFE', () => {
  it('does not expose the pg-backed PgOpLogStore on the browser surface', () => {
    expect((browser as Record<string, unknown>)['PgOpLogStore']).toBeUndefined();
  });

  it('reconstructs a doc from two clients\' offline ops, deterministically', async () => {
    // Two clients edit independently (offline), producing binary Yjs updates.
    const a = createDoc();
    const opA = captureUpdate(a, () => text(a).insert(0, 'Hello '));
    const b = createDoc();
    const opB = captureUpdate(b, () => text(b).insert(0, 'World'));

    const svc = new CrdtService({ store: new MemoryOpLogStore() });
    await svc.commit({ workspaceId: 'w', docId: 'd1', op: opA, clientId: 'alice' });
    await svc.commit({ workspaceId: 'w', docId: 'd1', op: opB, clientId: 'bob' });

    const first = await svc.load('d1');
    const second = await svc.load('d1');
    const t1 = text(first.doc).toString();
    const t2 = text(second.doc).toString();

    // Union of both edits, and reconstruction is deterministic (load == load).
    expect(t1).toContain('Hello ');
    expect(t1).toContain('World');
    expect(t1).toBe(t2);
    expect(first.throughSeq).toBe(2);
  });
});
