import { randomUUID } from 'node:crypto';

import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { CatalogService } from './application/catalog.service';
import { IndexApplyService } from './application/index-apply.service';
import { SearchIndexingService } from './application/search-indexing.service';
import { loadSearchEngineConfig, SEARCH_ENGINE_CONFIG } from './catalog.config';
import {
  COURSE_SOURCE_PORT,
  INDEX_UPDATE_REPOSITORY,
  INDEXER_PORT,
  RATING_SIGNAL_PORT,
  SEARCH_PORT,
} from './catalog.tokens';
import { PostgresFtsSearchAdapter } from './infrastructure/postgres-fts-search.adapter';
import { PostgresIndexerAdapter } from './infrastructure/postgres-indexer.adapter';
import { PrismaCourseSourceAdapter } from './infrastructure/prisma-course-source.adapter';
import { PrismaIndexUpdateRepository } from './infrastructure/prisma-index-update.repository';
import { RatingSignalAdapter } from './infrastructure/rating-signal.adapter';
import { CatalogController } from './presentation/catalog.controller';

/**
 * Catalog & search (014 + 047). Tenant-scoped discovery of published courses, now backed by a real
 * Postgres FTS engine behind the same `SearchPort`: relevance ranking (tsvector/ts_rank), typo tolerance +
 * typeahead (pg_trgm), facet aggregation, and a bounded 048 rating boost. The searchable representation is
 * the denormalized `search_document`, maintained OFF the request path by the `search-indexer` worker from
 * outbox events (Art. VII). A real OpenSearch/Meilisearch binding can replace these adapters behind the
 * same ports without touching callers.
 */
@Module({
  imports: [AuthModule, ReviewsModule],
  controllers: [CatalogController],
  providers: [
    CatalogService,
    SearchIndexingService,
    IndexApplyService,
    { provide: SEARCH_ENGINE_CONFIG, useFactory: () => loadSearchEngineConfig() },
    { provide: SEARCH_PORT, useClass: PostgresFtsSearchAdapter },
    { provide: INDEXER_PORT, useClass: PostgresIndexerAdapter },
    { provide: INDEX_UPDATE_REPOSITORY, useClass: PrismaIndexUpdateRepository },
    { provide: COURSE_SOURCE_PORT, useClass: PrismaCourseSourceAdapter },
    { provide: RATING_SIGNAL_PORT, useClass: RatingSignalAdapter },
    { provide: 'CLOCK', useValue: { now: () => new Date() } },
    { provide: 'ID_GENERATOR', useValue: { uuid: () => randomUUID() } },
  ],
  exports: [CatalogService, IndexApplyService, SearchIndexingService],
})
export class CatalogModule {}
