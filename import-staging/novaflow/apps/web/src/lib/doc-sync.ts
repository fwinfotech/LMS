import type { DocState, StoredOp } from '@novaflow/api-client';
import { applyUpdate, captureUpdate, type CrdtDoc, createDoc, encodeState, text as yText, type Update, xml as yXml } from '@novaflow/crdt/browser';
import { type DocModel, readDocModel } from '@novaflow/rich-text';
import type * as Y from 'yjs';

/** The slice of NovaFlowClient a doc session needs; tests pass an in-memory fake. */
export interface DocTransport {
  loadDoc(docId: string): Promise<DocState>;
  commitOp(docId: string, op: string, clientId: string): Promise<StoredOp>;
  listOps(docId: string, since?: number): Promise<StoredOp[]>;
}

/** The slice a rich session additionally needs: the read-only historical-content endpoint. */
export interface RichDocTransport extends DocTransport {
  docAt(docId: string, version: number): Promise<DocState & { version: number }>;
}

// Exported base64 helpers so the rich session and tests share one codec.
export const docB64encode = b64encode;
export const docB64decode = b64decode;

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

/** Origin tag for remote ops applied via pull — so the local update handler skips re-committing them. */
const REMOTE_ORIGIN = Symbol('novaflow:remote');

/**
 * A collaborative RICH-text session over the REST op endpoints (053). The body lives in a
 * `Y.XmlFragment` ('body'), to which the WYSIWYG editor binds via y-prosemirror. Local edits the
 * editor produces fire the Yjs `update` event; the session captures those binary updates and commits
 * them (binary ops only — never a hand-built op, never a scalar back-channel: FR-005, FR-012). `pull`
 * applies remote ops with a REMOTE origin so they merge into the live fragment WITHOUT being
 * re-committed and without resetting the editor's in-progress edit (FR-010). Convergence is Yjs's
 * (INV-RICH-CONVERGENCE); the session just plumbs the updates through HTTP.
 */
export class RichDocSession {
  readonly doc: CrdtDoc = createDoc();
  private readonly fieldName: string;
  private throughSeq = 0;
  private started = false;
  private unbind: (() => void) | null = null;

  constructor(
    private readonly transport: RichDocTransport,
    private readonly docId: string,
    private readonly clientId: string,
    fieldName = 'body',
  ) {
    this.fieldName = fieldName;
  }

  /** The shared rich-text fragment the editor binds to. */
  fragment(): Y.XmlFragment {
    return yXml(this.doc, this.fieldName);
  }

  /** Reconstruct the current model (for non-editor render paths / tests). */
  model(): DocModel {
    return readDocModel(this.doc, this.fieldName);
  }

  /** Load server state; must be called before binding the editor. */
  async load(): Promise<DocModel> {
    const { state, throughSeq } = await this.transport.loadDoc(this.docId);
    if (state) applyUpdate(this.doc, b64decode(state));
    this.throughSeq = throughSeq;
    return this.model();
  }

  /**
   * Begin capturing local Yjs updates and committing them as ops. Idempotent. Remote updates applied
   * by `pull` carry the REMOTE origin and are skipped here, so a pull never echoes back as a commit.
   */
  start(onError?: (e: unknown) => void): void {
    if (this.started) return;
    this.started = true;
    const handler = (update: Update, origin: unknown): void => {
      if (origin === REMOTE_ORIGIN) return;
      void this.transport.commitOp(this.docId, b64encode(update), this.clientId).catch((e: unknown) => {
        if (onError) onError(e);
      });
    };
    this.doc.on('update', handler);
    this.unbind = () => this.doc.off('update', handler);
  }

  stop(): void {
    this.unbind?.();
    this.unbind = null;
    this.started = false;
  }

  /**
   * Apply remote ops committed since the last sync, merging them into the live fragment with the
   * REMOTE origin (so the local in-progress edit is preserved and not re-committed). Returns the
   * merged model.
   */
  async pull(): Promise<DocModel> {
    const ops = await this.transport.listOps(this.docId, this.throughSeq);
    for (const op of ops) {
      applyUpdate(this.doc, b64decode(op.op), REMOTE_ORIGIN);
      this.throughSeq = Math.max(this.throughSeq, op.serverSeq);
    }
    return this.model();
  }

  /**
   * Read-only historical preview (US2, FR-014/FR-015): reconstruct the doc as of `version` from the
   * `at/:version` endpoint in a THROWAWAY doc. Appends nothing, mutates nothing — strictly read-only.
   */
  async previewAt(version: number): Promise<DocModel> {
    const { state } = await this.transport.docAt(this.docId, version);
    const tmp = createDoc();
    if (state) applyUpdate(tmp, b64decode(state));
    return readDocModel(tmp, this.fieldName);
  }
}
