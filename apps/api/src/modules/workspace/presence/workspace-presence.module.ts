import { Module } from '@nestjs/common';
import type { Pool } from '@repo/novaflow-database';
import { DEFAULT_EXPIRY_WINDOW_MS } from '@repo/presence';
// `./pg` subpath types resolved via a tsconfig `paths` mapping to source (apps/api uses classic
// moduleResolution 'node', which ignores exports maps at compile time); Node resolves it at runtime.
import { PgPresenceStore } from '@repo/presence/pg';

import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { NOVAFLOW_POOL, PRESENCE_LIMITER, PRESENCE_STORE, PRESENCE_WINDOW_MS } from '../workspace.tokens';
import { TokenBucketRateLimiter } from './heartbeat-rate-limit';
import { PresenceController } from './presence.controller';
import { PresenceSweeper } from './presence-sweeper.service';

/**
 * Presence module (Task 6 / M10): REST presence over a new PgPresenceStore on the M8 search_path pool,
 * plus the in-process token-bucket heartbeat limiter (FR-020) and the server-clock expiry window. Reuses
 * GRAPH_SERVICE only for the workspace-scoped readability check. The bounded-store sweep (FR-019) runs as
 * the env-guarded PresenceSweeper over the same PgPresenceStore (WORKSPACE_JOBS_ENABLED).
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule],
  controllers: [PresenceController],
  providers: [
    { provide: PRESENCE_STORE, useFactory: (pool: Pool) => new PgPresenceStore(pool), inject: [NOVAFLOW_POOL] },
    { provide: PRESENCE_LIMITER, useFactory: () => new TokenBucketRateLimiter() },
    { provide: PRESENCE_WINDOW_MS, useValue: DEFAULT_EXPIRY_WINDOW_MS },
    PresenceSweeper,
  ],
})
export class WorkspacePresenceModule {}
