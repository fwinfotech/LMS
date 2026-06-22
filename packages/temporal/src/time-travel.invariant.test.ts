import { captureUpdate, createDoc, PgOpLogStore, text } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TemporalService } from './temporal-service';

/**
 * TIME-TRAVEL (Art. V, PRD §7): as-of queries reconstruct exact historical state, and
 * restoring a prior version is itself a NEW op — non-destructive, so history stays intact
 * and the restore is reversible.
 */
describe.skipIf(!hasTestDb)('TIME-TRAVEL: as-of reconstruction + non-destructive restore', () => {
  let pool: Pool;
  let store: PgOpLogStore;
  let temporal: TemporalService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgOpLogStore(pool);
    temporal = new TemporalService(store);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  // Appends 'a','b','c' one char per op; returns the [v1, v2, v3] server_seqs.
  const seedDoc = async (ws: string, docId: string): Promise<number[]> => {
    const d = createDoc();
    const seqs: number[] = [];
    for (const ch of ['a', 'b', 'c']) {
      const u = captureUpdate(d, () => text(d).insert(text(d).length, ch));
      const stored = await store.append({ workspaceId: ws, docId, op: u, clientId: 'c1' });
      seqs.push(stored.serverSeq);
    }
    return seqs;
  };

  const stateAt = async (docId: string, version: number) =>
    text(await temporal.asOfVersion(docId, version)).toString();

  it('asOfVersion reconstructs each historical state', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const [v1, v2, v3] = await seedDoc(ws, docId);
    expect(await stateAt(docId, v1!)).toBe('a');
    expect(await stateAt(docId, v2!)).toBe('ab');
    expect(await stateAt(docId, v3!)).toBe('abc');
  });

  it('restore is a new op: history intact and reversible', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const [v1, , v3] = await seedDoc(ws, docId);
    const beforeCount = (await store.listOps(docId, 0)).length;

    await temporal.restoreText(ws, docId, v1!, 'c1');
    const afterOps = await store.listOps(docId, 0);
    expect(afterOps.length).toBe(beforeCount + 1); // an op was ADDED, not a deletion
    expect(await stateAt(docId, afterOps.at(-1)!.serverSeq)).toBe('a'); // current == restored
    expect(await stateAt(docId, v3!)).toBe('abc'); // history at v3 unchanged

    await temporal.restoreText(ws, docId, v3!, 'c1'); // reversible
    const latest = (await store.listOps(docId, 0)).at(-1)!.serverSeq;
    expect(await stateAt(docId, latest)).toBe('abc');
  });

  it('diff shows what changed between two versions', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const [v1, , v3] = await seedDoc(ws, docId);
    expect(await temporal.diffTextDoc(docId, v1!, v3!)).toEqual({
      before: 'a',
      after: 'abc',
      changed: true,
    });
  });
});
