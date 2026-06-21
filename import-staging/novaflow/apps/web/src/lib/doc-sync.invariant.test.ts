import type { DocState, StoredOp } from '@novaflow/api-client';
import { applyUpdate, captureUpdate, createDoc, encodeState, text as yText, type Update, xml as yXml } from '@novaflow/crdt/browser';
import { renderHtml } from '@novaflow/rich-text';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { applyTextDiff, DocSession, type DocTransport, RichDocSession, type RichDocTransport } from './doc-sync';

/**
 * CONVERGENCE (frontend constitution Art. 5): two doc sessions editing the same document and
 * exchanging ops over the REST endpoints converge to the SAME text — including concurrent offline
 * edits. Yjs guarantees convergence; DocSession just plumbs the binary updates through HTTP, and this
 * proves the plumbing (diff → ops → commit → pull → apply) preserves it.
 */
const dec = (s: string): Update => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};
const enc = (u: Update): string => {
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};

function makeDocServer(): DocTransport {
  const ops: StoredOp[] = [];
  let seq = 0;
  return {
    loadDoc(docId) {
      const d = createDoc();
      for (const o of ops) applyUpdate(d, dec(o.op));
      const last = ops[ops.length - 1];
      return Promise.resolve({ docId, state: enc(encodeState(d)), throughSeq: last ? last.serverSeq : 0 });
    },
    commitOp(_docId, op, clientId) {
      seq += 1;
      const stored: StoredOp = { serverSeq: seq, lamport: seq, clientId, op };
      ops.push(stored);
      return Promise.resolve(stored);
    },
    listOps(_docId, since = 0) {
      return Promise.resolve(ops.filter((o) => o.serverSeq > since));
    },
  };
}

describe('INVARIANT CONVERGENCE (doc editor)', () => {
  it('two sessions converge after concurrent edits', async () => {
    const server = makeDocServer();
    const A = new DocSession(server, 'd1', 'alice');
    const B = new DocSession(server, 'd1', 'bob');
    await A.load();
    await B.load();

    await A.setText('Hello'); // alice types from empty
    await B.setText('World'); // bob types from empty, concurrently (hasn't pulled)

    await A.pull();
    await B.pull();

    expect(A.text()).toBe(B.text()); // converged
    expect(A.text()).toContain('Hello');
    expect(A.text()).toContain('World');
  });

  it('sequential edits accumulate and a fresh session loads them', async () => {
    const server = makeDocServer();
    const A = new DocSession(server, 'd1', 'alice');
    await A.load();
    await A.setText('Hello');
    await A.setText('Hello World'); // diff inserts " World"
    expect(A.text()).toBe('Hello World');

    const B = new DocSession(server, 'd1', 'bob');
    expect(await B.load()).toBe('Hello World');
  });

  it('applyTextDiff handles insert, delete, and replace', () => {
    const yt = yText(createDoc());
    applyTextDiff(yt, '', 'Hello');
    expect(yt.toString()).toBe('Hello');
    applyTextDiff(yt, 'Hello', 'Help'); // delete "lo", insert "p"
    expect(yt.toString()).toBe('Help');
    applyTextDiff(yt, 'Help', 'Yelp'); // replace prefix
    expect(yt.toString()).toBe('Yelp');
    applyTextDiff(yt, 'Yelp', ''); // clear
    expect(yt.toString()).toBe('');
  });
});

// ---- 053 rich session: a Yjs Y.XmlFragment-backed doc server fake ----------------------------------

function makeRichServer() {
  const ops: StoredOp[] = [];
  let seq = 0;
  const reconstruct = (upTo: number): Y.Doc => {
    const d = createDoc();
    for (const o of ops) {
      if (o.serverSeq <= upTo) applyUpdate(d, enc2dec(o.op));
    }
    return d;
  };
  const transport: RichDocTransport = {
    loadDoc(docId): Promise<DocState> {
      const d = reconstruct(Number.MAX_SAFE_INTEGER);
      const last = ops[ops.length - 1];
      return Promise.resolve({ docId, state: dec2enc(encodeState(d)), throughSeq: last ? last.serverSeq : 0 });
    },
    commitOp(_docId, op, clientId): Promise<StoredOp> {
      seq += 1;
      const stored: StoredOp = { serverSeq: seq, lamport: seq, clientId, op };
      ops.push(stored);
      return Promise.resolve(stored);
    },
    listOps(_docId, since = 0): Promise<StoredOp[]> {
      return Promise.resolve(ops.filter((o) => o.serverSeq > since));
    },
    docAt(docId, version): Promise<DocState & { version: number }> {
      const d = reconstruct(version);
      return Promise.resolve({ docId, version, state: dec2enc(encodeState(d)), throughSeq: version });
    },
  };
  return { transport, ops, opCount: () => ops.length };
}

const enc2dec = (s: string): Update => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};
const dec2enc = (u: Update): string => {
  let s = '';
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
};

// Helper: type a paragraph into a doc's body fragment as a single local transaction.
function typeParagraph(doc: Y.Doc, body: string): void {
  captureUpdate(doc, () => {
    const frag = yXml(doc, 'body');
    const p = new Y.XmlElement('paragraph');
    frag.insert(frag.length, [p]);
    const t = new Y.XmlText();
    p.insert(0, [t]);
    t.insert(0, body);
  });
}

describe('INVARIANT INV-PREVIEW-READ-ONLY (rich doc-sync)', () => {
  it('previewing any historical version appends zero ops and never mutates the live doc', async () => {
    const { transport, opCount } = makeRichServer();
    const session = new RichDocSession(transport, 'd1', 'alice');
    await session.load();
    session.start();

    // Build three versions.
    typeParagraph(session.doc, 'v1');
    typeParagraph(session.doc, 'v2');
    typeParagraph(session.doc, 'v3');
    await Promise.resolve(); // let the async commits settle
    const afterAuthoring = opCount();
    const liveBefore = renderHtml(session.model());

    // Preview every version repeatedly.
    for (let round = 0; round < 3; round += 1) {
      for (let v = 1; v <= afterAuthoring; v += 1) {
        await session.previewAt(v);
      }
    }

    // Zero new ops; live doc byte-identical.
    expect(opCount()).toBe(afterAuthoring);
    expect(renderHtml(session.model())).toBe(liveBefore);
  });
});

describe('INVARIANT INV-RICH-CONVERGENCE (rich doc-sync)', () => {
  it('two sessions with disjoint rich edits converge to identical state, order-independent', async () => {
    const { transport } = makeRichServer();
    const A = new RichDocSession(transport, 'd1', 'alice');
    const B = new RichDocSession(transport, 'd1', 'bob');
    await A.load();
    await B.load();
    A.start();
    B.start();

    typeParagraph(A.doc, 'from-alice'); // disjoint edits, concurrently (neither has pulled)
    typeParagraph(B.doc, 'from-bob');
    await Promise.resolve();

    // Exchange in opposite orders.
    await A.pull();
    await B.pull();

    expect(renderHtml(A.model())).toBe(renderHtml(B.model())); // converged
    expect(renderHtml(A.model())).toContain('from-alice');
    expect(renderHtml(A.model())).toContain('from-bob');
  });

  it('a remote op merges without discarding the local in-progress edit (FR-010)', async () => {
    const { transport } = makeRichServer();
    const A = new RichDocSession(transport, 'd1', 'alice');
    const B = new RichDocSession(transport, 'd1', 'bob');
    await A.load();
    await B.load();
    A.start();
    B.start();

    // Bob commits a paragraph first.
    typeParagraph(B.doc, 'bob-remote');
    await Promise.resolve();

    // Alice is mid-edit (local, uncommitted-pulled) then pulls the remote op.
    typeParagraph(A.doc, 'alice-local');
    await Promise.resolve();
    await A.pull();

    // Both survive on Alice's side, and after Bob pulls Alice's op they converge.
    expect(renderHtml(A.model())).toContain('alice-local');
    expect(renderHtml(A.model())).toContain('bob-remote');
    await B.pull();
    expect(renderHtml(A.model())).toBe(renderHtml(B.model()));
  });
});
