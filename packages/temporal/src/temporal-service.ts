import {
  applyUpdate,
  captureUpdate,
  type CrdtDoc,
  createDoc,
  list,
  type OpLogStore,
  type StoredOp,
  text,
} from '@novaflow/crdt';

import { type ArrayDiff, diffArray, diffText, type TextDiff } from './diff';

export interface HistoryEntry {
  serverSeq: number;
  lamport: number;
  clientId: string;
  created: string;
}

/**
 * Temporal graph / time-travel (PRD §7). Reconstructs document state as-of a version or
 * timestamp from the append-only op log (+ snapshots), diffs versions, and restores prior
 * state as a NEW op — never a destructive overwrite.
 */
export class TemporalService {
  constructor(private readonly store: OpLogStore) {}

  async history(docId: string): Promise<HistoryEntry[]> {
    const ops = await this.store.listOps(docId, 0);
    return ops.map((o) => ({
      serverSeq: o.serverSeq,
      lamport: o.lamport,
      clientId: o.clientId,
      created: o.created,
    }));
  }

  /** State after applying every op with server_seq <= version. */
  async asOfVersion(docId: string, version: number): Promise<CrdtDoc> {
    const doc = createDoc();
    const snap = await this.store.latestSnapshot(docId);
    let since = 0;
    if (snap && snap.version <= version) {
      applyUpdate(doc, snap.state);
      since = snap.version;
    }
    const ops = (await this.store.listOps(docId, since)).filter((o) => o.serverSeq <= version);
    for (const op of ops) applyUpdate(doc, op.op);
    return doc;
  }

  async asOfTimestamp(docId: string, isoTimestamp: string): Promise<CrdtDoc> {
    const ops = await this.store.listOps(docId, 0);
    const version = ops
      .filter((o) => o.created <= isoTimestamp)
      .reduce((max, o) => Math.max(max, o.serverSeq), 0);
    return this.asOfVersion(docId, version);
  }

  async diffTextDoc(
    docId: string,
    fromVersion: number,
    toVersion: number,
    name = 'content',
  ): Promise<TextDiff> {
    const before = text(await this.asOfVersion(docId, fromVersion), name).toString();
    const after = text(await this.asOfVersion(docId, toVersion), name).toString();
    return diffText(before, after);
  }

  async diffListDoc<T>(
    docId: string,
    name: string,
    fromVersion: number,
    toVersion: number,
  ): Promise<ArrayDiff<T>> {
    const before = list<T>(await this.asOfVersion(docId, fromVersion), name).toArray();
    const after = list<T>(await this.asOfVersion(docId, toVersion), name).toArray();
    return diffArray(before, after);
  }

  /**
   * Restore the doc's text to a prior version by appending a NEW op that re-creates that
   * state (auditable, reversible) — history is never rewritten. Returns null if no change.
   */
  async restoreText(
    workspaceId: string,
    docId: string,
    version: number,
    clientId: string,
    name = 'content',
  ): Promise<StoredOp | null> {
    const oldText = text(await this.asOfVersion(docId, version), name).toString();
    const current = createDoc();
    for (const op of await this.store.listOps(docId, 0)) applyUpdate(current, op.op);

    const update = captureUpdate(current, () => {
      const t = text(current, name);
      t.delete(0, t.length);
      if (oldText.length > 0) t.insert(0, oldText);
    });
    if (update.length === 0) return null;
    return this.store.append({ workspaceId, docId, op: update, clientId });
  }
}
