import { describe, expect, it } from 'vitest';

import { mapProgramCredentials, mapProgramProgress } from './mappers';

describe('mapProgramCredentials', () => {
  it('maps earned credentials and drops rows without an id', () => {
    const body = {
      data: [
        { id: 'cr1', programId: 'p1', serial: 'ABC-123', issuedAt: '2026-01-01' },
        { programId: 'p2', serial: 'no-id' },
      ],
    };
    const creds = mapProgramCredentials(body);
    expect(creds).toEqual([
      { id: 'cr1', programId: 'p1', serial: 'ABC-123', issuedAt: '2026-01-01' },
    ]);
  });
});

describe('mapProgramProgress', () => {
  it('passes through a clamped server percentage and the next course', () => {
    const p = mapProgramProgress({
      data: {
        percentage: 50,
        completedRequired: 2,
        totalRequired: 4,
        nextCourseId: 'c3',
        earnedCompetencyIds: ['x'],
      },
    });
    expect(p).toEqual({
      percentage: 50,
      completedRequired: 2,
      totalRequired: 4,
      nextCourseId: 'c3',
      earnedCompetencyIds: ['x'],
    });
  });

  it('derives percentage when omitted and defaults nextCourseId to null', () => {
    const p = mapProgramProgress({ data: { completedRequired: 1, totalRequired: 4 } });
    expect(p.percentage).toBe(25);
    expect(p.nextCourseId).toBeNull();
    expect(p.earnedCompetencyIds).toEqual([]);
  });
});
