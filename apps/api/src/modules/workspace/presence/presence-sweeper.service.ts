import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { systemClock } from '@repo/novaflow-shared-kernel';

import { startWorkspaceJob } from '../shared/workspace-job';
import { PRESENCE_STORE, PRESENCE_WINDOW_MS } from '../workspace.tokens';

/** The slice of PgPresenceStore the sweeper needs (structural — avoids the /pg subpath type bridge). */
interface SweepablePresenceStore {
  sweep(now: Date, windowMs: number): Promise<number>;
}

/**
 * Presence-store sweeper (052 FR-019), ported from the Fastify sync-server's bounded sweep timer. Deletes
 * expired presence rows so the dedicated `presence` table stays proportional to active viewers rather than
 * growing without bound. Runs every expiry window; idempotent (deleting already-expired rows is a no-op),
 * so it is safe to run on multiple replicas. Tests call sweepOnce() directly.
 */
@Injectable()
export class PresenceSweeper implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(PRESENCE_STORE) private readonly store: SweepablePresenceStore,
    @Inject(PRESENCE_WINDOW_MS) private readonly windowMs: number,
  ) {}

  onModuleInit(): void {
    this.timer = startWorkspaceJob(() => this.sweepOnce(), this.windowMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Sweep expired presence rows once; returns the number removed. */
  async sweepOnce(): Promise<number> {
    return this.store.sweep(systemClock.now(), this.windowMs);
  }
}
