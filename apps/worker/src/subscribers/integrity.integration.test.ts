import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { EventEnvelope } from '@repo/jobs';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { handleSubmissionReceived } from './integrity';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const envelope = (
  tenantId: string,
  payload: { submissionId: string; assessmentId: string; learnerId: string },
): EventEnvelope =>
  ({
    eventType: 'SubmissionReceived',
    tenantId,
    aggregateId: payload.submissionId,
    correlationId: randomUUID(),
    payload,
  }) as unknown as EventEnvelope;

const seed = async (
  db: ReturnType<typeof createTestClient>,
  opts: { originalityEnabled: boolean; textResponse?: string },
) => {
  const tenantId = randomUUID();
  const assessmentId = randomUUID();
  const submissionId = randomUUID();
  const learnerId = randomUUID();
  const courseId = randomUUID();
  const questionId = randomUUID();
  // Submission has no FK relations (mirrors how the course-completed test seeds only what it reads).
  await db.submission.create({
    data: {
      id: submissionId,
      tenantId,
      assessmentId,
      courseId,
      learnerId,
      attemptNumber: 1,
      answers: [{ questionId, response: [opts.textResponse ?? 'an essay'] }],
      fileAssetIds: [],
      status: 'submitted',
    },
  });
  await db.integrityPolicy.create({
    data: {
      id: randomUUID(),
      tenantId,
      assessmentId,
      monitoringRequired: false,
      originalityEnabled: opts.originalityEnabled,
      corpus: 'external_only',
      flagSimilarityPct: 80,
      holdFlagged: true,
      providerUnavailableStance: 'fail_closed',
    },
  });
  return { tenantId, assessmentId, submissionId, learnerId, questionId };
};

describe.skipIf(!hasTestDb)('045 worker SubmissionReceived → originality subscriber', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('a dispatched SubmissionReceived attaches a report off the request path; re-runs yield one report', async () => {
    const s = await seed(db, { originalityEnabled: true });
    const handle = handleSubmissionReceived(db);
    await handle(envelope(s.tenantId, s));
    // a redelivery (same correlationId) is a runOnce no-op; a fresh one is upsert-idempotent
    await handle(envelope(s.tenantId, s));

    const reports = await db.integrityReport.count({
      where: { tenantId: s.tenantId, submissionId: s.submissionId },
    });
    const results = await db.originalityResult.count({
      where: { tenantId: s.tenantId, submissionId: s.submissionId },
    });
    expect(reports).toBe(1);
    expect(results).toBe(1);
  });

  it('FAIL-CLOSED: an incomplete check records incomplete + holds the report (never auto-clean)', async () => {
    const s = await seed(db, { originalityEnabled: true, textResponse: '__FORCE_INCOMPLETE__' });
    await handleSubmissionReceived(db)(envelope(s.tenantId, s));
    const report = await db.integrityReport.findFirstOrThrow({
      where: { tenantId: s.tenantId, submissionId: s.submissionId },
    });
    expect(report.holdState).toBe('held');
    expect(report.originalityState).toBe('incomplete');
  });

  it('originality disabled by policy attaches no report', async () => {
    const s = await seed(db, { originalityEnabled: false });
    await handleSubmissionReceived(db)(envelope(s.tenantId, s));
    const reports = await db.integrityReport.count({ where: { tenantId: s.tenantId } });
    expect(reports).toBe(0);
  });
});
