import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import {
  MemberNotEligibleError,
  NonMemberPrerequisiteError,
  PrerequisiteCycleError,
  ProgramForbiddenError,
  ProgramNotDraftError,
} from '../domain/errors';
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
const otherAuthor: Principal = { accountId: 'author2', tenantId: 't1', role: 'instructor' };

const build = (lookup = new FakeCourseLookup()) => {
  const repo = new FakeProgramRepo();
  const enrollments = new FakeEnrollmentRepo();
  const credentials = new FakeCredentialRepo();
  const completion = new FakeCompletion();
  const grant = new FakeGrant();
  const audit = new FakeAudit();
  const svc = new ProgramsService(
    repo,
    enrollments,
    credentials,
    lookup,
    completion,
    grant,
    new PolicyService(),
    seqIds(),
    fixedClock(),
    audit,
  );
  return { svc, repo, lookup };
};

describe('051 ProgramsService — authoring', () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build(new FakeCourseLookup().allow('c1', 'c2', 'c3'));
  });

  it('creates a draft program owned by the author', async () => {
    const v = await ctx.svc.create(author, { title: 'Track' });
    expect(v.lifecycleState).toBe('draft');
    expect(v.ownerId).toBe('author1');
  });

  it('refuses to author for an instructor managing a program they do not own', async () => {
    const v = await ctx.svc.create(author, { title: 'Track' });
    await expect(ctx.svc.update(otherAuthor, v.id, { title: 'x' })).rejects.toBeInstanceOf(
      ProgramForbiddenError,
    );
  });

  it('sets ordered members and rejects an unpublished/foreign member course', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    const v = await ctx.svc.setMembers(author, p.id, [
      { courseId: 'c1' },
      { courseId: 'c2', required: false },
    ]);
    expect(v.members).toEqual([
      { courseId: 'c1', position: 0, required: true },
      { courseId: 'c2', position: 1, required: false },
    ]);
    await expect(
      ctx.svc.setMembers(author, p.id, [{ courseId: 'not-eligible' }]),
    ).rejects.toBeInstanceOf(MemberNotEligibleError);
  });

  it('refuses to edit membership of a published program', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }]);
    await ctx.svc.publish(author, p.id);
    await expect(ctx.svc.setMembers(author, p.id, [{ courseId: 'c2' }])).rejects.toBeInstanceOf(
      ProgramNotDraftError,
    );
  });

  it('rejects a cyclic or non-member prerequisite edge set', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }, { courseId: 'c2' }]);
    await expect(
      ctx.svc.setPrerequisites(author, p.id, [
        { courseId: 'c1', requiresCourseId: 'c2' },
        { courseId: 'c2', requiresCourseId: 'c1' },
      ]),
    ).rejects.toBeInstanceOf(PrerequisiteCycleError);
    await expect(
      ctx.svc.setPrerequisites(author, p.id, [{ courseId: 'c1', requiresCourseId: 'cX' }]),
    ).rejects.toBeInstanceOf(NonMemberPrerequisiteError);
  });

  it('accepts a valid prerequisite edge set', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }, { courseId: 'c2' }]);
    await expect(
      ctx.svc.setPrerequisites(author, p.id, [{ courseId: 'c2', requiresCourseId: 'c1' }]),
    ).resolves.toBeDefined();
  });

  it('rejects a competency mapping a non-member course', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }]);
    await expect(
      ctx.svc.setCompetencies(author, p.id, [{ name: 'Skill', courseIds: ['cX'] }]),
    ).rejects.toBeInstanceOf(NonMemberPrerequisiteError);
    await expect(
      ctx.svc.setCompetencies(author, p.id, [{ name: 'Skill', courseIds: ['c1'] }]),
    ).resolves.toBeDefined();
  });
});
