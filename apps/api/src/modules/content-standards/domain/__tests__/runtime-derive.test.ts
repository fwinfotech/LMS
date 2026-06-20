import { describe, expect, it } from 'vitest';

import {
  LaunchRejectedError,
  PackageForbiddenError,
  PackageNotFoundError,
  ScoreUnauthenticatedError,
  ScoreUnboundError,
  SessionNotWritableError,
  ToolAlreadyRegisteredError,
} from '../errors';
import { deriveFromScorm, deriveFromXapi } from '../runtime-derive';

describe('runtime derivation — SCORM (052)', () => {
  it('folds SCORM 1.2 lesson_status=passed into completed + passed + score', () => {
    const s = deriveFromScorm({ lessonStatus: 'passed', scoreRaw: 90, scoreMax: 100 });
    expect(s.completionStatus).toBe('completed');
    expect(s.successStatus).toBe('passed');
    expect(s.completed).toBe(true);
    expect(s.score?.value).toBeCloseTo(0.9);
  });

  it('keeps an incomplete commit non-terminal', () => {
    const s = deriveFromScorm({ lessonStatus: 'incomplete' });
    expect(s.completed).toBe(false);
    expect(s.score).toBeNull();
  });

  it('uses SCORM 2004 completion_status / success_status / score.scaled', () => {
    const s = deriveFromScorm({
      completionStatus: 'completed',
      successStatus: 'failed',
      scoreScaled: 0.3,
    });
    expect(s.completed).toBe(true);
    expect(s.successStatus).toBe('failed');
    expect(s.score?.value).toBeCloseTo(0.3);
  });
});

describe('runtime derivation — xAPI (052)', () => {
  it('derives completion + passed + score from a statement set', () => {
    const s = deriveFromXapi([
      { verbId: 'http://adlnet.gov/expapi/verbs/scored', scoreScaled: 0.75 },
      { verbId: 'http://adlnet.gov/expapi/verbs/passed', success: true },
      { verbId: 'http://adlnet.gov/expapi/verbs/completed' },
    ]);
    expect(s.completionStatus).toBe('completed');
    expect(s.successStatus).toBe('passed');
    expect(s.completed).toBe(true);
    expect(s.score?.value).toBeCloseTo(0.75);
  });

  it('marks failure from a failed verb', () => {
    const s = deriveFromXapi([{ verbId: 'http://adlnet.gov/expapi/verbs/failed' }]);
    expect(s.completionStatus).toBe('completed');
    expect(s.successStatus).toBe('failed');
  });

  it('stays incomplete with no completing verb', () => {
    const s = deriveFromXapi([{ verbId: 'http://adlnet.gov/expapi/verbs/experienced' }]);
    expect(s.completed).toBe(false);
  });
});

describe('typed errors map to their status kind (052)', () => {
  it('assigns the documented kinds', () => {
    expect(new PackageForbiddenError().kind).toBe('forbidden');
    expect(new PackageNotFoundError().kind).toBe('not_found');
    expect(new ToolAlreadyRegisteredError().kind).toBe('conflict');
    expect(new SessionNotWritableError().kind).toBe('conflict');
    expect(new ScoreUnauthenticatedError().kind).toBe('forbidden');
    expect(new ScoreUnboundError().kind).toBe('conflict');
    expect(new LaunchRejectedError().kind).toBe('forbidden');
  });
});
