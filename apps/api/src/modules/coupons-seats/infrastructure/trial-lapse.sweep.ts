import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { TrialsService } from '../application/trials.service';

/** Sweep cadence — trials are low-write; the access decision is live, so this only materializes `lapsed`. */
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Trial-lapse scheduler sweep (041, FR-012). The `scheduler`-mode worker shell that flips due active trials
 * to `lapsed` and emits `TrialLapsed`. Uses the INJECTED clock (never wall-clock) so the lapse boundary is
 * deterministic and testable. Idempotent + retry-safe (a swept row is already `lapsed` next tick). Access
 * correctness does NOT depend on this running — `expiresAt > now` is evaluated live (D9) — and it NEVER
 * auto-charges. Mirrors 039's SubscriptionExpirySweep.
 */
@Injectable()
export class TrialLapseSweep {
  private readonly logger = new Logger(TrialLapseSweep.name);

  constructor(
    private readonly trials: TrialsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Interval('coupons-seats-trial-lapse', SWEEP_INTERVAL_MS)
  async sweep(): Promise<void> {
    try {
      const lapsed = await this.trials.lapseDue(this.clock.now());
      if (lapsed > 0) this.logger.log(`Lapsed ${lapsed} expired trial(s)`);
    } catch (e) {
      this.logger.error(
        { err: e instanceof Error ? e.message : String(e) },
        'Trial lapse sweep failed',
      );
    }
  }
}
