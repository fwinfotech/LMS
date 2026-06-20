import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import {
  PrismaBindingRepository,
  PrismaLaunchRepository,
  PrismaLearningRecordRepository,
  PrismaPackageRepository,
  PrismaScoreRepository,
  PrismaSessionRepository,
} from '../infrastructure/prisma-repositories';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const db = createTestClient();

describe.skipIf(!hasTestDb)('052 repositories (integration)', () => {
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('PackageRepository round-trips tenant-scoped and resolves by lesson', async () => {
    const repo = new PrismaPackageRepository();
    const tenantId = randomUUID();
    const id = randomUUID();
    const lessonId = randomUUID();
    await repo.create({
      id,
      tenantId,
      ownerId: randomUUID(),
      lessonId,
      courseId: randomUUID(),
      standard: 'scorm_12',
      assetId: randomUUID(),
      manifest: null,
      entryHref: null,
      graded: false,
    });
    expect((await repo.findById(tenantId, id))?.id).toBe(id);
    expect(await repo.findById(randomUUID(), id)).toBeNull(); // cross-tenant
    expect((await repo.findByLesson(tenantId, lessonId))?.id).toBe(id);
  });

  it('SessionRepository find-or-create resumes the same attempt', async () => {
    const repo = new PrismaSessionRepository();
    const args = {
      tenantId: randomUUID(),
      packageId: randomUUID(),
      lessonId: randomUUID(),
      courseId: randomUUID(),
      learnerId: randomUUID(),
    };
    const first = await repo.findOrCreate({ id: randomUUID(), ...args });
    const second = await repo.findOrCreate({ id: randomUUID(), ...args });
    expect(second.id).toBe(first.id);
  });

  it('ScoreRepository upsert is idempotent on (tenant, attempt, item)', async () => {
    const repo = new PrismaScoreRepository();
    const tenantId = randomUUID();
    const attemptId = randomUUID();
    const gradebookItemId = randomUUID();
    const r1 = await repo.upsert({
      id: randomUUID(),
      tenantId,
      attemptId,
      gradebookItemId,
      scoreScaled: 0.7,
    });
    expect(r1.shouldWriteBack).toBe(true);
    await repo.markFinalized(tenantId, attemptId, gradebookItemId);
    // replay of the SAME finalized score is a no-op
    const r2 = await repo.upsert({
      id: randomUUID(),
      tenantId,
      attemptId,
      gradebookItemId,
      scoreScaled: 0.7,
    });
    expect(r2.shouldWriteBack).toBe(false);
    // a superseding score writes back again (latest authenticated result), still one row
    const r3 = await repo.upsert({
      id: randomUUID(),
      tenantId,
      attemptId,
      gradebookItemId,
      scoreScaled: 0.9,
    });
    expect(r3.shouldWriteBack).toBe(true);
    expect(await db.scoreLine.count({ where: { tenantId } })).toBe(1);
  });

  it('BindingRepository enforces exactly one binding per activity', async () => {
    const repo = new PrismaBindingRepository();
    const tenantId = randomUUID();
    const activityId = randomUUID();
    await repo.create({
      id: randomUUID(),
      tenantId,
      activityType: 'tool',
      activityId,
      gradebookItemId: randomUUID(),
      autoCreated: true,
    });
    const found = await repo.find(tenantId, 'tool', activityId);
    expect(found?.activityId).toBe(activityId);
    await expect(
      repo.create({
        id: randomUUID(),
        tenantId,
        activityType: 'tool',
        activityId,
        gradebookItemId: randomUUID(),
        autoCreated: true,
      }),
    ).rejects.toThrow();
  });

  it('LaunchRepository nonce is unique and resolvable system-wide', async () => {
    const repo = new PrismaLaunchRepository();
    const tenantId = randomUUID();
    const nonce = randomUUID();
    const id = randomUUID();
    await repo.create({
      id,
      tenantId,
      placementId: randomUUID(),
      learnerId: randomUUID(),
      nonce,
      state: 's',
      status: 'initiated',
    });
    expect((await repo.findByNonce(nonce))?.id).toBe(id);
    expect((await repo.findByIdSystem(id))?.tenantId).toBe(tenantId);
  });

  it('LearningRecordRepository appends and lists per session', async () => {
    const repo = new PrismaLearningRecordRepository();
    const tenantId = randomUUID();
    const sessionId = randomUUID();
    await repo.append({
      id: randomUUID(),
      tenantId,
      packageSessionId: sessionId,
      actorMbox: 'mailto:a@b.com',
      verbId: 'http://adlnet.gov/expapi/verbs/completed',
      statement: { ok: true },
    });
    const rows = await repo.listForSession(tenantId, sessionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.verbId).toContain('completed');
  });
});
