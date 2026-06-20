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
import { DEFAULT_PURPOSES } from '../consent/domain/purpose';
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
import { IntegrityHoldError, ProctoringConsentRequiredError } from './domain/errors';
import { FakeOriginalityProvider, FakeProctoringProvider } from './infrastructure/fake-providers';
import { IntegrityPiiAdapter } from './infrastructure/integrity-pii.adapter';
import { PrismaIntegrityRepository } from './infrastructure/prisma-integrity.repository';
import { PrismaPeerCorpusLookup } from './infrastructure/prisma-peer-corpus.lookup';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const ids = { uuid: () => randomUUID() };
const clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };
const policy = new PolicyService();

let consentGranted = true;
const consent = { isGranted: async () => consentGranted } as unknown as ConsentService;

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

const build = async (
  tenantId: string,
  owner: Principal,
  opts: { monitoring?: boolean; originality?: boolean; textResponse?: string } = {},
) => {
  const c = await courses.create(owner, { title: 'C', description: 'd' });
  await courses.setSections(owner, c.id, [{ title: 'S' }]);
  await courses.publish(owner, c.id);
  const a = await assessments.create(owner, c.id, 'Quiz');
  await assessments.setQuestions(owner, a.id, [
    { type: 'long_text', prompt: 'Essay', correctAnswers: [], points: 10 },
  ]);
  await assessments.publish(owner, a.id);
  const qs = (await assessments.getForAuthor(owner, a.id)).questions;
  const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
  await enrollments.enroll(learner, c.id);
  await integrity.setPolicy(owner, a.id, {
    monitoringRequired: opts.monitoring ?? false,
    originalityEnabled: opts.originality ?? true,
    corpus: 'external_only',
    flagSimilarityPct: 80,
    holdFlagged: true,
    providerUnavailableStance: 'fail_closed',
  });
  const sub = await submissions.submit(learner, a.id, {
    answers: [{ questionId: qs[0]!.id, response: [opts.textResponse ?? 'an essay'] }],
  });
  return { assessmentId: a.id, submissionId: sub.id, learner, questionId: qs[0]!.id };
};

describe.skipIf(!hasTestDb)(
  '045 academic-integrity safety invariants (Art. II/IV/V/VI — GATE)',
  () => {
    const db = createTestClient();
    beforeEach(async () => {
      await resetDatabase(db);
      consentGranted = true;
    });
    afterAll(async () => {
      await db.$disconnect();
    });

    it('BIOMETRIC-PROCTORING-REQUIRES-LEARNER-CONSENT: an org-mandated monitored attempt cannot capture without the learner’s own consent', async () => {
      const tenantId = randomUUID();
      const owner = instructor(tenantId);
      const built = await build(tenantId, owner, { monitoring: true });
      // The org policy mandates monitoring — but the individual learner has NOT consented.
      consentGranted = false;
      await expect(
        integrity.startMonitoredAttempt(built.learner, built.assessmentId),
      ).rejects.toBeInstanceOf(ProctoringConsentRequiredError);
      // No provider session, no monitoring record — nothing was captured (SC-006).
      const captured = await db.attemptMonitoringRecord.count({ where: { tenantId } });
      expect(captured).toBe(0);
    });

    it('PROVIDER-DOWN-FAILS-CLOSED: an incomplete check holds the submission from auto-grade — never auto-clean', async () => {
      const tenantId = randomUUID();
      const owner = instructor(tenantId);
      const built = await build(tenantId, owner, { textResponse: '__FORCE_INCOMPLETE__' });
      await integrity.runOriginality(tenantId, built.submissionId);
      const report = await db.integrityReport.findFirstOrThrow({
        where: { tenantId, submissionId: built.submissionId },
      });
      expect(report.holdState).toBe('held');
      expect(report.originalityState).toBe('incomplete'); // recorded, never dropped
      // the 019-facing gate refuses to auto-grade
      await expect(gate.assertGradable(tenantId, built.submissionId)).rejects.toBeInstanceOf(
        IntegrityHoldError,
      );
      // only a grader acknowledge clears it
      await integrity.acknowledgeReport(owner, built.submissionId);
      await expect(gate.assertGradable(tenantId, built.submissionId)).resolves.toBeUndefined();
    });

    it('PEER-CORPUS-OPT-IN-ONLY: with the default external-only corpus, no peer-corpus comparison occurs', async () => {
      const tenantId = randomUUID();
      const owner = instructor(tenantId);
      const built = await build(tenantId, owner, { originality: true });
      // policy corpus is external_only (the default we set in build) — peer corpus is never consulted.
      let peerConsulted = false;
      const spyingPeer = {
        corpusRef: async () => {
          peerConsulted = true;
          return 'peer:x';
        },
      };
      const svc = new IntegrityService(
        repo,
        assessments,
        submissions,
        consent,
        new MediaAvailabilityAdapter(),
        new FakeProctoringProvider(),
        new FakeOriginalityProvider(),
        spyingPeer,
        ids,
        clock,
        audit,
      );
      await svc.runOriginality(tenantId, built.submissionId);
      expect(peerConsulted).toBe(false); // no corpus comparison without opt-in (FR-015)

      // Now opt in (external_plus_peer) and confirm the peer ref IS consulted, and stays tenant-scoped.
      await integrity.setPolicy(owner, built.assessmentId, {
        monitoringRequired: false,
        originalityEnabled: true,
        corpus: 'external_plus_peer',
        flagSimilarityPct: 80,
        holdFlagged: true,
        providerUnavailableStance: 'fail_closed',
      });
      let consultedTenant = '';
      const tenantScopedPeer = {
        corpusRef: async (t: string) => {
          consultedTenant = t;
          return `peer:${t}`;
        },
      };
      const svc2 = new IntegrityService(
        repo,
        assessments,
        submissions,
        consent,
        new MediaAvailabilityAdapter(),
        new FakeProctoringProvider(),
        new FakeOriginalityProvider(),
        tenantScopedPeer,
        ids,
        clock,
        audit,
      );
      await svc2.runOriginality(tenantId, built.submissionId);
      expect(consultedTenant).toBe(tenantId); // tenant-scoped, never cross-org
    });

    it('INTEGRITY-ARTIFACTS-ERASABLE: a subject erasure scrubs raw signals + matched-source detail, retaining rows for audit', async () => {
      const tenantId = randomUUID();
      const owner = instructor(tenantId);
      const built = await build(tenantId, owner);
      await integrity.runOriginality(tenantId, built.submissionId);
      // attach a monitoring record + anomaly detail to the learner
      await db.attemptMonitoringRecord.create({
        data: {
          id: randomUUID(),
          tenantId,
          assessmentId: built.assessmentId,
          submissionId: built.submissionId,
          learnerId: built.learner.accountId,
          providerSessionRef: 'proctor-abc',
          consentRecorded: true,
          rawSignals: [{ type: 'no_face', detail: 'secret biometric note' }],
          status: 'completed',
        },
      });
      const report = await db.integrityReport.findFirstOrThrow({
        where: { tenantId, submissionId: built.submissionId },
      });
      await db.anomalyFlag.create({
        data: {
          id: randomUUID(),
          tenantId,
          reportId: report.id,
          submissionId: built.submissionId,
          kind: 'no_face',
          detail: 'biometric anomaly detail',
        },
      });

      const eraser = new IntegrityPiiAdapter();
      await eraser.erase(tenantId, built.learner.accountId);

      const mon = await db.attemptMonitoringRecord.findFirstOrThrow({
        where: { tenantId, learnerId: built.learner.accountId },
      });
      expect(mon.providerSessionRef).toBeNull();
      expect(mon.rawSignals).toEqual([]); // raw biometric signals scrubbed
      const flag = await db.anomalyFlag.findFirstOrThrow({
        where: { tenantId, reportId: report.id },
      });
      expect(flag.detail).toBeNull(); // free-text detail scrubbed
      const results = await db.originalityResult.findMany({
        where: { tenantId, submissionId: built.submissionId },
      });
      for (const r of results) expect(r.matchedSources).toEqual([]); // matched-source detail scrubbed
      // rows retained for grading/audit consistency
      const reportStill = await db.integrityReport.count({ where: { tenantId, id: report.id } });
      expect(reportStill).toBe(1);
    });

    it('TENANT-ISOLATION: a report/policy/result in one org is invisible to another, and uniques are per-tenant', async () => {
      const tenantA = randomUUID();
      const tenantB = randomUUID();
      const a = await build(tenantA, instructor(tenantA));
      await integrity.runOriginality(tenantA, a.submissionId);
      // a different tenant reading by the same submissionId sees nothing
      const crossReport = await repo.findReport(tenantB, a.submissionId);
      expect(crossReport).toBeNull();
      const crossPolicy = await repo.findPolicy(tenantB, a.assessmentId);
      expect(crossPolicy).toBeNull();
      // direct row check: every integrity row carries tenantA, none tenantB
      const bRows = await db.integrityReport.count({ where: { tenantId: tenantB } });
      expect(bRows).toBe(0);
    });

    it('ONE-REPORT-PER-SUBMISSION: the unique key enforces exactly one report + one result per answerRef under re-derivation', async () => {
      const tenantId = randomUUID();
      const owner = instructor(tenantId);
      const built = await build(tenantId, owner);
      for (let i = 0; i < 5; i++) await integrity.runOriginality(tenantId, built.submissionId);
      const reports = await db.integrityReport.count({
        where: { tenantId, submissionId: built.submissionId },
      });
      const results = await db.originalityResult.count({
        where: {
          tenantId,
          submissionId: built.submissionId,
          answerRef: `text:${built.questionId}`,
        },
      });
      expect(reports).toBe(1);
      expect(results).toBe(1);
      // the unique index itself rejects a duplicate insert
      const rep = await db.integrityReport.findFirstOrThrow({
        where: { tenantId, submissionId: built.submissionId },
      });
      await expect(
        db.integrityReport.create({
          data: {
            id: randomUUID(),
            tenantId,
            submissionId: built.submissionId,
            assessmentId: rep.assessmentId,
          },
        }),
      ).rejects.toBeTruthy();
    });

    it('CONSENT-PURPOSES-SEEDED: proctoring_capture + originality_external are in the gated catalogue', () => {
      const gated = new Set(DEFAULT_PURPOSES.filter((p) => p.gated).map((p) => p.key));
      expect(gated.has('proctoring_capture')).toBe(true);
      expect(gated.has('originality_external')).toBe(true);
    });
  },
);
