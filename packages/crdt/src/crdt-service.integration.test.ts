import type { Pool } from '@repo/novaflow-database';
import { applyMigrations, createTestPool, hasTestDb, resetDatabase } from '@repo/novaflow-database/testing';
import { uuidv7 } from '@repo/novaflow-shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { CrdtService } from './crdt-service';
import { PgOpLogStore } from './pg-op-log';
import { captureUpdate, createDoc, list, text } from './yjs-adapter';

describe.skipIf(!hasTestDb)('CrdtService (integration)', () => {
  let pool: Pool;
  let store: PgOpLogStore;

  beforeAll(async () => {
    pool = createTestPool();
    await applyMigrations(pool);
    store = new PgOpLogStore(pool);
  });
  beforeEach(() => resetDatabase(pool));
  afterAll(() => pool.end());

  const newWs = async () =>
    (await pool.query<{ id: string }>(`INSERT INTO workspaces(name) VALUES('W') RETURNING id`))
      .rows[0]!.id;

  it('commits ops and reloads the merged document', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const svc = new CrdtService({ store });
    const d = createDoc();
    const u1 = captureUpdate(d, () => text(d).insert(0, 'a'));
    const u2 = captureUpdate(d, () => text(d).insert(1, 'b'));
    await svc.commit({ workspaceId: ws, docId, op: u1, clientId: 'c1' });
    await svc.commit({ workspaceId: ws, docId, op: u2, clientId: 'c1' });

    const { doc } = await svc.load(docId);
    expect(text(doc).toString()).toBe('ab');
  });

  it('snapshotEvery triggers an automatic snapshot', async () => {
    const ws = await newWs();
    const docId = uuidv7();
    const svc = new CrdtService({ store, snapshotEvery: 3 });
    const d = createDoc();
    for (let i = 0; i < 3; i += 1) {
      const u = captureUpdate(d, () => list<number>(d, 'c').push([i]));
      await svc.commit({ workspaceId: ws, docId, op: u, clientId: 'c1' });
    }
    const snap = await store.latestSnapshot(docId);
    expect(snap).not.toBeNull();
    expect(snap!.version).toBe(3);
  });
});
