import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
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
  const credentials = new FakeCredentialRepo();
  const completion = new FakeCompletion();
  const grant = new FakeGrant();
  const audit = new FakeAudit();
  const svc = new ProgramsService(
    repo,
    enrollments,
    credentials,
    new FakeCourseLookup().allow('c1', 'c2'),
    completion,
    grant,
    new PolicyService(),
    seqIds(),
    fixedClock(),
    audit,
  );
  return { svc, repo, credentials, completion, grant, audit };
};

/** A published program: c1 (no prereq), c2 (requires c1), both required. */
const seedProgram = async (svc: ProgramsService): Promise<string> => {
  const p = await svc.create(author, { title: 'Track' });
  await svc.setMembers(author, p.id, [{ courseId: 'c1' }, { courseId: 'c2' }]);
  await svc.setPrerequisites(author, p.id, [{ courseId: 'c2', requiresCourseId: 'c1' }]);
  await svc.publish(author, p.id);
  return p.id;
};

describe('051 ProgramsService — evaluateCompletion (latched credential)', () => {
  let ctx: ReturnType<typeof build>;
  let programId: string;
  beforeEach(async () => {
    ctx = build();
    programId = await seedProgram(ctx.svc);
    await ctx.svc.enroll(learner, programId);
  });

  it('issues NO credential while a required member is incomplete', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c1');
    expect(ctx.credentials.rows).toHaveLength(0);
  });

  it('completing c1 unlocks + grants c2 but issues no credential yet', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c1');
    expect(ctx.grant.courseIds).toContain('c2'); // newly unlocked → granted via 015
    expect(ctx.credentials.rows).toHaveLength(0);
  });

  it('completing the last required member issues exactly one credential + one ProgramCompleted', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1', 'c2');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c2');
    expect(ctx.credentials.rows).toHaveLength(1);
    expect(ctx.credentials.completedEvents).toEqual([programId]);
    expect(ctx.audit.records.filter((r) => r.action === 'program-credential.issued')).toHaveLength(
      1,
    );
  });

  it('re-evaluation returns the same credential and emits no second event (idempotent)', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1', 'c2');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c2');
    const serial = ctx.credentials.rows[0]?.serial;
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c2');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c2');
    expect(ctx.credentials.rows).toHaveLength(1);
    expect(ctx.credentials.rows[0]?.serial).toBe(serial);
    expect(ctx.credentials.completedEvents).toHaveLength(1);
  });

  it('LATCH: once issued, removing a required member does NOT revoke or re-evaluate the credential', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1', 'c2');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c2');
    expect(ctx.credentials.rows).toHaveLength(1);

    // The author removes c2 from the program AFTER issuance (member set now just c1).
    const stored = ctx.repo.store.get(programId);
    stored?.program.setMembers([{ courseId: 'c1' }]);

    // Re-evaluating is a pure no-op — the credential survives unchanged (FR-018).
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'c1');
    expect(ctx.credentials.rows).toHaveLength(1);
    expect(ctx.credentials.completedEvents).toHaveLength(1);
  });

  it('does nothing for a program that does not contain the completed course', async () => {
    ctx.completion.complete('t1', 'learner1', 'c1', 'c2');
    await ctx.svc.evaluateCompletion('t1', 'learner1', 'unrelated-course');
    expect(ctx.credentials.rows).toHaveLength(0);
  });
});
