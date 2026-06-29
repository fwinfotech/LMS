import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { PgSessionStore } from '@repo/auth';
import { createPool, type Pool } from '@repo/novaflow-database';
// @repo/permissions exposes PgMembershipRepository via its `./pg` subpath. apps/api uses classic
// moduleResolution 'node' (which ignores package `exports` maps at compile time), so the subpath type is
// resolved by an explicit tsconfig `paths` mapping to source (mirroring `@repo/database/testing`); Node
// resolves the same subpath via the exports map at runtime.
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
export class WorkspaceDbModule implements OnModuleDestroy {
  constructor(@Inject(NOVAFLOW_POOL) private readonly pool: Pool) {}

  /** Close the workspace pg pool on shutdown so connections aren't leaked on SIGTERM (review H5). */
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
