import type { StoredOp } from '@novaflow/api-client';
import { applyUpdate, createDoc, encodeState, text as yText, type Update } from '@novaflow/crdt/browser';
import { describe, expect, it } from 'vitest';

import { applyTextDiff, DocSession, type DocTransport } from './doc-sync';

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
