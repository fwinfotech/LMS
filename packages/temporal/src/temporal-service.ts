import {
  applyUpdate,
  captureUpdate,
  type CrdtDoc,
  createDoc,
  list,
  type OpLogStore,
  type StoredOp,
  text,
  xml,
} from '@repo/crdt';
import type { Queryable } from '@repo/novaflow-database';
import * as Y from 'yjs';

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

  async history(docId: string, workspaceId?: string): Promise<HistoryEntry[]> {
    const ops = await this.store.listOps(docId, 0, workspaceId);
    return ops.map((o) => ({
      serverSeq: o.serverSeq,
      lamport: o.lamport,
      clientId: o.clientId,
      created: o.created,
    }));
  }

  /**
   * State after applying every op with server_seq <= version. When `workspaceId` is supplied the
   * reconstruction is workspace-scoped (Constitution II): a cross-workspace docId yields an empty doc.
   */
  async asOfVersion(docId: string, version: number, workspaceId?: string): Promise<CrdtDoc> {
    const doc = createDoc();
    const snap = await this.store.latestSnapshot(docId, workspaceId);
    let since = 0;
    if (snap && snap.version <= version) {
      applyUpdate(doc, snap.state);
      since = snap.version;
    }
    const ops = (await this.store.listOps(docId, since, workspaceId)).filter(
      (o) => o.serverSeq <= version,
    );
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

  /**
   * Structure-preserving restore (053, FR-018). Reconstructs the FULL prior state of a document —
   * both the plain `content` Y.Text and the rich `body` Y.XmlFragment — and appends it as exactly ONE
   * new op that makes the current doc equal the prior version. Non-destructive: prior history stays
   * intact and the restore is itself a reversible op; history is never rewritten (Constitution V).
   * Returns null if the doc already equals the target version (no-op).
   */
  async restoreDoc(
    workspaceId: string,
    docId: string,
    version: number,
    clientId: string,
    opts: { textName?: string; bodyName?: string; executor?: Queryable } = {},
  ): Promise<StoredOp | null> {
    const textName = opts.textName ?? 'content';
    const bodyName = opts.bodyName ?? 'body';

    const old = await this.asOfVersion(docId, version, workspaceId);
    const oldText = text(old, textName).toString();
    const oldBody = xml(old, bodyName);

    const current = createDoc();
    for (const op of await this.store.listOps(docId, 0, workspaceId)) applyUpdate(current, op.op);

    const update = captureUpdate(current, () => {
      // Restore plain text.
      const t = text(current, textName);
      t.delete(0, t.length);
      if (oldText.length > 0) t.insert(0, oldText);

      // Restore the rich body by replacing the live fragment's children with deep clones of the
      // prior version's XML nodes (a Yjs type can only live in one doc, so we clone). Nodes are
      // attached to the live parent BEFORE being populated — Yjs drops writes to detached types.
      const liveBody = xml(current, bodyName);
      if (liveBody.length > 0) liveBody.delete(0, liveBody.length);
      for (const node of oldBody.toArray()) cloneXmlInto(liveBody, node as Y.XmlElement | Y.XmlText);
    });

    if (update.length === 0) return null;
    // The restore is computed from prior COMMITTED ops; only the new op's INSERT must share the
    // caller's transaction so the restore and its audit append are atomic (042 FR-008).
    return this.store.append({ workspaceId, docId, op: update, clientId }, opts.executor);
  }
}

/** Deep-clone an XML node into `parent` (attach-then-populate so Yjs persists every write). */
function cloneXmlInto(parent: Y.XmlFragment | Y.XmlElement, node: Y.XmlElement | Y.XmlText): void {
  if (node instanceof Y.XmlText) {
    const t = new Y.XmlText();
    parent.insert(parent.length, [t]);
    const delta = node.toDelta() as Array<{ insert?: unknown; attributes?: Record<string, unknown> }>;
    for (const d of delta) {
      if (typeof d.insert === 'string') t.insert(t.length, d.insert, d.attributes ?? {});
    }
    return;
  }
  const el = new Y.XmlElement(node.nodeName);
  parent.insert(parent.length, [el]);
  for (const [k, v] of Object.entries(node.getAttributes())) {
    if (typeof v === 'string') el.setAttribute(k, v);
  }
  for (const child of node.toArray()) cloneXmlInto(el, child as Y.XmlElement | Y.XmlText);
}
