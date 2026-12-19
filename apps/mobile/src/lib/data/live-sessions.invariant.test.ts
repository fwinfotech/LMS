import { describe, expect, it } from 'vitest';

import { mapJoinCoordinate, mapLiveSessions } from './live-sessions';

const garbage: unknown[] = [null, undefined, 0, 'x', true, [], {}, { data: null }, { data: 'no' }];

describe('live-sessions invariants', () => {
  it('ENVELOPE-SAFE: mappers never throw on garbage', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapLiveSessions(g))).toBe(true);
      expect(typeof mapJoinCoordinate(g).recordingNotice).toBe('boolean');
    }
  });
});
