import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import type { FederationRepository } from '../domain/ports';
import { FEDERATION_REPOSITORY } from '../federation.tokens';

/** FederationFlow rows have a ~10-min TTL; sweeping every 5 min keeps the table small (data-model). */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Periodic sweep of expired `FederationFlow` rows (040 — short-lived CSRF/replay records). Deletes only
 * rows whose `expiresAt < now` (consumed-or-not — a consumed flow past TTL is also garbage). Uses the
 * INJECTED clock. Idempotent: a row already deleted on a prior tick simply isn't found.
 */
@Injectable()
export class FederationFlowSweep {
  private readonly logger = new Logger(FederationFlowSweep.name);

  constructor(
    @Inject(FEDERATION_REPOSITORY) private readonly repo: FederationRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Interval('federation-flow-sweep', SWEEP_INTERVAL_MS)
  async sweep(): Promise<void> {
    try {
      const removed = await this.repo.deleteExpiredFlows(this.clock.now());
      if (removed > 0) this.logger.log(`Swept ${removed} expired federation flow(s)`);
    } catch (e) {
      this.logger.error(
        { err: e instanceof Error ? e.message : String(e) },
        'Federation flow sweep failed',
      );
    }
  }
}
