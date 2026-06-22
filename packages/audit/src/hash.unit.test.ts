import { describe, expect, it } from 'vitest';

import { computeHash } from './audit-service';

const entry = {
  workspaceId: 'w',
  actorId: 'u1',
  action: 'node.created',
  target: 'n1',
  payload: { a: 1 },
  created: '2026-06-15T00:00:00.000Z',
};

describe('computeHash', () => {
  it('is deterministic for identical inputs', () => {
    expect(computeHash('prev', entry)).toBe(computeHash('prev', entry));
  });

  it('changes when the prev hash or any field changes', () => {
    const base = computeHash('prev', entry);
    expect(computeHash('other', entry)).not.toBe(base);
    expect(computeHash('prev', { ...entry, action: 'node.deleted' })).not.toBe(base);
  });
});
