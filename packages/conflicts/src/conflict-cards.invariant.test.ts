import { fixedClock } from '@repo/novaflow-shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AttributedWrite } from './conflict';
import { distinctValuesRule } from './conflict';
import { type AuditPort, ConflictService } from './conflict-service';
import type { ConflictStore } from './conflict-store';
import { InMemoryConflictStore } from './in-memory-conflict-store';

const write = (value: string, author: string, serverSeq: number): AttributedWrite<string> => ({
  value,
  lamport: 2,
  serverSeq,
  clientId: author,
  author,
  device: 'laptop',
  at: '2026-06-15T00:00:00.000Z',
});

/**
 * INV-CONFLICT-DEDUP + exactly-one-audit asserted through the ConflictStore PORT (not Map internals).
 * A forced scalar conflict produces exactly one OPEN card per (workspace, node, field) even on a
 * repeated detect, and resolving writes exactly one audit event (PRD §6.7, Principle IV/VI).
 */
describe('CONFLICT-CARDS: surfaced once (deduped), resolved with one audit entry — via the port', () => {
  let audited: Array<{ action: string; payload: Record<string, unknown> }>;
  let store: ConflictStore;
  let svc: ConflictService;

  beforeEach(() => {
    audited = [];
    const audit: AuditPort = {
      record: (e) => {
        audited.push({ action: e.action, payload: e.payload });
      },
    };
    store = new InMemoryConflictStore();
    let n = 0;
    svc = new ConflictService({
      audit,
      store,
      clock: fixedClock('2026-06-15T00:00:00.000Z'),
      idGen: () => `card-${(n += 1)}`,
    });
  });

  const writes = [write('done', 'alice', 5), write('blocked', 'bob', 6)];

  it('INV-CONFLICT-DEDUP: repeated detect ⇒ exactly one open card for (workspace, node, field)', async () => {
    const r1 = await svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    expect(r1.kind).toBe('conflict');
    if (r1.kind !== 'conflict') return;
    expect(r1.card.candidates.map((c) => c.value)).toEqual(['done', 'blocked']);
    expect(r1.card.owner).toBe('alice');

    const r2 = await svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    expect(r2.kind).toBe('conflict');
    if (r2.kind !== 'conflict') return;
    expect(r2.card.id).toBe(r1.card.id); // same card, not a duplicate

    // Asserted via the PORT, not the service's internals.
    const open = await store.listByWorkspace('w', 'open');
    expect(open).toHaveLength(1);
    expect(open[0]!.id).toBe(r1.card.id);
    expect(await svc.inboxFor('w', 'alice')).toHaveLength(1);
  });

  it('merges a NEW competing value into the existing open card rather than duplicating it', async () => {
    const r1 = await svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    if (r1.kind !== 'conflict') throw new Error('expected conflict');
    const more = [write('done', 'alice', 5), write('in_review', 'carol', 7)];
    const r2 = await svc.detect('w', 'n1', 'status', more, 'alice', distinctValuesRule);
    if (r2.kind !== 'conflict') throw new Error('expected conflict');
    expect(r2.card.id).toBe(r1.card.id);
    expect(r2.card.candidates.map((c) => c.value)).toEqual(['done', 'blocked', 'in_review']);
    expect(await store.listByWorkspace('w', 'open')).toHaveLength(1);
  });

  it('auto-resolves (LWW) when the rule does not flag a conflict — no card stored', async () => {
    const agree = [write('done', 'alice', 5), write('done', 'bob', 6)];
    const r = await svc.detect('w', 'n1', 'status', agree, 'alice', distinctValuesRule);
    expect(r).toEqual({ kind: 'resolved', value: 'done' });
    expect(await store.listByWorkspace('w', 'open')).toHaveLength(0);
  });

  it('resolving records exactly one audit event and clears the open card; re-resolve adds zero', async () => {
    const r = await svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    if (r.kind !== 'conflict') throw new Error('expected conflict');
    const resolved = await svc.resolve('w', r.card.id, 'theirs', 'alice');
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolution?.value).toBe('blocked'); // "theirs" = bob's value
    expect(audited).toHaveLength(1);
    expect(audited[0]!.action).toBe('conflict.resolved');
    expect(await svc.inboxFor('w', 'alice')).toHaveLength(0);

    // Idempotent re-resolve: returns the existing resolution, writes NO second audit row.
    const again = await svc.resolve('w', r.card.id, 'mine', 'alice');
    expect(again.status).toBe('resolved');
    expect(again.resolution?.value).toBe('blocked'); // first resolver's choice is preserved
    expect(audited).toHaveLength(1);
  });
});
