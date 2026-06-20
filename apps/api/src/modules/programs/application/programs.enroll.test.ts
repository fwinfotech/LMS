import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { ProgramForbiddenError } from '../domain/errors';
import { ProgramsService } from './programs.service';
import {
  FakeAudit,
  FakeCompletion,
  FakeCourseLookup,
  FakeCredentialRepo,
  FakeEnrollmentRepo,
  FakeGrant,
  FakeProgramRepo,
  fixedClock,
  seqIds,
} from './test-fakes';

const author: Principal = { accountId: 'author1', tenantId: 't1', role: 'instructor' };
const learner: Principal = { accountId: 'learner1', tenantId: 't1', role: 'learner' };

const build = () => {
  const repo = new FakeProgramRepo();
  const enrollments = new FakeEnrollmentRepo();
  const completion = new FakeCompletion();
  const grant = new FakeGrant();
  const svc = new ProgramsService(
    repo,
    enrollments,
    new FakeCredentialRepo(),
    new FakeCourseLookup().allow('c1', 'c2'),
    completion,
    grant,
    new PolicyService(),
    seqIds(),
    fixedClock(),
    new FakeAudit(),
  );
  return { svc, enrollments, completion, grant };
};

/** A published program: c1 (no prereq), c2 (requires c1). */
const seedProgram = async (svc: ProgramsService): Promise<string> => {
  const p = await svc.create(author, { title: 'Track' });
  await svc.setMembers(author, p.id, [{ courseId: 'c1' }, { courseId: 'c2' }]);
  await svc.setPrerequisites(author, p.id, [{ courseId: 'c2', requiresCourseId: 'c1' }]);
  await svc.publish(author, p.id);
  return p.id;
};

describe('051 ProgramsService — enroll + progress', () => {
  let ctx: ReturnType<typeof build>;
  let programId: string;
  beforeEach(async () => {
    ctx = build();
    programId = await seedProgram(ctx.svc);
  });

  it('re-enrolling yields exactly one active enrollment', async () => {
    await ctx.svc.enroll(learner, programId);
    await ctx.svc.enroll(learner, programId);
    await ctx.svc.enroll(learner, programId);
    expect(ctx.enrollments.rows).toHaveLength(1);
    expect(ctx.enrollments.rows[0]?.status).toBe('active');
  });

  it('grants only no-prereq members at enroll; a still-gated member is never granted', async () => {
    await ctx.svc.enroll(learner, programId);
    // c1 unlocked (no prereq) → granted; c2 gated on c1 → NOT granted
    expect(ctx.grant.courseIds).toEqual(['c1']);
    expect(ctx.grant.courseIds).not.toContain('c2');
  });

  it('progress reflects the required set and never exceeds 100', async () => {
    await ctx.svc.enroll(learner, programId);
    let p = await ctx.svc.getProgress(learner, programId);
    expect(p).toMatchObject({
      percentage: 0,
      completedRequired: 0,
      totalRequired: 2,
      nextCourseId: 'c1',
    });

    ctx.completion.complete('t1', 'learner1', 'c1');
    p = await ctx.svc.getProgress(learner, programId);
    expect(p).toMatchObject({
      percentage: 50,
      completedRequired: 1,
      totalRequired: 2,
      nextCourseId: 'c2',
    });

    ctx.completion.complete('t1', 'learner1', 'c2');
    p = await ctx.svc.getProgress(learner, programId);
    expect(p.percentage).toBe(100);
    expect(p.nextCourseId).toBeNull();
  });

  it('refuses a progress read for a learner who is not enrolled', async () => {
    await expect(ctx.svc.getProgress(learner, programId)).rejects.toBeInstanceOf(
      ProgramForbiddenError,
    );
  });

  it('refuses to enroll in a non-existent or unpublished program', async () => {
    const draft = await ctx.svc.create(author, { title: 'Draft' });
    await expect(ctx.svc.enroll(learner, draft.id)).rejects.toThrow();
  });
});
