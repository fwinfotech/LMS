import { randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { appendToOutbox, type EventEnvelope, runOnce } from '@repo/jobs';

type DbClient = ReturnType<typeof getClient>;

/**
 * 045 academic-integrity worker subscriber (Art. VII/XIV). The SINGLE owner of `SubmissionReceived` for
 * originality: when an originality-enabled submission is received, it scores each checkable answer through
 * a deterministic stub and assembles exactly ONE integrity report off the learner's hand-in path (SC-002).
 *
 * It is self-contained (plain `@repo/*` deps only) like the established `course-completed`/`gst`
 * subscribers — the authoritative, unit-tested pipeline lives in `apps/api/src/modules/integrity`
 * (`IntegrityService.runOriginality`); this mirrors its fail-closed rules so neither path silently
 * passes a submission as clean. Idempotent: `runOnce` dedups the redelivery, and the report/results are
 * upserted on `(tenant, submission[, answerRef])` so a re-run yields one report (FR-011).
 *
 * Provider-down policy (FR-014): a stub answer that cannot be scored is recorded `incomplete` (never
 * dropped); under the assessment's `fail_closed` stance any incomplete check HOLDS the report from
 * auto-grading — the 019 gate then refuses the auto-grade until a grader acknowledges.
 */

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface SubmissionReceivedPayload {
  readonly submissionId: string;
  readonly assessmentId: string;
  readonly learnerId: string;
}

const isPayload = (p: unknown): p is SubmissionReceivedPayload =>
  typeof p === 'object' &&
  p !== null &&
  typeof (p as Record<string, unknown>).submissionId === 'string' &&
  typeof (p as Record<string, unknown>).assessmentId === 'string';

const clampPct = (n: number): number =>
  Number.isNaN(n) ? 0 : Math.min(100, Math.max(0, Math.round(n)));

const stableHashPct = (s: string): number => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 101;
};

interface Checkable {
  readonly answerRef: string;
  readonly content: string;
  readonly assetId?: string;
}

/** One checkable per typed answer + one per uploaded file asset (mirrors api `collectCheckableAnswers`). */
const collect = (
  answers: ReadonlyArray<{ questionId: string; response: unknown[] }>,
  fileAssetIds: readonly string[],
): Checkable[] => {
  const out: Checkable[] = [];
  for (const a of answers) {
    const text = (a.response ?? [])
      .filter((r): r is string => typeof r === 'string')
      .join('\n')
      .trim();
    if (text.length > 0) out.push({ answerRef: `text:${a.questionId}`, content: text });
  }
  for (const assetId of fileAssetIds) {
    out.push({ answerRef: `file:${assetId}`, content: `file:${assetId}`, assetId });
  }
  return out;
};

interface ScoredResult {
  readonly answerRef: string;
  readonly similarityPct: number | null;
  readonly state: 'complete' | 'incomplete';
}

const deriveRisk = (
  results: readonly ScoredResult[],
  flagSimilarityPct: number,
  stance: string,
): 'clear' | 'low' | 'medium' | 'high' => {
  const flagged = results.some(
    (r) =>
      r.state === 'complete' && r.similarityPct !== null && r.similarityPct >= flagSimilarityPct,
  );
  if (flagged) return 'high';
  const anyIncomplete = results.some((r) => r.state === 'incomplete');
  if (anyIncomplete && stance === 'fail_closed') return 'medium';
  const allComplete = results.every((r) => r.state === 'complete');
  const nearThreshold = results.some(
    (r) => r.state === 'complete' && r.similarityPct !== null && r.similarityPct > 0,
  );
  if (allComplete && results.length > 0 && nearThreshold) return 'low';
  if (allComplete) return 'clear';
  return 'low';
};

const deriveOriginalityState = (
  results: readonly ScoredResult[],
): 'pending' | 'complete' | 'incomplete' => {
  if (results.length === 0) return 'pending';
  if (results.some((r) => r.state === 'incomplete')) return 'incomplete';
  return 'complete';
};

/** Run originality for one received submission, fail-closed. Verifies the policy + submission first. */
const runOriginality = async (
  db: DbClient,
  tenantId: string,
  submissionId: string,
): Promise<void> => {
  const submission = await db.submission.findFirst({ where: { id: submissionId, tenantId } });
  if (!submission) return; // no backing fact — nothing to check (GATE off the request path)
  const policy = await db.integrityPolicy.findFirst({
    where: { tenantId, assessmentId: submission.assessmentId, deletedAt: null },
  });
  const originalityEnabled = policy?.originalityEnabled ?? false;
  if (!originalityEnabled) return; // policy says no originality checking
  const flagSimilarityPct = policy?.flagSimilarityPct ?? 80;
  const stance = policy?.providerUnavailableStance ?? 'fail_closed';
  const holdFlagged = policy?.holdFlagged ?? true;

  const answers = (submission.answers ?? []) as Array<{ questionId: string; response: unknown[] }>;
  const fileAssetIds = (submission.fileAssetIds ?? []) as string[];
  const checkable = collect(answers, fileAssetIds);

  // Only safety-cleared (available) file assets are checked; an unavailable file is `incomplete`.
  const availableRows =
    fileAssetIds.length > 0
      ? await db.mediaAsset.findMany({
          where: { tenantId, id: { in: fileAssetIds }, state: 'available' },
          select: { id: true },
        })
      : [];
  const available = new Set(availableRows.map((r) => r.id));

  const results: ScoredResult[] = checkable.map((c) => {
    if (c.assetId && !available.has(c.assetId)) {
      return { answerRef: c.answerRef, similarityPct: null, state: 'incomplete' };
    }
    if (c.content.includes('__FORCE_INCOMPLETE__')) {
      return { answerRef: c.answerRef, similarityPct: null, state: 'incomplete' };
    }
    return {
      answerRef: c.answerRef,
      similarityPct: clampPct(stableHashPct(c.content)),
      state: 'complete',
    };
  });

  const riskLevel = deriveRisk(results, flagSimilarityPct, stance);
  const originalityState = deriveOriginalityState(results);
  const shouldHold = holdFlagged && (riskLevel === 'high' || riskLevel === 'medium');

  await db.$transaction(async (tx) => {
    const existing = await tx.integrityReport.findFirst({ where: { tenantId, submissionId } });
    const reportId = existing?.id ?? randomUUID();
    const wasHeld = existing?.holdState === 'held' || existing?.holdState === 'acknowledged';
    const holdState =
      existing?.holdState === 'acknowledged'
        ? 'acknowledged'
        : shouldHold
          ? 'held'
          : existing?.holdState === 'held'
            ? 'held'
            : 'none';

    if (existing) {
      await tx.integrityReport.update({
        where: { id: reportId },
        data: { riskLevel, originalityState, holdState, updatedAt: new Date() },
      });
    } else {
      await tx.integrityReport.create({
        data: {
          id: reportId,
          tenantId,
          submissionId,
          assessmentId: submission.assessmentId,
          riskLevel,
          originalityState,
          holdState,
        },
      });
    }

    for (const r of results) {
      await tx.originalityResult.upsert({
        where: {
          tenantId_submissionId_answerRef: { tenantId, submissionId, answerRef: r.answerRef },
        },
        create: {
          id: randomUUID(),
          tenantId,
          reportId,
          submissionId,
          answerRef: r.answerRef,
          similarityPct: r.similarityPct,
          matchedSources: r.state === 'complete' ? [{ source: 'external_public' }] : [],
          state: r.state,
          checkedAt: new Date(),
        },
        update: {
          reportId,
          similarityPct: r.similarityPct,
          matchedSources: r.state === 'complete' ? [{ source: 'external_public' }] : [],
          state: r.state,
          checkedAt: new Date(),
        },
      });
    }

    if (holdState === 'held' && !wasHeld) {
      await appendToOutbox(
        tx,
        {
          name: 'IntegrityReportRaised',
          occurredAt: new Date(),
          tenantId,
          payload: { submissionId, assessmentId: submission.assessmentId, riskLevel },
        },
        { aggregateType: 'IntegrityReport', aggregateId: reportId, tenantId },
      );
    }
  });
};

/** Single-owner `SubmissionReceived` subscriber for originality (045). Idempotent via `runOnce`. */
export const handleSubmissionReceived =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const { tenantId, payload } = envelope;
    if (tenantId === undefined || !isPayload(payload)) return;
    const messageId = envelope.correlationId ?? envelope.aggregateId;
    try {
      await runOnce(
        messageId,
        'integrity-originality',
        async () => {
          await runOriginality(db, tenantId, payload.submissionId);
        },
        db,
      );
    } catch (e) {
      // A duplicate first-derive (P2002) is benign under the idempotent upsert — swallow it; re-throw the
      // rest so the relay retries/DLQs (FR-014: a failed run never leaves the submission auto-graded clean).
      if (isUniqueViolation(e)) return;
      throw e;
    }
  };
