import { describe, expect, it } from 'vitest';

import {
  MemberNotEligibleError,
  NonMemberPrerequisiteError,
  PrerequisiteCycleError,
  ProgramForbiddenError,
  ProgramNotCompletedError,
  ProgramNotDraftError,
  ProgramNotEnrollableError,
  ProgramNotFoundError,
  ProgramNotPublishableError,
} from './errors';

describe('051 domain errors carry machine-readable codes + the right HTTP kind', () => {
  it.each([
    [new ProgramNotFoundError(), 'PROGRAM_NOT_FOUND', 'not_found'],
    [new ProgramForbiddenError(), 'PROGRAM_FORBIDDEN', 'forbidden'],
    [new MemberNotEligibleError('c1'), 'MEMBER_NOT_ELIGIBLE', 'conflict'],
    [new ProgramNotDraftError(), 'PROGRAM_NOT_DRAFT', 'conflict'],
    [
      new ProgramNotPublishableError(['a title is required']),
      'PROGRAM_NOT_PUBLISHABLE',
      'conflict',
    ],
    [new ProgramNotEnrollableError(), 'PROGRAM_NOT_ENROLLABLE', 'forbidden'],
    [new ProgramNotCompletedError(), 'PROGRAM_NOT_COMPLETED', 'forbidden'],
    [new PrerequisiteCycleError(), 'PREREQUISITE_CYCLE', 'conflict'],
    [new NonMemberPrerequisiteError(), 'NON_MEMBER_PREREQUISITE', 'validation_failed'],
  ])('%s', (err, code, kind) => {
    expect(err.code).toBe(code);
    expect(err.kind).toBe(kind);
  });

  it('ProgramNotPublishableError names the unmet requirements in details', () => {
    const e = new ProgramNotPublishableError(['a title is required']);
    expect(e.unmet).toEqual(['a title is required']);
    expect(e.details).toEqual([{ field: 'content', message: 'a title is required' }]);
  });
});
