import { Module } from '@nestjs/common';
import { PgSessionStore } from '@repo/auth';
import { createPool, type Pool } from '@repo/novaflow-database';
// (NF port reconciliation) @repo/permissions exposes PgMembershipRepository ONLY via its `./pg` exports
// subpath. apps/api's tsconfig uses moduleResolution 'node' (classic), which doesn't read package
// `exports` maps at compile time — though Node DOES resolve it at runtime. Reconciled when apps/api moves
// to nodenext/bundler resolution (a port-wide follow-up); until then the value import is runtime-correct.
// @ts-expect-error -- subpath types unresolved under moduleResolution 'node' (runtime resolves it)
import { PgMembershipRepository } from '@repo/permissions/pg';

import { NOVAFLOW_POOL, WORKSPACE_MEMBERSHIPS, WORKSPACE_SESSIONS } from '../workspace.tokens';

/**
 * The workspace data seam (Task 6 / M9, built on M8). ONE pg Pool wired to the unified database with
 * `search_path=novaflow,public` (createPool injects the libpq option), shared by every workspace
 * provider. The session + membership stores back the principal guard. Exported so the guard and the
 * feature modules inject the same singletons.
 */
@Module({
  providers: [
    { provide: NOVAFLOW_POOL, useFactory: (): Pool => createPool(process.env.DATABASE_URL ?? '') },
    {
      provide: WORKSPACE_SESSIONS,
      useFactory: (pool: Pool) => new PgSessionStore(pool),
      inject: [NOVAFLOW_POOL],
    },
    {
      provide: WORKSPACE_MEMBERSHIPS,
      useFactory: (pool: Pool) => new PgMembershipRepository(pool),
      inject: [NOVAFLOW_POOL],
    },
  ],
  exports: [NOVAFLOW_POOL, WORKSPACE_SESSIONS, WORKSPACE_MEMBERSHIPS],
})
export class WorkspaceDbModule {}
