import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CrdtService } from './crdt-service';
import { PgOpLogStore } from './pg-op-log';
import { applyUpdate, captureUpdate, createDoc, list } from './yjs-adapter';

/**
 * RECONSTRUCT (Art. V, PRD §7 & §11 acceptance): loading from the latest snapshot plus the
 * ops since it reproduces exactly the same state as a full op replay, and matches the live
 * document. Snapshotting never deletes server ops, so full history (time-travel) is intact.
 */
describe.skipIf(!hasTestDb)('RECONSTRUCT: snapshot + replay == full replay == live', () => {
  let pool: Pool;
  let store: PgOpLogStore;
  let service: CrdtService;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgOpLogStore(pool);
    service = new CrdtService({ store, snapshotEvery: 0 });
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  it('reconstructs identical state from a snapshot + later ops', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const live = createDoc();

    for (let i = 0; i < 10; i += 1) {
      const u = captureUpdate(live, () => list<string>(live, 'c').push([`item-${i}`]));
      await store.append({ workspaceId: ws, docId, op: u, clientId: 'c1' });
    }
    const snap = await service.snapshot(ws, docId);
    expect(snap.version).toBe(10);

    for (let i = 10; i < 15; i += 1) {
      const u = captureUpdate(live, () => list<string>(live, 'c').push([`item-${i}`]));
      await store.append({ workspaceId: ws, docId, op: u, clientId: 'c1' });
    }

    const { doc: loaded } = await service.load(docId);
    const full = createDoc();
    for (const op of await store.listOps(docId, 0)) applyUpdate(full, op.op);

    const loadedArr = list<string>(loaded, 'c').toArray();
    expect(loadedArr).toEqual(list<string>(full, 'c').toArray()); // == full replay
    expect(loadedArr).toEqual(list<string>(live, 'c').toArray()); // == live
    expect(loadedArr).toHaveLength(15);
  });

  it('keeps the full op history after snapshotting (append-only, time-travel intact)', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const live = createDoc();
    for (let i = 0; i < 6; i += 1) {
      const u = captureUpdate(live, () => list<string>(live, 'c').push([`x${i}`]));
      await store.append({ workspaceId: ws, docId, op: u, clientId: 'c1' });
    }
    await service.snapshot(ws, docId);
    expect(await store.listOps(docId, 0)).toHaveLength(6);
  });
});
