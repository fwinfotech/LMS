import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 044 schema-level safety invariants (Art. II/IV) — the DB enforces the uniqueness the application relies
 * on: VERSION-MONOTONICITY, DRAW-FIXED-PER-ATTEMPT, ONE-RUBRIC-GRADE, ONE-LEVEL-PER-CRITERION.
 */
describe.skipIf(!hasTestDb)('044 schema constraints', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('VERSION-MONOTONICITY: (bankItemId, versionNumber) is unique', async () => {
    const tenantId = randomUUID();
    const bankItemId = randomUUID();
    await db.bankItem.create({ data: { id: bankItemId, tenantId, authorId: randomUUID() } });
    await db.bankItemVersion.create({
      data: { tenantId, bankItemId, versionNumber: 1, type: 'short_text', prompt: 'p' },
    });
    await expect(
      db.bankItemVersion.create({
        data: { tenantId, bankItemId, versionNumber: 1, type: 'short_text', prompt: 'dup' },
      }),
    ).rejects.toThrow();
  });

  it('DRAW-FIXED-PER-ATTEMPT: (tenant, submission, pool) is unique', async () => {
    const tenantId = randomUUID();
    const submissionId = randomUUID();
    const poolId = randomUUID();
    await db.attemptSelection.create({
      data: { tenantId, submissionId, poolId, selectedQuestionIds: [randomUUID()] },
    });
    await expect(
      db.attemptSelection.create({
        data: { tenantId, submissionId, poolId, selectedQuestionIds: [randomUUID()] },
      }),
    ).rejects.toThrow();
  });

  it('ONE-RUBRIC-GRADE: (tenant, submission, rubric) is unique', async () => {
    const tenantId = randomUUID();
    const submissionId = randomUUID();
    const rubricId = randomUUID();
    await db.rubricAssessment.create({
      data: { tenantId, submissionId, rubricId, gradedBy: randomUUID() },
    });
    await expect(
      db.rubricAssessment.create({
        data: { tenantId, submissionId, rubricId, gradedBy: randomUUID() },
      }),
    ).rejects.toThrow();
  });

  it('ONE-LEVEL-PER-CRITERION: (rubricAssessmentId, criterionId) is unique', async () => {
    const tenantId = randomUUID();
    const ra = await db.rubricAssessment.create({
      data: {
        tenantId,
        submissionId: randomUUID(),
        rubricId: randomUUID(),
        gradedBy: randomUUID(),
      },
    });
    const criterionId = randomUUID();
    await db.rubricCriterionScore.create({
      data: { tenantId, rubricAssessmentId: ra.id, criterionId, levelId: randomUUID() },
    });
    await expect(
      db.rubricCriterionScore.create({
        data: { tenantId, rubricAssessmentId: ra.id, criterionId, levelId: randomUUID() },
      }),
    ).rejects.toThrow();
  });

  it('TENANT-ISOLATION: a bank item is only found under its own tenant', async () => {
    const tenantA = randomUUID();
    const id = randomUUID();
    await db.bankItem.create({ data: { id, tenantId: tenantA, authorId: randomUUID() } });
    const wrongTenant = await db.bankItem.findFirst({ where: { id, tenantId: randomUUID() } });
    expect(wrongTenant).toBeNull();
  });
});
