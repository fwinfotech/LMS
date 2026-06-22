import { applyUpdate, captureUpdate, createDoc, PgOpLogStore, text, xml } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { TemporalService } from './temporal-service';

/**
 * INV-RESTORE-NON-DESTRUCTIVE (053, FR-018, SC-006), extended to the rich `Y.XmlFragment` body.
 *
 * `restoreDoc` on a rich document appends EXACTLY ONE new op that reconstructs the prior state,
 * leaves all prior history intact and itself reversible, and never rewrites history. This extends the
 * existing text-only time-travel invariant to structured content (Constitution V).
 */
describe.skipIf(!hasTestDb)('INVARIANT INV-RESTORE-NON-DESTRUCTIVE (rich docs)', () => {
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

  // Append a paragraph to the rich body with the given text; returns the server_seq.
  const appendPara = async (ws: string, docId: string, body: string): Promise<number> => {
    const d = createDoc();
    for (const op of await store.listOps(docId, 0)) applyUpdate(d, op.op);
    const u = captureUpdate(d, () => {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, body);
      p.insert(0, [t]);
      xml(d).insert(xml(d).length, [p]);
    });
    const stored = await store.append({ workspaceId: ws, docId, op: u, clientId: 'c1' });
    return stored.serverSeq;
  };

  const bodyAt = async (docId: string, version: number): Promise<string> =>
    xml(await temporal.asOfVersion(docId, version)).toString();

  it('restoreDoc appends exactly one op, reconstructs the rich body, and keeps history intact', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const v1 = await appendPara(ws, docId, 'one'); // body: <paragraph>one</paragraph>
    await appendPara(ws, docId, 'two'); // body: one + two
    const v3 = await appendPara(ws, docId, 'three'); // body: one + two + three

    const beforeCount = (await store.listOps(docId, 0)).length;

    const restored = await temporal.restoreDoc(ws, docId, v1, 'c1');
    expect(restored).not.toBeNull();

    const afterOps = await store.listOps(docId, 0);
    expect(afterOps.length).toBe(beforeCount + 1); // ADDED one op, nothing deleted

    // The current state equals the v1 rich body.
    const latest = afterOps.at(-1)!.serverSeq;
    expect(await bodyAt(docId, latest)).toContain('one');
    expect(await bodyAt(docId, latest)).not.toContain('three');

    // History is intact: v3 still reconstructs the full content.
    expect(await bodyAt(docId, v3)).toContain('one');
    expect(await bodyAt(docId, v3)).toContain('two');
    expect(await bodyAt(docId, v3)).toContain('three');
  });

  it('restore is reversible: restoring back to the latest restores all content', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const v1 = await appendPara(ws, docId, 'one');
    const v2 = await appendPara(ws, docId, 'two');

    await temporal.restoreDoc(ws, docId, v1, 'c1'); // back to just "one"
    await temporal.restoreDoc(ws, docId, v2, 'c1'); // forward again to one+two

    const latest = (await store.listOps(docId, 0)).at(-1)!.serverSeq;
    expect(await bodyAt(docId, latest)).toContain('one');
    expect(await bodyAt(docId, latest)).toContain('two');
  });

  it('restoreDoc reconstructs the plain-text body too (back-compat)', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const d = createDoc();
    const u1 = captureUpdate(d, () => text(d).insert(0, 'hello'));
    const s1 = await store.append({ workspaceId: ws, docId, op: u1, clientId: 'c1' });
    const u2 = captureUpdate(d, () => text(d).insert(text(d).length, ' world'));
    await store.append({ workspaceId: ws, docId, op: u2, clientId: 'c1' });

    await temporal.restoreDoc(ws, docId, s1.serverSeq, 'c1');
    const latest = (await store.listOps(docId, 0)).at(-1)!.serverSeq;
    expect(text(await temporal.asOfVersion(docId, latest)).toString()).toBe('hello');
  });
});
