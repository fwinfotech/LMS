import { type HttpResponse, MemoryAuthProvider, NovaFlowClient, type Transport } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { AsyncStorageKeyValueStore, MemoryAsyncStorage } from '../storage/async-storage';
import { SyncEngine } from './sync-engine';

/**
 * OFFLINE-REPLAY (frontend constitution Art. 4, mobile): a task created offline reaches the server
 * EXACTLY ONCE after reconnect — even across an app restart and a dropped ack. The client-minted id
 * doubles as the Idempotency-Key, so the server dedups the replay. This is the offline-first trust
 * anchor for mobile.
 */
function makeServer(opts: { dropFirstAck?: boolean } = {}) {
  const applied = new Map<string, unknown>();
  let effects = 0;
  let dropPending = opts.dropFirstAck ?? false;
  const transport: Transport = {
    send(req): Promise<HttpResponse> {
      const key = req.headers['idempotency-key'];
      if (key && applied.has(key)) {
        return Promise.resolve({ status: 201, headers: { 'idempotent-replay': 'true' }, body: { data: applied.get(key), meta: {} } });
      }
      effects += 1;
      const data = { id: `node-${key}`, applied: true };
      if (key) applied.set(key, data);
      if (dropPending) {
        dropPending = false;
        return Promise.reject(new Error('ack dropped'));
      }
      return Promise.resolve({ status: 201, headers: {}, body: { data, meta: {} } });
    },
  };
  return {
    transport,
    get effects() {
      return effects;
    },
  };
}

const auth = () => new MemoryAuthProvider({ accountId: 'a', workspaceId: 'w', role: 'org_owner' });
const fixedNow = () => '2026-01-01T00:00:00.000Z';
let counter = 0;
const idGen = () => `task-${(counter += 1)}`;

describe('INVARIANT OFFLINE-REPLAY (mobile)', () => {
  it('a task created offline syncs exactly once after reconnect, across a restart + dropped ack', async () => {
    counter = 0;
    const server = makeServer({ dropFirstAck: true });
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const device = new MemoryAsyncStorage();
    const store = new AsyncStorageKeyValueStore(device);

    // Offline: create a task — it's queued, not sent.
    const engine = new SyncEngine(client, { store, idGenerator: idGen, now: fixedNow, online: false });
    const result = await engine.createTask({ title: 'buy milk' });
    expect(result.synced).toBe(false);
    expect(await engine.pending()).toBe(1);
    expect(server.effects).toBe(0);

    // Restart: a fresh engine over the SAME device store still has the pending write.
    const engine2 = new SyncEngine(client, { store, idGenerator: idGen, now: fixedNow, online: false });
    expect(await engine2.pending()).toBe(1);

    // Reconnect: first flush commits server-side but the ack is dropped → retained.
    await engine2.setOnline(true);
    expect(await engine2.pending()).toBe(1);

    // Second flush: replay with the same Idempotency-Key → server dedups → drains.
    await engine2.flush();
    expect(await engine2.pending()).toBe(0);

    // The point: one effect despite the restart, two flushes, and the dropped ack.
    expect(server.effects).toBe(1);
  });

  it('online create syncs immediately', async () => {
    counter = 100;
    const server = makeServer();
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const engine = new SyncEngine(client, { store: new AsyncStorageKeyValueStore(new MemoryAsyncStorage()), idGenerator: idGen, now: fixedNow, online: true });
    const result = await engine.createTask({ title: 'instant' });
    expect(result.synced).toBe(true);
    expect(await engine.pending()).toBe(0);
    expect(server.effects).toBe(1);
  });
});
