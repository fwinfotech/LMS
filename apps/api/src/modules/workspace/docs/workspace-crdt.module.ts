import { Module } from '@nestjs/common';
import { CrdtService, PgOpLogStore } from '@repo/crdt';
import type { Pool } from '@repo/novaflow-database';
import { TemporalService } from '@repo/temporal';

import { WorkspaceSharedModule } from '../shared/workspace-shared.module';
import { CRDT_SERVICE, NOVAFLOW_POOL, OPLOG_STORE, TEMPORAL_SERVICE } from '../workspace.tokens';

/**
 * Shared CRDT/temporal stack (Task 6 / M10), ported from the Fastify composition root. ONE PgOpLogStore
 * over the append-only crdt_ops log (M7), shared by CrdtService (load/commit, snapshotEvery:50) AND
 * TemporalService (history/as-of/restore) — the single-store invariant. Exported so the doc routes (and
 * any future collab module) inject the same instances. Yjs stays a library; persistence is the op log.
 */
@Module({
  imports: [WorkspaceSharedModule],
  providers: [
    { provide: OPLOG_STORE, useFactory: (pool: Pool) => new PgOpLogStore(pool), inject: [NOVAFLOW_POOL] },
    { provide: CRDT_SERVICE, useFactory: (store: PgOpLogStore) => new CrdtService({ store, snapshotEvery: 50 }), inject: [OPLOG_STORE] },
    { provide: TEMPORAL_SERVICE, useFactory: (store: PgOpLogStore) => new TemporalService(store), inject: [OPLOG_STORE] },
  ],
  exports: [OPLOG_STORE, CRDT_SERVICE, TEMPORAL_SERVICE],
})
export class WorkspaceCrdtModule {}
