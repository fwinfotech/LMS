import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { AuditService } from '@repo/audit';
import type { Pool } from '@repo/novaflow-database';

import { startWorkspaceJob } from '../shared/workspace-job';
import { NOVAFLOW_AUDIT_SERVICE, NOVAFLOW_POOL } from '../workspace.tokens';
import { runRetentionSweepOnce } from './retention-sweep';

/**
 * Cross-workspace retention sweeper (057 FR-028), ported from the Fastify sync-server's hourly
 * retention-job timer. Sweeps every ENABLED rule across all workspaces, hold-aware and idempotent. Off
 * unless WORKSPACE_JOBS_ENABLED=1; tests call sweepOnce() directly.
 */
@Injectable()
export class RetentionSweeperJob implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(NOVAFLOW_AUDIT_SERVICE) private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.timer = startWorkspaceJob(() => this.sweepOnce(), 60 * 60 * 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Run one cross-workspace retention pass; returns the rules run + nodes swept. */
  async sweepOnce(): Promise<{ rulesRun: number; swept: number }> {
    return runRetentionSweepOnce(this.pool, this.audit);
  }
}
