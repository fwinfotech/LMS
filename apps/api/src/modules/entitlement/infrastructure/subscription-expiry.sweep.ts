import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { AppConfigService } from '../../../config/app-config.service';
import { EntitlementGrantService } from '../application/entitlement-grant.service';

/** Sweep cadence — subscription expiry is low-volume; an hourly tick closes access promptly enough. */
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Periodic subscription-expiry sweep (039, FR-014). Revokes subscription entitlements past
 * `currentPeriodEnd + graceWindow`. Uses the INJECTED clock (never wall-clock) and the configured grace
 * window, so the revocation boundary is deterministic and testable. Revoke is exactly-once (a swept row is
 * already `revoked` next tick), so overlapping ticks are safe. The pure logic lives in
 * `EntitlementGrantService.revokeExpiredSubscriptions`; this is the thin scheduler shell.
 */
@Injectable()
export class SubscriptionExpirySweep {
  private readonly logger = new Logger(SubscriptionExpirySweep.name);

  constructor(
    private readonly grants: EntitlementGrantService,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly config: AppConfigService,
  ) {}

  @Interval('entitlement-subscription-expiry', SWEEP_INTERVAL_MS)
  async sweep(): Promise<void> {
    try {
      const revoked = await this.grants.revokeExpiredSubscriptions(
        this.clock.now(),
        this.config.entitlementGraceWindowHours,
      );
      if (revoked > 0) this.logger.log(`Revoked ${revoked} expired subscription entitlement(s)`);
    } catch (e) {
      this.logger.error(
        { err: e instanceof Error ? e.message : String(e) },
        'Subscription expiry sweep failed',
      );
    }
  }
}
