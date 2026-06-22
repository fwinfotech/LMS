import type { Pool } from '@repo/novaflow-database';
import { describe, expect, it } from 'vitest';

import { type NotificationOutboxEvent,PgNotificationOutbox } from './outbox';

/**
 * Unit test for outbox dedup-key idempotency (T008, Art. VI). A tiny in-memory fake Queryable models
 * the `notification_outbox` table's unique `(workspace_id, dedup_key)` constraint so we can prove the
 * adapter's exactly-once contract — a retried enqueue inserts once and reports `inserted: false` on the
 * replay — without a live Postgres. The DB-backed proof lives in the schema + idempotency invariant
 * tests; this asserts the adapter's own logic deterministically.
 */
interface Row {
  id: string;
  workspace_id: string;
  dedup_key: string;
}

function fakePool(): Pool {
  const rows: Row[] = [];
  let seq = 0;
  const query = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('INSERT INTO notification_outbox')) {
      const [workspaceId, , , , , dedupKey] = params as string[];
      const dup = rows.find((r) => r.workspace_id === workspaceId && r.dedup_key === dedupKey);
      if (dup) return { rows: [], rowCount: 0 };
      const row: Row = { id: `out-${++seq}`, workspace_id: workspaceId!, dedup_key: dedupKey! };
      rows.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM notification_outbox')) {
      const [workspaceId, dedupKey] = params as string[];
      const found = rows.find((r) => r.workspace_id === workspaceId && r.dedup_key === dedupKey);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  };
  return { query } as unknown as Pool;
}

const evt = (over: Partial<NotificationOutboxEvent> = {}): NotificationOutboxEvent => ({
  workspaceId: 'w1',
  recipientId: 'b',
  actorId: 'a',
  targetId: 't1',
  reason: 'mention',
  dedupKey: 'mention:t1:b',
  ...over,
});

describe('PgNotificationOutbox dedup-key idempotency', () => {
  it('inserts a new event exactly once', async () => {
    const outbox = new PgNotificationOutbox(fakePool());
    const r = await outbox.enqueue(evt());
    expect(r.inserted).toBe(true);
    expect(r.id).toBeTruthy();
  });

  it('a retried enqueue with the same dedup key is a no-op (inserted=false, same id)', async () => {
    const outbox = new PgNotificationOutbox(fakePool());
    const first = await outbox.enqueue(evt());
    const retry = await outbox.enqueue(evt());
    expect(retry.inserted).toBe(false);
    expect(retry.id).toBe(first.id);
  });

  it('different dedup keys produce distinct rows', async () => {
    const outbox = new PgNotificationOutbox(fakePool());
    const a = await outbox.enqueue(evt({ dedupKey: 'k-a' }));
    const b = await outbox.enqueue(evt({ dedupKey: 'k-b' }));
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(true);
    expect(a.id).not.toBe(b.id);
  });

  it('the same dedup key in a different workspace is a distinct event', async () => {
    const outbox = new PgNotificationOutbox(fakePool());
    const a = await outbox.enqueue(evt({ workspaceId: 'w1', dedupKey: 'shared' }));
    const b = await outbox.enqueue(evt({ workspaceId: 'w2', dedupKey: 'shared' }));
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(true);
  });
});
