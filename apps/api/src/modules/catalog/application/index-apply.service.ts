import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { SEARCH_ENGINE_CONFIG, type SearchEngineConfig } from '../catalog.config';
import {
  COURSE_SOURCE_PORT,
  INDEX_UPDATE_REPOSITORY,
  INDEXER_PORT,
  RATING_SIGNAL_PORT,
} from '../catalog.tokens';
import { analyzerLocaleFor } from '../domain/analyzer';
import type {
  CourseSourcePort,
  CourseSourceRow,
  IndexerPort,
  IndexUpdate,
  IndexUpdateRepository,
  RatingSignalPort,
  SearchableCourse,
} from '../domain/ports';
import { priceBandOf } from '../domain/price-band';

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const intOf = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
};

/**
 * 047 — the worker-side use case (Art. VII). Drains pending `SearchIndexUpdate`s: claims a due batch
 * (FOR UPDATE SKIP LOCKED via the ledger), then for each row either builds the `SearchableCourse` document
 * — course metadata + priceBand + analyzerLocale + a 048 rating snapshot, **no learner PII** — and upserts
 * it, or removes it from the index. Success → `processed`; failure → retry with backoff, or `dead` (DLQ)
 * when attempts are exhausted. The search read path never runs any of this, so searches keep serving
 * already-indexed data while the indexer lags (INV-8). A `reindexAll` path seeds from published courses.
 */
@Injectable()
export class IndexApplyService {
  constructor(
    @Inject(INDEX_UPDATE_REPOSITORY) private readonly ledger: IndexUpdateRepository,
    @Inject(INDEXER_PORT) private readonly indexer: IndexerPort,
    @Inject(COURSE_SOURCE_PORT) private readonly courses: CourseSourcePort,
    @Inject(RATING_SIGNAL_PORT) private readonly ratings: RatingSignalPort,
    @Inject(SEARCH_ENGINE_CONFIG) private readonly config: SearchEngineConfig,
    @Inject('CLOCK') private readonly clock: Clock,
  ) {}

  /** Build the PII-free search document for a published course (or null if it is no longer visible). */
  private async buildDocument(row: CourseSourceRow): Promise<SearchableCourse> {
    const language = str(row.metadata['language']);
    const priceMinor = intOf(row.metadata['priceMinor']);
    const signal = await this.ratings.getRatingSignal(row.tenantId, row.courseId);
    return {
      courseId: row.courseId,
      tenantId: row.tenantId,
      slug: row.slug,
      title: row.title,
      description: row.description,
      level: str(row.metadata['level']),
      language,
      category: str(row.metadata['category']),
      priceMinor,
      priceBand: priceBandOf(priceMinor, this.config.priceBands),
      analyzerLocale: analyzerLocaleFor(language, this.config.dedicatedAnalyzers),
      ratingAvg: signal.ratingAvg,
      ratingCount: signal.ratingCount,
      publishedAt: row.publishedAt,
    };
  }

  /** Apply one claimed update. Returns nothing; failures are recorded against the ledger row. */
  private async applyOne(update: IndexUpdate): Promise<void> {
    try {
      if (update.op === 'remove') {
        await this.indexer.remove(update.courseId);
      } else {
        const row = await this.courses.getPublished(update.tenantId, update.courseId);
        // No longer published/visible → ensure it is absent (idempotent), never index a non-visible course.
        if (row === null) {
          await this.indexer.remove(update.courseId);
        } else {
          await this.indexer.upsert(await this.buildDocument(row));
        }
      }
      await this.ledger.markProcessed(update.id, this.clock.now());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await this.ledger.markFailed(update.id, update.attempts + 1, msg, this.clock.now());
    }
  }

  /** Drain up to `batchSize` due updates. Returns the number processed (0 when the ledger is empty). */
  async drain(batchSize = 50): Promise<number> {
    const claimed = await this.ledger.claimBatch(batchSize);
    for (const update of claimed) {
      await this.applyOne(update);
    }
    return claimed.length;
  }

  /** Full reindex/backfill: seed the index from every currently-published course (idempotent upserts). */
  async reindexAll(): Promise<number> {
    const rows = await this.courses.listPublished();
    for (const row of rows) {
      await this.indexer.upsert(await this.buildDocument(row));
    }
    return rows.length;
  }
}
