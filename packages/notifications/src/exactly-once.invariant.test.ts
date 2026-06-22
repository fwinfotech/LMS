import { describe, expect, it } from 'vitest';

import { type ChannelTransport, type DeliveryOutcome, type DeliveryRequest, TransportRegistry } from './channel';
import { type ActivityEvent, produce } from './producer';

/**
 * INV-051-B (exactly-once) (T014).
 *
 * Two claims, end to end:
 *   1. PRODUCER dedup — producing the same logical event twice yields exactly ONE notification per
 *      recipient (the natural event key is stable; persistence keys on it via idempotency_keys).
 *   2. DELIVERY dedup — a RETRIED delivery through the registry yields exactly ONE effect per channel
 *      (the delivery key is (notificationId, channel), mirrored from notification_deliveries).
 *
 * Guards Principle VI (idempotency & exactly-once). The DB-backed end-to-end assertion lives in the
 * sync-server worker integration test (T029/T034); this invariant pins the keying logic itself.
 */
describe('INV-051-B: exactly-once — producer dedup', () => {
  const event = (): ActivityEvent => ({
    workspaceId: 'W1',
    actorId: 'bob',
    kind: 'mention',
    sourceId: 'src-1',
    sourceChange: 'src-1@v1',
    candidates: ['alice', 'carol'],
    at: '2026-06-21T10:00:00.000Z',
    summary: 's',
  });

  it('producing the same logical event twice → exactly one notification per recipient (by dedup key)', () => {
    const first = produce(event(), () => true);
    const second = produce(event(), () => true);

    // Simulate the persistence layer keyed on the natural event key (idempotency_keys behaviour).
    const persisted = new Map<string, number>();
    for (const n of [...first, ...second]) {
      persisted.set(n.dedupKey, (persisted.get(n.dedupKey) ?? 0) + 1);
    }
    // Two distinct recipients → two distinct keys; each seen twice across the two productions but the
    // store collapses each key to exactly one row.
    expect(persisted.size).toBe(2);
    const distinctRows = new Set([...first, ...second].map((n) => n.dedupKey));
    expect(distinctRows.size).toBe(2); // exactly one row per recipient survives dedup
  });
});

describe('INV-051-B: exactly-once — delivery dedup', () => {
  /** A transport that records every actual send, simulating a transient failure on the first attempt. */
  class FlakyOnceTransport implements ChannelTransport {
    readonly channel = 'email' as const;
    readonly sends: string[] = [];
    private failedOnce = false;
    deliver(req: DeliveryRequest): Promise<DeliveryOutcome> {
      if (!this.failedOnce) {
        this.failedOnce = true;
        return Promise.resolve({ status: 'failed', detail: 'transient' });
      }
      this.sends.push(req.notificationId);
      return Promise.resolve({ status: 'sent' });
    }
  }

  /**
   * A worker-side delivery guard mirroring notification_deliveries' (notification_id, channel) key: a
   * delivery is attempted only if it has not already terminally succeeded for that key.
   */
  function deliverOnce(
    registry: TransportRegistry,
    ledger: Map<string, 'sent' | 'failed'>,
    req: DeliveryRequest,
  ): Promise<DeliveryOutcome> {
    const key = `${req.notificationId}::${req.channel}`;
    if (ledger.get(key) === 'sent') {
      return Promise.resolve({ status: 'sent', detail: 'already delivered (dedup)' });
    }
    return registry.dispatch(req).then((outcome) => {
      if (outcome.status === 'sent') ledger.set(key, 'sent');
      return outcome;
    });
  }

  it('a retried delivery yields exactly one effect per channel (transient fail → retry → one send)', async () => {
    const transport = new FlakyOnceTransport();
    const registry = new TransportRegistry([transport]);
    const ledger = new Map<string, 'sent' | 'failed'>();
    const req: DeliveryRequest = {
      notificationId: 'n1',
      workspaceId: 'W1',
      recipientId: 'alice',
      actorId: 'bob',
      channel: 'email',
      summary: 's',
      sourceId: 'task-1',
    };

    const first = await deliverOnce(registry, ledger, req); // transient failure
    expect(first.status).toBe('failed');
    const second = await deliverOnce(registry, ledger, req); // retry succeeds
    expect(second.status).toBe('sent');
    const third = await deliverOnce(registry, ledger, req); // duplicate retry — no second send
    expect(third.status).toBe('sent');

    // Exactly ONE real send despite three attempts (one transient fail, one success, one dedup).
    expect(transport.sends).toEqual(['n1']);
  });

  it('the same notification on TWO channels delivers once per channel (one effect per channel)', async () => {
    const email: ChannelTransport = { channel: 'email', deliver: () => Promise.resolve({ status: 'sent' }) };
    const inApp: ChannelTransport = { channel: 'in_app', deliver: () => Promise.resolve({ status: 'sent' }) };
    const registry = new TransportRegistry([email, inApp]);
    const ledger = new Map<string, 'sent' | 'failed'>();
    const base = { notificationId: 'n2', workspaceId: 'W1', recipientId: 'a', actorId: 'b', summary: 's', sourceId: 't' };

    await deliverOnce(registry, ledger, { ...base, channel: 'email' });
    await deliverOnce(registry, ledger, { ...base, channel: 'email' }); // retry — dedup
    await deliverOnce(registry, ledger, { ...base, channel: 'in_app' });

    expect([...ledger.keys()].sort()).toEqual(['n2::email', 'n2::in_app']);
  });
});
