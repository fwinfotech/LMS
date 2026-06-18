import type { DocState, StoredOp } from '@novaflow/api-client';
import { applyUpdate, captureUpdate, createDoc, encodeState, text as yText, type Update } from '@novaflow/crdt/browser';

/** The slice of NovaFlowClient a doc session needs; tests pass an in-memory fake. */
export interface DocTransport {
  loadDoc(docId: string): Promise<DocState>;
  commitOp(docId: string, op: string, clientId: string): Promise<StoredOp>;
  listOps(docId: string, since?: number): Promise<StoredOp[]>;
}

// Browser-safe base64 (gotchas.md: no Buffer on the frontend — use btoa/atob).
function b64encode(u: Update): string {
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
}
function b64decode(s: string): Update {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Minimal prefix/suffix diff: turn a whole-text replace into one delete + one insert on the Y.Text. */
export function applyTextDiff(yt: ReturnType<typeof yText>, oldStr: string, newStr: string): void {
  if (oldStr === newStr) return;
  const minLen = Math.min(oldStr.length, newStr.length);
  let start = 0;
  while (start < minLen && oldStr[start] === newStr[start]) start += 1;
  let endOld = oldStr.length;
  let endNew = newStr.length;
  while (endOld > start && endNew > start && oldStr[endOld - 1] === newStr[endNew - 1]) {
    endOld -= 1;
    endNew -= 1;
  }
  const delCount = endOld - start;
  if (delCount > 0) yt.delete(start, delCount);
  const insert = newStr.slice(start, endNew);
  if (insert) yt.insert(start, insert);
}

/**
 * A collaborative text-document session over the REST op endpoints. Wraps a Yjs doc (browser-safe
 * crdt entry): load = decode the server state; setText = diff→Yjs ops→commit; pull = apply ops since
 * last seen. Two sessions exchanging ops converge to the same text (CONVERGENCE) — Yjs guarantees it;
 * this session just plumbs the binary updates through HTTP.
 */
export class DocSession {
  private readonly doc = createDoc();
  private readonly fieldName: string;
  private throughSeq = 0;

  constructor(
    private readonly transport: DocTransport,
    private readonly docId: string,
    private readonly clientId: string,
    fieldName = 'content',
  ) {
    this.fieldName = fieldName;
  }

  text(): string {
    return yText(this.doc, this.fieldName).toString();
  }

  async load(): Promise<string> {
    const { state, throughSeq } = await this.transport.loadDoc(this.docId);
    if (state) applyUpdate(this.doc, b64decode(state));
    this.throughSeq = throughSeq;
    return this.text();
  }

  /** Replace the whole text (textarea binding); commits a single minimal update if anything changed. */
  async setText(next: string): Promise<void> {
    const yt = yText(this.doc, this.fieldName);
    const current = yt.toString();
    const update = captureUpdate(this.doc, () => applyTextDiff(yt, current, next));
    if (update.length === 0) return;
    // Commit, but DON'T advance throughSeq: an earlier concurrent op may still be unpulled. The
    // local op is already applied to our doc; the next pull re-applies it idempotently (Yjs) and
    // advances throughSeq correctly — so we never skip an op committed before ours.
    await this.transport.commitOp(this.docId, b64encode(update), this.clientId);
  }

  /** Apply remote ops committed since we last synced; returns the merged text. */
  async pull(): Promise<string> {
    const ops = await this.transport.listOps(this.docId, this.throughSeq);
    for (const op of ops) {
      applyUpdate(this.doc, b64decode(op.op));
      this.throughSeq = Math.max(this.throughSeq, op.serverSeq);
    }
    return this.text();
  }

  /** Full encoded state (for snapshotting/debug). */
  encoded(): string {
    return b64encode(encodeState(this.doc));
  }
}
