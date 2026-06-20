import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { IndexerPort, SearchableCourse } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 047 — applies `SearchableCourse` documents to the Postgres FTS index (`search_document`). Idempotent on
 * `course_id`: `upsert` writes/overwrites exactly one row (the BEFORE INSERT/UPDATE trigger recomputes the
 * weighted `search_vector`); `remove` deletes it. Re-applying the same change ≥3× yields exactly one (or
 * zero) row (SC-009, INV-3). Worker-only — the search read path never calls this.
 */
@Injectable()
export class PostgresIndexerAdapter implements IndexerPort {
  async upsert(doc: SearchableCourse): Promise<void> {
    await db().searchDocument.upsert({
      where: { courseId: doc.courseId },
      create: {
        courseId: doc.courseId,
        tenantId: doc.tenantId,
        slug: doc.slug,
        title: doc.title,
        description: doc.description,
        level: doc.level,
        language: doc.language,
        category: doc.category,
        priceMinor: doc.priceMinor,
        priceBand: doc.priceBand,
        analyzerLocale: doc.analyzerLocale,
        ratingAvg: doc.ratingAvg,
        ratingCount: doc.ratingCount,
        publishedAt: doc.publishedAt,
      },
      update: {
        tenantId: doc.tenantId,
        slug: doc.slug,
        title: doc.title,
        description: doc.description,
        level: doc.level,
        language: doc.language,
        category: doc.category,
        priceMinor: doc.priceMinor,
        priceBand: doc.priceBand,
        analyzerLocale: doc.analyzerLocale,
        ratingAvg: doc.ratingAvg,
        ratingCount: doc.ratingCount,
        publishedAt: doc.publishedAt,
        indexedAt: new Date(),
      },
    });
  }

  async remove(courseId: string): Promise<void> {
    await db().searchDocument.deleteMany({ where: { courseId } });
  }
}
