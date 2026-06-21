import { describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';
import { MemoryKeyValueStore } from './storage';
import { SyncEngine } from './sync-engine';
import type { HttpResponse, Transport } from './transport';

/**
 * OFFLINE-REPLAY (engine level): the shared SyncEngine creates writes offline and replays them to
 * EXACTLY ONE server effect after reconnect — across a restart and a dropped ack. Both web and mobile
 * build on this engine, so proving it here covers both clients.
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
  return { transport, get effects() { return effects; } };
}

const auth = () => new MemoryAuthProvider({ accountId: 'a', workspaceId: 'w', role: 'org_owner' });
const now = () => '2026-01-01T00:00:00.000Z';
let c = 0;
const idGen = () => `n-${(c += 1)}`;

describe('INVARIANT OFFLINE-REPLAY (SyncEngine)', () => {
  it('offline create → one effect after reconnect, across restart + dropped ack', async () => {
    c = 0;
    const server = makeServer({ dropFirstAck: true });
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const store = new MemoryKeyValueStore();

    const e1 = new SyncEngine(client, { store, idGenerator: idGen, now, online: false });
    const r = await e1.createNode({ type: 'Task', properties: { title: 'x' } });
    expect(r.synced).toBe(false);
    expect(await e1.pending()).toBe(1);
    expect(server.effects).toBe(0);

    // restart over same store
    const e2 = new SyncEngine(client, { store, idGenerator: idGen, now, online: false });
    expect(await e2.pending()).toBe(1);

    await e2.setOnline(true); // first flush: dropped ack → retained
    expect(await e2.pending()).toBe(1);
    await e2.flush(); // replay → server dedups
    expect(await e2.pending()).toBe(0);
    expect(server.effects).toBe(1);
  });

  it('notifies subscribers on change', async () => {
    c = 100;
    const server = makeServer();
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const engine = new SyncEngine(client, { idGenerator: idGen, now, online: true });
    let calls = 0;
    const unsub = engine.subscribe(() => (calls += 1));
    await engine.createNode({ type: 'Task', properties: {} });
    expect(calls).toBeGreaterThan(0);
    unsub();
    const before = calls;
    await engine.setOnline(false);
    expect(calls).toBe(before); // unsubscribed
  });
});
