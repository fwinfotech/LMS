import { describe, expect, it } from 'vitest';

import { mapJoinCoordinate, mapLiveSession, mapLiveSessions } from './live-sessions';

describe('mapLiveSessions', () => {
  it('maps a list (array or {items}) and drops rows without an id', () => {
    const body = {
      data: [
        {
          id: 'ls1',
          courseId: 'c1',
          title: 'Lecture',
          startAt: 'x',
          joinState: 'open',
          joinUrl: 'u',
        },
        { title: 'no id' },
      ],
    };
    const sessions = mapLiveSessions(body);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: 'ls1', joinState: 'open', joinUrl: 'u' });
  });
});

describe('mapLiveSession', () => {
  it('maps a single session or null', () => {
    expect(mapLiveSession({ data: { id: 'ls1', courseId: 'c1', title: 'T' } })?.id).toBe('ls1');
    expect(mapLiveSession({ data: {} })).toBeNull();
  });
});

describe('mapJoinCoordinate', () => {
  it('maps joinUrl + recordingNotice', () => {
    expect(mapJoinCoordinate({ data: { joinUrl: 'u', recordingNotice: true } })).toEqual({
      joinUrl: 'u',
      recordingNotice: true,
    });
    expect(mapJoinCoordinate({ data: {} })).toEqual({ joinUrl: null, recordingNotice: false });
  });
});
