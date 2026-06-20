import { randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { type EventEnvelope, runOnce } from '@repo/jobs';

type DbClient = ReturnType<typeof getClient>;

/**
 * 047 search-engine-ranking — the SINGLE owner (Art. XIV) of course/rating change events for search
 * indexing. It maps each consumed event to exactly ONE `SearchIndexUpdate` ledger row (off the request
 * path, Art. VII); the `search-indexer` worker mode drains the ledger into the `search_document` index
 * later. The handler NEVER touches the index itself — indexing stays asynchronous and independently
 * retryable, so the search read path keeps serving while indexing lags (INV-8, SC-008).
 *
 * Self-contained (plain `@repo/*` deps) like the established course-completed / gst / integrity
 * subscribers. The authoritative, unit-tested mapping lives in
 * `apps/api/src/modules/catalog/application/search-indexing.service.ts` (`SearchIndexingService`); this
 * mirrors its op + dedupeKey rules. Idempotent: `runOnce` dedups the redelivery and the ledger upsert on
 * `dedupeKey` collapses a redelivered event to one row (SC-009).
 *
 * Consumes:
 *   - `CoursePublished`   (011) → upsert
 *   - `CourseUnpublished` (011) → remove
 *   - `CourseReviewed`    (048) → upsert (refresh the rating snapshot in the document)
 */

const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface CoursePayload {
  readonly courseId: string;
}
const isCoursePayload = (p: unknown): p is CoursePayload =>
  typeof p === 'object' &&
  p !== null &&
  typeof (p as Record<string, unknown>).courseId === 'string';

type Op = 'upsert' | 'remove';

const opForEvent = (eventType: string): Op | null => {
  switch (eventType) {
    case 'CoursePublished':
    case 'CourseReviewed':
      return 'upsert';
    case 'CourseUnpublished':
      return 'remove';
    default:
      return null;
  }
};

/** Record one ledger row for a course change + advance the catch-up cursor. Idempotent on dedupeKey. */
const recordIndexUpdate = async (
  db: DbClient,
  input: {
    tenantId: string;
    courseId: string;
    op: Op;
    sourceEventId: string;
    outboxId: string | undefined;
  },
): Promise<void> => {
  const dedupeKey = `${input.courseId}:${input.op}:${input.sourceEventId}`;
  await db.searchIndexUpdate.upsert({
    where: { dedupeKey },
    create: {
      id: randomUUID(),
      tenantId: input.tenantId,
      courseId: input.courseId,
      op: input.op,
      dedupeKey,
      status: 'pending',
    },
    update: {}, // existing row wins — never duplicate or reset an in-flight update (SC-009)
  });
  // Advance the single-row catch-up cursor so a restart resumes without re-fanning the stream.
  if (input.outboxId !== undefined) {
    await db.searchIndexCursor.upsert({
      where: { id: 'search-indexer' },
      create: { id: 'search-indexer', lastOutboxId: input.outboxId },
      update: { lastOutboxId: input.outboxId },
    });
  }
};

/** Single-owner subscriber for course/rating change → search index update (047). Idempotent via runOnce. */
export const handleSearchIndexEvent =
  (db: DbClient = getClient('primary')) =>
  async (envelope: EventEnvelope): Promise<void> => {
    const { tenantId, payload, eventType } = envelope;
    const op = opForEvent(eventType);
    if (op === null) return; // not an event this owner handles
    if (tenantId === undefined || !isCoursePayload(payload)) return; // malformed — nothing to do
    // correlationId is stamped to the outbox row id by the relay (see worker main.ts), so it is both the
    // dedupe message id and the source-event id for the ledger dedupeKey.
    const sourceEventId = envelope.correlationId ?? envelope.aggregateId;
    try {
      await runOnce(
        sourceEventId,
        'search-index',
        async () => {
          await recordIndexUpdate(db, {
            tenantId,
            courseId: payload.courseId,
            op,
            sourceEventId,
            outboxId: envelope.correlationId,
          });
        },
        db,
      );
    } catch (e) {
      // A duplicate (P2002) under the idempotent ledger upsert is benign — swallow it; re-throw the rest so
      // the relay retries/DLQs (the change must not be silently lost from search).
      if (isUniqueViolation(e)) return;
      throw e;
    }
  };
