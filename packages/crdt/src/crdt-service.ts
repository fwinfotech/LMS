import type { Queryable } from '@repo/novaflow-database';

import type { AppendOpInput, OpLogStore, Snapshot, StoredOp } from './op-log';
import { applyUpdate, type CrdtDoc, createDoc, encodeState } from './yjs-adapter';

export interface CrdtServiceDeps {
  store: OpLogStore;
  /** Snapshot every N committed ops (0 = manual snapshots only). */
  snapshotEvery?: number;
}

export interface LoadedDoc {
  doc: CrdtDoc;
  /** Highest server_seq incorporated into `doc`. */
  throughSeq: number;
}

/**
 * Loads, commits, and snapshots collaborative documents. Load is the GC/compaction path:
 * latest snapshot + ops-since, so a long-lived doc loads fast without replaying full history
 * (PRD §11 acceptance), while the server op log stays append-only for time-travel.
 */
export class CrdtService {
  private readonly store: OpLogStore;
  private readonly snapshotEvery: number;

  constructor(deps: CrdtServiceDeps) {
    this.store = deps.store;
    this.snapshotEvery = deps.snapshotEvery ?? 0;
  }

  /**
   * Reconstruct a doc. When `workspaceId` is supplied the load is workspace-scoped: ops and snapshots
   * from another workspace are invisible, so a guessed cross-workspace docId loads as an empty doc
   * (Constitution II, INV-WORKSPACE-ISOLATION). Omitting it keeps the original unscoped behavior.
   */
  async load(docId: string, workspaceId?: string): Promise<LoadedDoc> {
    const doc = createDoc();
    const snap = await this.store.latestSnapshot(docId, workspaceId);
    let sinceSeq = 0;
    if (snap) {
      applyUpdate(doc, snap.state);
      sinceSeq = snap.version;
    }
    const ops = await this.store.listOps(docId, sinceSeq, workspaceId);
    for (const op of ops) applyUpdate(doc, op.op);
    const last = ops[ops.length - 1];
    return { doc, throughSeq: last ? last.serverSeq : sinceSeq };
  }

  /**
   * Append one op. An optional transaction {@link Queryable} executor (042 FR-008) runs the op insert
   * inside the caller's transaction so a doc op-commit and its audit append are atomic. The periodic
   * snapshot (a derived read-side optimization, not provenance) is skipped while a caller transaction
   * is active so it cannot fail and roll back the committed op; it resumes on the next pool-path commit.
   */
  async commit(input: AppendOpInput, executor?: Queryable): Promise<StoredOp> {
    const stored = await this.store.append(input, executor);
    if (!executor && this.snapshotEvery > 0 && stored.serverSeq % this.snapshotEvery === 0) {
      await this.snapshot(input.workspaceId, input.docId);
    }
    return stored;
  }

  async snapshot(workspaceId: string, docId: string): Promise<Snapshot> {
    const { doc, throughSeq } = await this.load(docId);
    const snapshot: Snapshot = { docId, version: throughSeq, state: encodeState(doc) };
    await this.store.saveSnapshot(workspaceId, snapshot);
    return snapshot;
  }
}
