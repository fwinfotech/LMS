import { describe, expect, it } from 'vitest';

import { computeHash } from './audit-service';
import { redactPayload } from './redaction';

/**
 * INV-2 (redaction slice): hash-preserving redaction. The bounded summary stored at append time is
 * already PII-free, so re-deriving the chain over the stored (redacted) payloads still verifies — the
 * redaction never alters hashed inputs after the fact (Art. V append-only + Art. VIII erasure coexist).
 */
describe('redactPayload (042 FR-021 / INV-2)', () => {
  it('keeps allow-listed structural keys and redacts everything else', () => {
    const out = redactPayload({
      id: 'node-1',
      type: 'Task',
      fields: { title: 'secret personal note', status: 'open' },
      note: 'raw personal content that must not be stored',
    });
    expect(out['id']).toBe('node-1');
    expect(out['type']).toBe('Task');
    // An object value is reduced to its KEYS (which fields changed), never the raw values.
    expect(out['fields']).toEqual(['title', 'status']);
    expect(out['note']).toBe('[redacted]');
  });

  it('length-caps a retained oversized string', () => {
    const long = 'x'.repeat(1000);
    const out = redactPayload({ id: long });
    expect(String(out['id']).length).toBeLessThan(300);
    expect(String(out['id'])).toContain('…[1000]');
  });

  it('a chain built from redacted summaries verifies (hashing is over the stored value)', () => {
    // Two entries whose stored payloads are the bounded summaries; re-deriving the chain reproduces
    // each stored hash, so verify() would report ok.
    const created = '2026-06-20T00:00:00.000Z';
    const p1 = redactPayload({ id: 'n1', type: 'Task', secret: 'pii' });
    const h1 = computeHash(null, {
      workspaceId: 'ws-1',
      actorId: 'alice',
      action: 'node.created',
      target: 'n1',
      payload: p1,
      created,
    });
    const p2 = redactPayload({ id: 'n1', type: 'Task', fields: { title: 'pii again' } });
    const h2 = computeHash(h1, {
      workspaceId: 'ws-1',
      actorId: 'alice',
      action: 'node.updated',
      target: 'n1',
      payload: p2,
      created,
    });
    // Re-derivation (independent verifier) reproduces the same hashes from the stored redacted payloads.
    expect(
      computeHash(null, {
        workspaceId: 'ws-1',
        actorId: 'alice',
        action: 'node.created',
        target: 'n1',
        payload: p1,
        created,
      }),
    ).toBe(h1);
    expect(
      computeHash(h1, {
        workspaceId: 'ws-1',
        actorId: 'alice',
        action: 'node.updated',
        target: 'n1',
        payload: p2,
        created,
      }),
    ).toBe(h2);
    // The redacted payloads contain no raw PII.
    expect(JSON.stringify([p1, p2])).not.toContain('pii');
  });
});
