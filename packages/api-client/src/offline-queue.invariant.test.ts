import { describe, expect, it } from 'vitest';

import { MemoryAuthProvider } from './auth';
import { NovaFlowClient } from './client';
import { clientSender, OfflineMutationQueue } from './offline-queue';
import { MemoryKeyValueStore } from './storage';
import type { HttpResponse, Transport } from './transport';

/**
 * IDEMPOTENT-REPLAY (frontend constitution Art. 4): a queued offline write produces EXACTLY ONE
 * server effect, even when (a) it's enqueued twice and (b) it's replayed after a dropped ack — the
 * write landed server-side but the client never saw the 2xx and retries. The natural key doubles as
 * the Idempotency-Key, so the server dedups the replay. This is the offline-first trust anchor.
 */

/** A fake server that applies an effect once per Idempotency-Key and can drop the first ack. */
function makeServer(opts: { dropFirstAck?: boolean; failCode?: string } = {}) {
  const applied = new Map<string, unknown>();
  let effects = 0;
  let dropPending = opts.dropFirstAck ?? false;

  const transport: Transport = {
    send(req): Promise<HttpResponse> {
      const key = req.headers['idempotency-key'];
      if (opts.failCode) {
        return Promise.resolve({ status: 422, headers: {}, body: { error: { code: opts.failCode, message: 'bad' }, meta: {} } });
      }
      if (key && applied.has(key)) {
        // idempotent replay — no new effect
        return Promise.resolve({ status: 201, headers: { 'idempotent-replay': 'true' }, body: { data: applied.get(key), meta: {} } });
      }
      // first time for this key: the effect happens server-side NOW
      effects += 1;
      const data = { id: `node-${key}`, applied: true };
      if (key) applied.set(key, data);
      if (dropPending) {
        dropPending = false;
        return Promise.reject(new Error('ack dropped (write committed, response lost)'));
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

describe('INVARIANT IDEMPOTENT-REPLAY', () => {
  it('dedups on enqueue — the same logical mutation is stored once', async () => {
    const store = new MemoryKeyValueStore();
    const queue = new OfflineMutationQueue(store, clientSender(new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: makeServer().transport })), { now: fixedNow });

    const first = await queue.enqueue('k1', { kind: 'createNode', input: { type: 'Task', properties: { title: 'x' } } });
    const second = await queue.enqueue('k1', { kind: 'createNode', input: { type: 'Task', properties: { title: 'x' } } });

    expect(first).toBe(true);
    expect(second).toBe(false); // duplicate enqueue is a no-op
    expect(await queue.size()).toBe(1);
  });

  it('replay after a DROPPED ACK yields exactly one server effect', async () => {
    const server = makeServer({ dropFirstAck: true });
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const store = new MemoryKeyValueStore();
    const queue = new OfflineMutationQueue(store, clientSender(client), { now: fixedNow });

    await queue.enqueue('node-key-1', { kind: 'createNode', input: { type: 'Task', properties: { title: 'x' } } });

    // First flush: the write commits server-side but the ack is dropped → retained for retry.
    const r1 = await queue.flush();
    expect(r1.sent).toBe(0);
    expect(r1.retained).toBe(1);
    expect(await queue.size()).toBe(1);

    // Second flush: replay with the same Idempotency-Key → server dedups → success, queue drains.
    const r2 = await queue.flush();
    expect(r2.sent).toBe(1);
    expect(await queue.size()).toBe(0);

    // The whole point: two flushes, ONE effect.
    expect(server.effects).toBe(1);
  });

  it('survives a restart — dedup holds across a fresh queue over the same store', async () => {
    const store = new MemoryKeyValueStore();
    const sender = clientSender(new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: makeServer().transport }));

    await new OfflineMutationQueue(store, sender, { now: fixedNow }).enqueue('k9', { kind: 'createNode', input: { type: 'Task' } });
    const restarted = new OfflineMutationQueue(store, sender, { now: fixedNow });
    expect(await restarted.enqueue('k9', { kind: 'createNode', input: { type: 'Task' } })).toBe(false);
    expect(await restarted.size()).toBe(1);
  });

  it('drops a poison mutation instead of retaining it forever', async () => {
    const server = makeServer({ failCode: 'VALIDATION_FAILED' });
    const client = new NovaFlowClient({ baseUrl: 'http://t', auth: auth(), transport: server.transport });
    const store = new MemoryKeyValueStore();
    const queue = new OfflineMutationQueue(store, clientSender(client), { now: fixedNow });

    await queue.enqueue('bad', { kind: 'createNode', input: { type: 'Nope' } });
    const r = await queue.flush();
    expect(r.dropped).toHaveLength(1);
    expect(await queue.size()).toBe(0); // not stuck
  });
});
