import { getClient } from '@repo/database';
import { backoffDelayMs, DEFAULT_BACKOFF, shouldRetry } from '@repo/jobs';

type DbClient = ReturnType<typeof getClient>;

/**
 * 047 `search-indexer` worker mode (the reserved WORKER_MODE in main.ts). Drains pending
 * `SearchIndexUpdate` rows into the `search_document` index, OFF the request path (Art. VII). Self-contained
 * (`@repo/*` only) like the other worker modes; mirrors the unit-tested `IndexApplyService`/adapters in
 * `apps/api/src/modules/catalog`:
 *   - claim due, pending rows FOR UPDATE SKIP LOCKED (no double-claim across replicas),
 *   - for `upsert`, rebuild the PII-free document from the published `course` row + the 048 rating
 *     aggregate (average neutral-null below the org minimum) + the fixed INR price band + analyzer locale,
 *   - for `remove` (or a vanished course), delete the document,
 *   - mark processed, or retry with backoff / route to the DLQ (`dead`) when attempts are exhausted.
 * A course that is no longer published is removed, never indexed (INV-2). Search reads keep serving the
 * already-indexed data the whole time (INV-8).
 */

// ---- config (operator-tunable; defaults mirror catalog.config.ts) ----------
// Note: the rating-boost cap (SEARCH_RATING_BOOST_CAP) is applied at QUERY time by the FTS adapter, not at
// index time — the indexer only snapshots the raw rating average/count into the document.
const dedicatedAnalyzers = (process.env.SEARCH_DEDICATED_ANALYZERS ?? 'en,hi')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((s) => s.length > 0);

interface PriceBand {
  label: string;
  minMinor: number;
}
const DEFAULT_BANDS: PriceBand[] = [
  { label: 'Free', minMinor: 0 },
  { label: 'Under ₹500', minMinor: 1 },
  { label: '₹500–₹1,999', minMinor: 50_000 },
  { label: '₹2,000–₹4,999', minMinor: 200_000 },
  { label: '₹5,000+', minMinor: 500_000 },
];

const priceBandOf = (priceMinor: number, bands: PriceBand[] = DEFAULT_BANDS): string => {
  const price = Math.max(0, Math.trunc(priceMinor));
  let match = bands[0]?.label ?? 'Free';
  for (const b of [...bands].sort((a, c) => a.minMinor - c.minMinor)) {
    if (price >= b.minMinor) match = b.label;
  }
  return match;
};

const analyzerLocaleFor = (language: string): string => {
  const lang = (language ?? '').trim().toLowerCase();
  if (lang.length === 0) return 'neutral';
  return dedicatedAnalyzers.includes(lang) ? lang : 'neutral';
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const intOf = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
};

/** Per-course rating signal from 048: average neutral-null below the org minimum (FR-008). */
const ratingSignal = async (
  db: DbClient,
  tenantId: string,
  courseId: string,
): Promise<{ ratingAvg: number | null; ratingCount: number }> => {
  const rows = await db.$queryRawUnsafe<Array<{ stars: number; n: bigint }>>(
    `SELECT stars, COUNT(*)::bigint AS n FROM course_review
     WHERE tenant_id = $1::uuid AND course_id = $2::uuid AND state = 'visible' AND deleted_at IS NULL
     GROUP BY stars`,
    tenantId,
    courseId,
  );
  let total = 0;
  let weighted = 0;
  for (const r of rows) {
    const stars = Number(r.stars);
    const n = Number(r.n);
    total += n;
    weighted += stars * n;
  }
  const minSetting = await db.organizationPolicySetting
    .findFirst({ where: { tenantId, key: 'reviews.min_for_average' } })
    .catch(() => null);
  const parsedMin = minSetting ? Number.parseInt(minSetting.value, 10) : NaN;
  const min = Number.isInteger(parsedMin) && parsedMin >= 1 ? parsedMin : 5;
  if (total < min || total === 0) return { ratingAvg: null, ratingCount: total };
  return { ratingAvg: Math.round((weighted / total) * 10) / 10, ratingCount: total };
};

const upsertDocument = async (db: DbClient, tenantId: string, courseId: string): Promise<void> => {
  const course = await db.course.findFirst({
    where: { id: courseId, tenantId, lifecycleState: 'published', deletedAt: null },
    select: {
      id: true,
      tenantId: true,
      slug: true,
      title: true,
      description: true,
      metadata: true,
      publishedAt: true,
    },
  });
  if (course === null) {
    // No longer published/visible → ensure it is absent (idempotent), never index a non-visible course.
    await db.searchDocument.deleteMany({ where: { courseId } });
    return;
  }
  const metadata =
    course.metadata !== null && typeof course.metadata === 'object'
      ? (course.metadata as Record<string, unknown>)
      : {};
  const language = str(metadata.language);
  const priceMinor = intOf(metadata.priceMinor);
  const signal = await ratingSignal(db, tenantId, courseId);
  const doc = {
    tenantId: course.tenantId,
    slug: course.slug,
    title: course.title,
    description: course.description,
    level: str(metadata.level),
    language,
    category: str(metadata.category),
    priceMinor,
    priceBand: priceBandOf(priceMinor),
    analyzerLocale: analyzerLocaleFor(language),
    ratingAvg: signal.ratingAvg,
    ratingCount: signal.ratingCount,
    publishedAt: course.publishedAt ?? new Date(),
  };
  await db.searchDocument.upsert({
    where: { courseId },
    create: { courseId, ...doc },
    update: { ...doc, indexedAt: new Date() },
  });
};

/** Drain up to `batchSize` due updates. Returns the count processed. */
export const drainSearchIndex = async (
  db: DbClient = getClient('primary'),
  batchSize = 50,
): Promise<number> => {
  const claimed = await db.$transaction(async (tx) => {
    const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      `SELECT id FROM search_index_update
       WHERE status = 'pending' AND available_at <= now()
       ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT $1`,
      batchSize,
    );
    if (locked.length === 0) return [];
    const ids = locked.map((r) => r.id);
    await tx.searchIndexUpdate.updateMany({
      where: { id: { in: ids } },
      data: { status: 'processing' },
    });
    return tx.searchIndexUpdate.findMany({ where: { id: { in: ids } } });
  });

  for (const update of claimed) {
    try {
      if (update.op === 'remove') {
        await db.searchDocument.deleteMany({ where: { courseId: update.courseId } });
      } else {
        await upsertDocument(db, update.tenantId, update.courseId);
      }
      await db.searchIndexUpdate.update({
        where: { id: update.id },
        data: { status: 'processed', processedAt: new Date() },
      });
    } catch (e) {
      const attempts = update.attempts + 1;
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      if (shouldRetry(attempts, DEFAULT_BACKOFF)) {
        await db.searchIndexUpdate.update({
          where: { id: update.id },
          data: {
            status: 'pending',
            attempts,
            lastError: msg,
            availableAt: new Date(Date.now() + backoffDelayMs(attempts, DEFAULT_BACKOFF)),
          },
        });
      } else {
        await db.searchIndexUpdate.update({
          where: { id: update.id },
          data: { status: 'dead', attempts, lastError: msg },
        });
      }
    }
  }
  return claimed.length;
};

/** Full reindex/backfill: seed the index from every currently-published course (idempotent upserts). */
export const reindexAllCourses = async (db: DbClient = getClient('primary')): Promise<number> => {
  const courses = await db.course.findMany({
    where: { lifecycleState: 'published', deletedAt: null },
    select: { id: true, tenantId: true },
  });
  for (const c of courses) {
    await upsertDocument(db, c.tenantId, c.id);
  }
  return courses.length;
};
