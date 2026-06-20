import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import { ProgramNotPublishableError } from '../domain/errors';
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

const build = () => {
  const repo = new FakeProgramRepo();
  const audit = new FakeAudit();
  const svc = new ProgramsService(
    repo,
    new FakeEnrollmentRepo(),
    new FakeCredentialRepo(),
    new FakeCourseLookup().allow('c1'),
    new FakeCompletion(),
    new FakeGrant(),
    new PolicyService(),
    seqIds(),
    fixedClock(),
    audit,
  );
  return { svc, repo, audit };
};

describe('051 ProgramsService — publish/unpublish', () => {
  let ctx: ReturnType<typeof build>;
  beforeEach(() => {
    ctx = build();
  });

  it('refuses to publish an empty (no-member) program', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await expect(ctx.svc.publish(author, p.id)).rejects.toBeInstanceOf(ProgramNotPublishableError);
  });

  it('publishes a titled program with a member and writes one audit record', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }]);
    const v = await ctx.svc.publish(author, p.id);
    expect(v.lifecycleState).toBe('published');
    expect(v.publishedAt).not.toBeNull();
    expect(ctx.audit.records.filter((r) => r.action === 'program.published')).toHaveLength(1);
  });

  it('re-publishing emits no second audit record (idempotent)', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }]);
    await ctx.svc.publish(author, p.id);
    await ctx.svc.publish(author, p.id);
    expect(ctx.audit.records.filter((r) => r.action === 'program.published')).toHaveLength(1);
  });

  it('unpublish returns the program to draft', async () => {
    const p = await ctx.svc.create(author, { title: 'Track' });
    await ctx.svc.setMembers(author, p.id, [{ courseId: 'c1' }]);
    await ctx.svc.publish(author, p.id);
    const v = await ctx.svc.unpublish(author, p.id);
    expect(v.lifecycleState).toBe('draft');
  });
});
