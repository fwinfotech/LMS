import { Module } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';
import { DEFAULT_EXPIRY_WINDOW_MS } from '@repo/presence';
// @ts-expect-error -- subpath export resolved at runtime (apps/api moduleResolution: node)
import { PgPresenceStore } from '@repo/presence/pg';

import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL, PRESENCE_LIMITER, PRESENCE_STORE, PRESENCE_WINDOW_MS } from '../workspace.tokens';
import { TokenBucketRateLimiter } from './heartbeat-rate-limit';
import { PresenceController } from './presence.controller';

/**
 * Presence module (Task 6 / M10): REST presence over a new PgPresenceStore on the M8 search_path pool,
 * plus the in-process token-bucket heartbeat limiter (FR-020) and the server-clock expiry window. Reuses
 * GRAPH_SERVICE only for the workspace-scoped readability check. The bounded-store sweep (FR-019) is a
 * background job that belongs in apps/worker over the same PgPresenceStore — not part of this HTTP surface.
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule],
  controllers: [PresenceController],
  providers: [
    { provide: PRESENCE_STORE, useFactory: (pool: Pool) => new PgPresenceStore(pool), inject: [NOVAFLOW_POOL] },
    { provide: PRESENCE_LIMITER, useFactory: () => new TokenBucketRateLimiter() },
    { provide: PRESENCE_WINDOW_MS, useValue: DEFAULT_EXPIRY_WINDOW_MS },
  ],
})
export class WorkspacePresenceModule {}
