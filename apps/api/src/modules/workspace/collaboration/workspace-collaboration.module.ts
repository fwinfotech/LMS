import { Module } from '@nestjs/common';
import { PgNotificationOutbox } from '@repo/notifications';
import type { Pool } from '@repo/novaflow-database';
import { systemClock } from '@repo/novaflow-shared-kernel';

import { WorkspaceAuditModule } from '../audit/audit.module';
import { WorkspaceCrdtModule } from '../docs/workspace-crdt.module';
import { WorkspaceGraphModule } from '../graph/workspace-graph.module';
import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { COLLAB_RATE_LIMITER, NOVAFLOW_POOL, OUTBOX_PORT } from '../workspace.tokens';
import { allowAllCollabRateLimiter, PgCollabRateLimiter } from './collab-rate-limit';
import { CollaborationController } from './collaboration.controller';

const RATE_LIMIT_MAX = 100;
const RATE_LIMIT_WINDOW_MS = 60_000;

/**
 * Collaboration module (Task 6 / M11, blueprint group 11): comments / mentions / reactions / followers
 * over the shared GraphService + CrdtService + AUDIT_PORT + POLICY_SERVICE. New providers: OUTBOX_PORT
 * (durable PgNotificationOutbox) and COLLAB_RATE_LIMITER (a durable fixed-window counter, allowAll in tests).
 */
@Module({
  imports: [WorkspaceSharedModule, WorkspaceGraphModule, WorkspaceCrdtModule, WorkspaceAuditModule],
  controllers: [CollaborationController],
  providers: [
    { provide: OUTBOX_PORT, useFactory: (pool: Pool) => new PgNotificationOutbox(pool), inject: [NOVAFLOW_POOL] },
    {
      provide: COLLAB_RATE_LIMITER,
      useFactory: (pool: Pool) =>
        process.env.NODE_ENV === 'test'
          ? allowAllCollabRateLimiter
          : new PgCollabRateLimiter(pool, { max: RATE_LIMIT_MAX, windowMs: RATE_LIMIT_WINDOW_MS, clock: systemClock }),
      inject: [NOVAFLOW_POOL],
    },
  ],
})
export class WorkspaceCollaborationModule {}
