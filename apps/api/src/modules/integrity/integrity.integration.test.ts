import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { AssessmentsService } from '../assessments/application/assessments.service';
import { PrismaAssessmentRepository } from '../assessments/infrastructure/prisma-assessment.repository';
import { EntitlementRegistry } from '../auth/application/entitlement.registry';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { DefaultEntitlementAdapter } from '../auth/infrastructure/default-entitlement.adapter';
import type { ConsentService } from '../consent/application/consent.service';
import { CourseContentRegistry } from '../courses/application/course-content.registry';
import { CoursesService } from '../courses/application/courses.service';
import { PrismaCourseRepository } from '../courses/infrastructure/prisma-courses.repository';
import { EnrollmentsService } from '../enrollments/application/enrollments.service';
import {
  PrismaCourseLookup,
  PrismaEnrollmentRepository,
} from '../enrollments/infrastructure/prisma-enrollment.repository';
import { MediaAvailabilityAdapter } from '../media/infrastructure/default-adapters';
import { SubmissionsService } from '../submissions/application/submissions.service';
import { PrismaSubmissionRepository } from '../submissions/infrastructure/prisma-submission.repository';
import { IntegrityService } from './application/integrity.service';
import { IntegrityGateAdapter } from './application/integrity-gate.adapter';
import { IntegrityHoldError } from './domain/errors';
import { FakeOriginalityProvider, FakeProctoringProvider } from './infrastructure/fake-providers';
import { PrismaIntegrityRepository } from './infrastructure/prisma-integrity.repository';
import { PrismaPeerCorpusLookup } from './infrastructure/prisma-peer-corpus.lookup';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

// A consent stub we can flip per test (proctoring_capture / originality_external).
let consentGranted = true;
const consent = {
  isGranted: async () => consentGranted,
} as unknown as ConsentService;

const courses = new CoursesService(
  new PrismaCourseRepository(),
  policy,
  ids,
  clock,
  audit,
  new CourseContentRegistry(),
);
const enrollments = new EnrollmentsService(
  new PrismaEnrollmentRepository(),
  new PrismaCourseLookup(),
  new DefaultEntitlementAdapter(new EntitlementRegistry()),
  policy,
  ids,
  clock,
  audit,
);
const assessments = new AssessmentsService(
  new PrismaAssessmentRepository(),
  courses,
  enrollments,
  ids,
  clock,
  audit,
  { isAllowed: async () => true },
);
const submissions = new SubmissionsService(
  new PrismaSubmissionRepository(),
  assessments,
  new MediaAvailabilityAdapter(),
  ids,
  clock,
  audit,
);
const repo = new PrismaIntegrityRepository();
const integrity = new IntegrityService(
  repo,
  assessments,
  submissions,
  consent,
  new MediaAvailabilityAdapter(),
  new FakeProctoringProvider(),
  new FakeOriginalityProvider(),
  new PrismaPeerCorpusLookup(),
  ids,
  clock,
  audit,
);
const gate = new IntegrityGateAdapter(repo);

const instructor = (tenantId: string): Principal => ({
  accountId: randomUUID(),
  tenantId,
  role: 'instructor',
});

interface Built {
  tenantId: string;
  owner: Principal;
  learner: Principal;
  assessmentId: string;
  submissionId: string;
  questionId: string;
}

const build = async (
  tenantId: string,
  owner: Principal,
  opts: { textResponse?: string } = {},
): Promise<Built> => {
  const c = await courses.create(owner, { title: 'C', description: 'd' });
  await courses.setSections(owner, c.id, [{ title: 'S' }]);
  await courses.publish(owner, c.id);
  const a = await assessments.create(owner, c.id, 'Quiz');
  await assessments.setQuestions(owner, a.id, [
    { type: 'long_text', prompt: 'Write an essay', correctAnswers: [], points: 10 },
  ]);
  await assessments.publish(owner, a.id);
  const qs = (await assessments.getForAuthor(owner, a.id)).questions;
  const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
  await enrollments.enroll(learner, c.id);
  const sub = await submissions.submit(learner, a.id, {
    answers: [{ questionId: qs[0]!.id, response: [opts.textResponse ?? 'my original essay text'] }],
  });
  return {
    tenantId,
    owner,
    learner,
    assessmentId: a.id,
    submissionId: sub.id,
    questionId: qs[0]!.id,
  };
};

describe.skipIf(!hasTestDb)('045 academic-integrity integration', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
    consentGranted = true;
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('policy upsert is replace-in-place; getPolicy returns defaults when none set', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me);
    const def = await integrity.getPolicy(me, built.assessmentId);
    expect(def).toMatchObject({
      monitoringRequired: false,
      originalityEnabled: false,
      corpus: 'external_only',
    });

    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: true,
      originalityEnabled: true,
      corpus: 'external_only',
      flagSimilarityPct: 70,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: false,
      originalityEnabled: true,
      corpus: 'external_plus_peer',
      flagSimilarityPct: 90,
      holdFlagged: false,
      providerUnavailableStance: 'proceed_ungated',
    });
    const rows = await db.integrityPolicy.count({
      where: { tenantId, assessmentId: built.assessmentId },
    });
    expect(rows).toBe(1); // replace, not append
    const got = await integrity.getPolicy(me, built.assessmentId);
    expect(got).toMatchObject({
      flagSimilarityPct: 90,
      corpus: 'external_plus_peer',
      holdFlagged: false,
    });
  });

  it('runOriginality attaches one report + one result per answer; re-running 5x yields one report', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me);
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: false,
      originalityEnabled: true,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });
    for (let i = 0; i < 5; i++) {
      await integrity.runOriginality(tenantId, built.submissionId);
    }
    const reports = await db.integrityReport.count({
      where: { tenantId, submissionId: built.submissionId },
    });
    const results = await db.originalityResult.count({
      where: { tenantId, submissionId: built.submissionId },
    });
    expect(reports).toBe(1);
    expect(results).toBe(1); // one typed answer
    const view = await integrity.getReportForGrader(me, built.submissionId);
    expect(view.results).toHaveLength(1);
    expect(view.results[0]!.answerRef).toBe(`text:${built.questionId}`);
  });

  it('FAIL-CLOSED: an incomplete provider result is persisted (not dropped) and holds the report', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me, { textResponse: '__FORCE_INCOMPLETE__' });
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: false,
      originalityEnabled: true,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });
    await integrity.runOriginality(tenantId, built.submissionId);
    const view = await integrity.getReportForGrader(me, built.submissionId);
    expect(view.results[0]!.state).toBe('incomplete'); // never dropped
    expect(view.originalityState).toBe('incomplete');
    expect(view.holdState).toBe('held'); // held from auto-grade
    // the 019-facing gate refuses
    await expect(gate.assertGradable(tenantId, built.submissionId)).rejects.toBeInstanceOf(
      IntegrityHoldError,
    );
  });

  it('grader sees the full report; learner sees only the summary and is 403d on the grader route', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me);
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: false,
      originalityEnabled: true,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });
    await integrity.runOriginality(tenantId, built.submissionId);

    const summary = await integrity.getSummaryForLearner(built.learner, built.submissionId);
    expect(Object.keys(summary).sort()).toEqual(['monitored', 'originalityChecked', 'outcome']);
    // learner cannot reach the grader report
    await expect(
      integrity.getReportForGrader(built.learner, built.submissionId),
    ).rejects.toBeTruthy();
  });

  it('acknowledge moves a held report to acknowledged + emits an outbox event; re-ack is a no-op', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me, { textResponse: '__FORCE_INCOMPLETE__' });
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: false,
      originalityEnabled: true,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });
    await integrity.runOriginality(tenantId, built.submissionId);

    const acked = await integrity.acknowledgeReport(me, built.submissionId);
    expect(acked.holdState).toBe('acknowledged');
    // hold-cleared outbox event present
    const cleared = await db.outboxEvent.count({
      where: { tenantId, eventType: 'IntegrityHoldCleared' },
    });
    expect(cleared).toBe(1);
    // re-ack is a no-op (no second event)
    await integrity.acknowledgeReport(me, built.submissionId);
    const clearedAgain = await db.outboxEvent.count({
      where: { tenantId, eventType: 'IntegrityHoldCleared' },
    });
    expect(clearedAgain).toBe(1);
    // gate now passes
    await expect(gate.assertGradable(tenantId, built.submissionId)).resolves.toBeUndefined();
  });

  it('startMonitoredAttempt: consent absent → refused, no provider session / monitoring record written', async () => {
    const tenantId = randomUUID();
    const me = instructor(tenantId);
    const built = await build(tenantId, me);
    await integrity.setPolicy(me, built.assessmentId, {
      monitoringRequired: true,
      originalityEnabled: false,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    });

    consentGranted = false;
    await expect(
      integrity.startMonitoredAttempt(built.learner, built.assessmentId),
    ).rejects.toBeTruthy();
    const before = await db.attemptMonitoringRecord.count({ where: { tenantId } });
    expect(before).toBe(0); // nothing captured

    consentGranted = true;
    const started = await integrity.startMonitoredAttempt(built.learner, built.assessmentId);
    expect(started.sessionRef).toBeTruthy();
    expect(started.lockdown).toBe(true);
    const after = await db.attemptMonitoringRecord.count({ where: { tenantId } });
    expect(after).toBe(1);
  });

  it('peer corpus lookup returns only same-tenant submissions, never another org', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const a = await build(tenantA, instructor(tenantA));
    const b = await build(tenantB, instructor(tenantB));
    const peer = new PrismaPeerCorpusLookup();
    const refA = await peer.corpusRef(tenantA, a.assessmentId);
    expect(refA.startsWith(`peer:${tenantA}:`)).toBe(true);
    // tenantB's assessment scoped under tenantA returns count 0 (no cross-org submissions)
    const crossRef = await peer.corpusRef(tenantA, b.assessmentId);
    expect(crossRef.endsWith(':0')).toBe(true);
  });
});
