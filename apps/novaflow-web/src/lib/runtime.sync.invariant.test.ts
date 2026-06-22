import { type HttpResponse, MemoryKeyValueStore, type Transport } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { createRuntime } from './runtime';

/**
 * OFFLINE-REPLAY (web): a node created while the web app is offline reaches the server EXACTLY ONCE
 * after reconnect — across a page reload (fresh runtime over the same persisted store) and a dropped
 * ack. Web writes route through the SyncEngine, so the same guarantee that mobile has now holds on web.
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

describe('INVARIANT OFFLINE-REPLAY (web runtime)', () => {
  it('offline create syncs once after reconnect, across reload + dropped ack', async () => {
    const server = makeServer({ dropFirstAck: true });
    const store = new MemoryKeyValueStore(); // stands in for persisted localStorage

    // Offline session: create a task — queued, not sent.
    const rt1 = createRuntime({ baseUrl: 'http://t', transport: server.transport, store, online: false });
    const { id, synced } = await rt1.engine.createNode({ type: 'Task', properties: { title: 'offline' } });
    expect(synced).toBe(false);
    expect(id).toBeTruthy();
    expect(await rt1.engine.pending()).toBe(1);
    expect(server.effects).toBe(0);

    // Page reload: a fresh runtime over the SAME store still has the pending write.
    const rt2 = createRuntime({ baseUrl: 'http://t', transport: server.transport, store, online: false });
    expect(await rt2.engine.pending()).toBe(1);

    // Reconnect: first flush commits but ack drops → retained; second flush dedups → drains.
    await rt2.engine.setOnline(true);
    expect(await rt2.engine.pending()).toBe(1);
    await rt2.engine.flush();
    expect(await rt2.engine.pending()).toBe(0);

    expect(server.effects).toBe(1);
  });
});
