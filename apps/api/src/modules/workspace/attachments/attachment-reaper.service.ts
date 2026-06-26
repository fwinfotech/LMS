import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { type Pool } from '@repo/novaflow-database';
import { systemClock } from '@repo/novaflow-shared-kernel';
import type { StorageConfig, StoragePort } from '@repo/storage';

import { startWorkspaceJob } from '../shared/workspace-job';
import { NOVAFLOW_POOL, STORAGE_CONFIG, STORAGE_PORT } from '../workspace.tokens';
import { runReaperOnce } from './attachment-reaper';

/**
 * Attachment-reaper sweeper (058 FR-017), ported from the Fastify sync-server's reaper timer. Sweeps
 * abandoned `pending` uploads past the upload TTL on a bounded interval (every max(60s, ttl/2)). Off
 * unless WORKSPACE_JOBS_ENABLED=1; tests call reapOnce() directly.
 */
@Injectable()
export class AttachmentReaper implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(NOVAFLOW_POOL) private readonly pool: Pool,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(STORAGE_CONFIG) private readonly config: StorageConfig,
  ) {}

  onModuleInit(): void {
    this.timer = startWorkspaceJob(() => this.reapOnce(), Math.max(60_000, (this.config.uploadTtlSec * 1000) / 2));
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reap abandoned pending uploads once; returns the number swept. */
  async reapOnce(): Promise<number> {
    return runReaperOnce({ pool: this.pool, storage: this.storage, uploadTtlSec: this.config.uploadTtlSec, clock: systemClock });
  }
}
