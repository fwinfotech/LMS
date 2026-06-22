import { describe, expect, it } from 'vitest';

import { boundLocalLog, type StoredOp } from './op-log';

const op = (serverSeq: number): StoredOp => ({
  serverSeq,
  docId: 'd',
  op: new Uint8Array([serverSeq]),
  lamport: serverSeq,
  clientId: 'c',
  created: '2026-01-01T00:00:00.000Z',
});

describe('boundLocalLog (client bounded history)', () => {
  const ops = [1, 2, 3, 4, 5].map(op);

  it('keeps only the most-recent maxOps', () => {
    expect(boundLocalLog(ops, 2).map((o) => o.serverSeq)).toEqual([4, 5]);
  });

  it('drops ops at or before keepAfterSeq', () => {
    expect(boundLocalLog(ops, 10, 3).map((o) => o.serverSeq)).toEqual([4, 5]);
  });
});
