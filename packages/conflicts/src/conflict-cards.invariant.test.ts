import { ConflictError, fixedClock } from '@novaflow/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import type { AttributedWrite } from './conflict';
import { distinctValuesRule } from './conflict';
import { type AuditPort, ConflictService } from './conflict-service';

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
 * CONFLICT-CARDS (PRD §6.7): a forced scalar conflict produces exactly one card with both
 * values + resolution actions and an owner; no conflict is silently dropped; resolving writes
 * exactly one audit event and clears the card; a resolved card cannot be re-resolved.
 */
describe('CONFLICT-CARDS: surfaced once, resolved with an audit trail', () => {
  let audited: Array<{ action: string; payload: Record<string, unknown> }>;
  let svc: ConflictService;

  beforeEach(() => {
    audited = [];
    const audit: AuditPort = {
      record: (e) => {
        audited.push({ action: e.action, payload: e.payload });
      },
    };
    let n = 0;
    svc = new ConflictService({
      audit,
      clock: fixedClock('2026-06-15T00:00:00.000Z'),
      idGen: () => `card-${(n += 1)}`,
    });
  });

  const writes = [write('done', 'alice', 5), write('blocked', 'bob', 6)];

  it('opens exactly one card for a forced conflict (deduped per node+field)', () => {
    const r1 = svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    expect(r1.kind).toBe('conflict');
    if (r1.kind !== 'conflict') return;
    expect(r1.card.candidates.map((c) => c.value)).toEqual(['done', 'blocked']);
    expect(r1.card.owner).toBe('alice');

    const r2 = svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    expect(r2.kind).toBe('conflict');
    if (r2.kind !== 'conflict') return;
    expect(r2.card.id).toBe(r1.card.id); // same card, not a duplicate
    expect(svc.inboxFor('alice')).toHaveLength(1);
  });

  it('auto-resolves (LWW) when the rule does not flag a conflict', () => {
    const agree = [write('done', 'alice', 5), write('done', 'bob', 6)];
    const r = svc.detect('w', 'n1', 'status', agree, 'alice', distinctValuesRule);
    expect(r).toEqual({ kind: 'resolved', value: 'done' });
    expect(svc.inboxFor('alice')).toHaveLength(0);
  });

  it('resolving records one audit event and clears the card; re-resolve is rejected', async () => {
    const r = svc.detect('w', 'n1', 'status', writes, 'alice', distinctValuesRule);
    if (r.kind !== 'conflict') throw new Error('expected conflict');
    const resolved = await svc.resolve(r.card.id, 'theirs', 'alice');
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolution?.value).toBe('blocked'); // "theirs" = bob's value
    expect(audited).toHaveLength(1);
    expect(audited[0]!.action).toBe('conflict.resolved');
    expect(svc.inboxFor('alice')).toHaveLength(0);

    await expect(svc.resolve(r.card.id, 'mine', 'alice')).rejects.toThrow(ConflictError);
  });
});
