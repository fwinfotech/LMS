import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { CatalogService } from './application/catalog.service';
import { SEARCH_PORT } from './catalog.tokens';
import { PostgresSearchAdapter } from './infrastructure/postgres-search.adapter';
import { CatalogController } from './presentation/catalog.controller';

/** Catalog & search (014). Tenant-scoped discovery of published courses (Postgres-backed for now). */
@Module({
  imports: [AuthModule],
  controllers: [CatalogController],
  providers: [CatalogService, { provide: SEARCH_PORT, useClass: PostgresSearchAdapter }],
  exports: [CatalogService],
})
export class CatalogModule {}
