import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort, Clock, IdGenerator } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { ContentStandardsService } from './application/content-standards.service';
import { PackageForbiddenError, ScoreUnboundError } from './domain/errors';
import type {
  CompletionWriteBackPort,
  EnrollmentCheckPort,
  GradebookItemPort,
  GradeWriteBackPort,
  ImportQueuePort,
  JwksVerifierPort,
  LessonBlockPort,
  LrsCredentialClaims,
  LrsCredentialPort,
  LtiSignerPort,
  PackageStoragePort,
  PackageUpload,
} from './domain/ports';
import type { ScaledScore } from './domain/scaled-score';
import {
  PrismaBindingRepository,
  PrismaLaunchRepository,
  PrismaLearningRecordRepository,
  PrismaPackageRepository,
  PrismaPlacementRepository,
  PrismaScoreRepository,
  PrismaSessionRepository,
  PrismaToolRepository,
} from './infrastructure/prisma-repositories';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const db = createTestClient();
const ids: IdGenerator = { uuid: () => randomUUID() };
const clock: Clock = { now: () => new Date() };
const audit: AuditRecordPort = { record: async () => {} };

class CountingCompletion implements CompletionWriteBackPort {
  calls = 0;
  async recordCompletion(): Promise<void> {
    this.calls++;
  }
}
class CountingGrade implements GradeWriteBackPort {
  calls: Array<{ learnerId: string; attemptId: string; value: number }> = [];
  async writeBack(input: {
    learnerId: string;
    attemptId: string;
    score: ScaledScore;
  }): Promise<void> {
    this.calls.push({
      learnerId: input.learnerId,
      attemptId: input.attemptId,
      value: input.score.value,
    });
  }
}
const storage: PackageStoragePort = {
  async registerUpload(): Promise<PackageUpload> {
    return { assetId: randomUUID(), uploadUrl: 'https://up', fields: {} };
  },
  async isAvailable() {
    return true;
  },
  async signDeliveryBase() {
    return 'https://signed';
  },
};
const gradebook: GradebookItemPort = {
  async createItem() {
    return randomUUID();
  },
  async exists() {
    return true;
  },
};
const signer: LtiSignerPort = {
  async signIdToken() {
    return 'tok';
  },
};
const verifier: JwksVerifierPort = {
  async verify() {
    return {};
  },
};
const enrolled: EnrollmentCheckPort = {
  async isEnrolled() {
    return true;
  },
};
const lessonBlocks: LessonBlockPort = { async appendBlock() {} };
const importQueue: ImportQueuePort = { async enqueueImport() {} };
const lrs: LrsCredentialPort = {
  issue(c: LrsCredentialClaims) {
    return `lrs.${c.sessionId}`;
  },
  verify() {
    return null;
  },
};

const makeService = (
  completion: CountingCompletion,
  grade: CountingGrade,
): ContentStandardsService =>
  new ContentStandardsService(
    new PrismaPackageRepository(),
    new PrismaSessionRepository(),
    new PrismaLearningRecordRepository(),
    new PrismaToolRepository(),
    new PrismaPlacementRepository(),
    new PrismaLaunchRepository(),
    new PrismaBindingRepository(),
    new PrismaScoreRepository(),
    storage,
    completion,
    grade,
    gradebook,
    signer,
    verifier,
    enrolled,
    lessonBlocks,
    importQueue,
    lrs,
    new PolicyService(),
    ids,
    clock,
    audit,
  );

const seedReadyGradedPackage = async (
  tenantId: string,
  courseId: string,
  lessonId: string,
  graded = true,
): Promise<string> => {
  const id = randomUUID();
  await db.contentPackage.create({
    data: {
      id,
      tenantId,
      ownerId: randomUUID(),
      lessonId,
      courseId,
      standard: 'scorm_12',
      assetId: randomUUID(),
      entryHref: 'index.html',
      graded,
      state: 'ready',
    },
  });
  if (graded) {
    await db.gradableBinding.create({
      data: {
        id: randomUUID(),
        tenantId,
        activityType: 'package',
        activityId: id,
        gradebookItemId: randomUUID(),
      },
    });
  }
  return id;
};

describe.skipIf(!hasTestDb)('052 content-standards invariants (gate)', () => {
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('COMPLETION-WRITEBACK-IDEMPOTENT: a replayed terminal commit records 016 completion + score once', async () => {
    const completion = new CountingCompletion();
    const grade = new CountingGrade();
    const service = makeService(completion, grade);
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const lessonId = randomUUID();
    await seedReadyGradedPackage(tenantId, courseId, lessonId);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    const view = await service.openSession(learner, lessonId);

    const commit = { lessonStatus: 'passed', scoreRaw: 90, scoreMax: 100 };
    await service.commitRuntime(learner, view.session.id, commit);
    await service.commitRuntime(learner, view.session.id, commit);
    await service.commitRuntime(learner, view.session.id, commit);

    expect(completion.calls).toBe(1);
    expect(grade.calls).toHaveLength(1);
    // exactly one ScoreLine row exists (EXACTLY-ONCE-EFFECTIVE-SCORE)
    expect(await db.scoreLine.count({ where: { tenantId } })).toBe(1);
  });

  it("RUNTIME-WRITEBACK-LEARNER-SCOPED: a learner cannot commit another learner's session (no grade injection)", async () => {
    const completion = new CountingCompletion();
    const grade = new CountingGrade();
    const service = makeService(completion, grade);
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const lessonId = randomUUID();
    await seedReadyGradedPackage(tenantId, courseId, lessonId);
    const victim: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    const view = await service.openSession(victim, lessonId);

    const attacker: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    await expect(
      service.commitRuntime(attacker, view.session.id, {
        lessonStatus: 'passed',
        scoreRaw: 100,
        scoreMax: 100,
      }),
    ).rejects.toBeInstanceOf(PackageForbiddenError);
    expect(grade.calls).toHaveLength(0);
    expect(completion.calls).toBe(0);
  });

  it('MANIFEST-VALIDATED-FAIL-CLOSED: a malformed runtime payload is rejected, writing nothing', async () => {
    const completion = new CountingCompletion();
    const grade = new CountingGrade();
    const service = makeService(completion, grade);
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const lessonId = randomUUID();
    await seedReadyGradedPackage(tenantId, courseId, lessonId, false);
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    const view = await service.openSession(learner, lessonId);

    await expect(
      service.commitRuntime(learner, view.session.id, { scoreScaled: 99 }),
    ).rejects.toThrow();
    expect(completion.calls).toBe(0);
    expect(await db.scoreLine.count({ where: { tenantId } })).toBe(0);
  });

  it('FAIL-CLOSED-BINDING: a graded score for an unbound activity is rejected and never written', async () => {
    const completion = new CountingCompletion();
    const grade = new CountingGrade();
    const service = makeService(completion, grade);
    const tenantId = randomUUID();
    const courseId = randomUUID();
    const lessonId = randomUUID();
    // graded package but NO GradableBinding seeded
    const id = randomUUID();
    await db.contentPackage.create({
      data: {
        id,
        tenantId,
        ownerId: randomUUID(),
        lessonId,
        courseId,
        standard: 'scorm_12',
        assetId: randomUUID(),
        entryHref: 'index.html',
        graded: true,
        state: 'ready',
      },
    });
    const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };
    const view = await service.openSession(learner, lessonId);
    await expect(
      service.commitRuntime(learner, view.session.id, {
        lessonStatus: 'passed',
        scoreRaw: 90,
        scoreMax: 100,
      }),
    ).rejects.toBeInstanceOf(ScoreUnboundError);
    expect(grade.calls).toHaveLength(0);
    expect(await db.scoreLine.count({ where: { tenantId } })).toBe(0);
  });

  it('TENANT-ISOLATION: a package/session in org A is never visible or writable from org B', async () => {
    const completion = new CountingCompletion();
    const grade = new CountingGrade();
    const service = makeService(completion, grade);
    const orgA = randomUUID();
    const orgB = randomUUID();
    const courseId = randomUUID();
    const lessonId = randomUUID();
    await seedReadyGradedPackage(orgA, courseId, lessonId);
    const learnerA: Principal = { accountId: randomUUID(), tenantId: orgA, role: 'learner' };
    const view = await service.openSession(learnerA, lessonId);

    // a learner in org B cannot open the org-A lesson's package (no cross-org read)
    const learnerB: Principal = { accountId: randomUUID(), tenantId: orgB, role: 'learner' };
    await expect(service.openSession(learnerB, lessonId)).rejects.toThrow();

    // a session created in org A is invisible to an org-B-scoped commit (no cross-org write)
    await expect(
      service.commitRuntime(learnerB, view.session.id, { lessonStatus: 'completed' }),
    ).rejects.toThrow();
    expect(grade.calls).toHaveLength(0);
  });
});
