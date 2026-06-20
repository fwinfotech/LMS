import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { RubricIncompleteError, RubricLevelMismatchError } from '../../rubrics/domain/errors';
import type { RubricData } from '../../rubrics/domain/rubric';
import { GradingService } from './grading.service';

const me: Principal = { accountId: 'inst', tenantId: 't1', role: 'instructor' };
const submissionId = 'sub1';

const rubric: RubricData = {
  id: 'r1',
  tenantId: 't1',
  authorId: 'inst',
  name: 'R',
  criteria: [
    {
      id: 'c1',
      position: 0,
      label: 'Clarity',
      weight: 2,
      levels: [
        { id: 'l0', position: 0, label: 'Good', points: 4 },
        { id: 'l1', position: 1, label: 'Poor', points: 0 },
      ],
    },
  ],
};

const build = (over: { submissionPresent?: boolean; owns?: boolean; rubricPresent?: boolean }) => {
  const submissions = {
    rawById: vi.fn(async () =>
      over.submissionPresent === false ? null : { assessmentId: 'a1', answers: [] },
    ),
  };
  const assessments = {
    getForAuthor: vi.fn(async () => {
      if (over.owns === false) throw new ForbiddenError('not owner');
      return { questions: [] };
    }),
    getSnapshotForAuthor: vi.fn(),
  };
  const rubrics = {
    getData: vi.fn(async () => (over.rubricPresent === false ? null : rubric)),
  };
  const finalize = vi.fn(async () => ({
    submissionId,
    score: 8,
    maxScore: 8,
    status: 'graded',
    feedback: null,
  }));
  const rubricGrades = { finalize };
  const audit = { record: vi.fn(async () => {}) };
  const clock = { now: () => new Date('2026-06-20T00:00:00Z') };
  const idGen = { uuid: () => 'gen-id' };
  const svc = new GradingService(
    submissions as never,
    assessments as never,
    rubrics as never,
    rubricGrades as never,
    idGen as never,
    clock as never,
    audit as never,
  );
  return { svc, finalize, audit };
};

describe('044 GradingService.rubricGrade', () => {
  const validSel = [{ criterionId: 'c1', levelId: 'l0' }];

  it('computes a weighted score and finalizes + audits on the happy path', async () => {
    const { svc, finalize, audit } = build({});
    const r = await svc.rubricGrade(me, submissionId, { rubricId: 'r1', selections: validSel });
    expect(r).toMatchObject({ score: 8, maxScore: 8, status: 'graded' });
    // weighted: level 'Good' (4) × weight 2 = 8
    expect(finalize).toHaveBeenCalledOnce();
    const finalizeArg = (finalize.mock.calls[0] as unknown[])[0];
    expect(finalizeArg).toMatchObject({ score: 8, maxScore: 8 });
    expect(audit.record).toHaveBeenCalledOnce();
  });

  it('throws NotFoundError when the submission is absent (INV-9)', async () => {
    const { svc } = build({ submissionPresent: false });
    await expect(
      svc.rubricGrade(me, submissionId, { rubricId: 'r1', selections: validSel }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws ForbiddenError when the actor does not own the course', async () => {
    const { svc } = build({ owns: false });
    await expect(
      svc.rubricGrade(me, submissionId, { rubricId: 'r1', selections: validSel }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('throws NotFoundError when the rubric is absent in this org', async () => {
    const { svc } = build({ rubricPresent: false });
    await expect(
      svc.rubricGrade(me, submissionId, { rubricId: 'r1', selections: validSel }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('throws RubricIncompleteError when a criterion is missing a level (409)', async () => {
    const { svc } = build({});
    await expect(
      svc.rubricGrade(me, submissionId, { rubricId: 'r1', selections: [] }),
    ).rejects.toBeInstanceOf(RubricIncompleteError);
  });

  it('throws RubricLevelMismatchError when a level is not in its criterion (422)', async () => {
    const { svc } = build({});
    await expect(
      svc.rubricGrade(me, submissionId, {
        rubricId: 'r1',
        selections: [{ criterionId: 'c1', levelId: 'nope' }],
      }),
    ).rejects.toBeInstanceOf(RubricLevelMismatchError);
  });
});
