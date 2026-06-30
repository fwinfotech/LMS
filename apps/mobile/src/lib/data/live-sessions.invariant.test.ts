import { describe, expect, it } from 'vitest';

import { mapJoinCoordinate, mapLiveSessions, meetingsFoldProps } from './live-sessions';

const garbage: unknown[] = [null, undefined, 0, 'x', true, [], {}, { data: null }, { data: 'no' }];

describe('live-sessions invariants', () => {
  it('ENVELOPE-SAFE: mappers never throw on garbage', () => {
    for (const g of garbage) {
      expect(Array.isArray(mapLiveSessions(g))).toBe(true);
      expect(typeof mapJoinCoordinate(g).recordingNotice).toBe('boolean');
    }
  });

  it('TOKEN-BRIDGE: the fold receives the LMS token iff one is present', () => {
    expect('lmsAccessToken' in meetingsFoldProps('t')).toBe(true);
    expect('lmsAccessToken' in meetingsFoldProps(null)).toBe(false);
  });
});
