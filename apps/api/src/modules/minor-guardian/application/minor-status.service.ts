import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import type { Principal } from '../../auth/application/policy.service';
import { AgeThreshold } from '../domain/age-threshold';
import { MinorAccessDeniedError } from '../domain/errors';
import { isMinor, type MinorStatusView } from '../domain/minor-status';
import type { MinorDirectoryPort } from '../domain/ports';
import { MINOR_DIRECTORY } from '../minor-guardian.tokens';
import { MinorPolicyReader } from './minor-policy.reader';

/**
 * Derived minor status (FR-002, D2). Status is computed on read from DOB + the tenant threshold — never
 * stored, no birthday job. Backs `@AdultsOnly()` and the resolver's age-up lapse check.
 */
@Injectable()
export class MinorStatusService {
  constructor(
    @Inject(MINOR_DIRECTORY) private readonly directory: MinorDirectoryPort,
    private readonly policy: MinorPolicyReader,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** True when this account's recorded DOB places them below the tenant threshold right now. */
  async isMinorAccount(tenantId: string, accountId: string): Promise<boolean> {
    const dob = await this.directory.findDob(tenantId, accountId);
    const threshold = await this.policy.ageThreshold(tenantId);
    return isMinor(dob, threshold, this.clock.now());
  }

  /** Pure derivation against a supplied DOB + threshold (used by the resolver to avoid a re-read). */
  isMinorFor(dateOfBirth: Date | null, threshold: AgeThreshold): boolean {
    return isMinor(dateOfBirth, threshold, this.clock.now());
  }

  async getMyStatus(principal: Principal): Promise<MinorStatusView> {
    const dob = await this.directory.findDob(principal.tenantId, principal.accountId);
    const threshold = await this.policy.ageThreshold(principal.tenantId);
    return {
      isMinor: isMinor(dob, threshold, this.clock.now()),
      thresholdYears: threshold.years,
      hasRecordedDob: dob !== null,
    };
  }

  /** Backs `@AdultsOnly()` — throws `MinorAccessDeniedError` (403) when the caller is a minor (FR-008). */
  async assertNotMinor(principal: Principal): Promise<void> {
    if (await this.isMinorAccount(principal.tenantId, principal.accountId)) {
      throw new MinorAccessDeniedError();
    }
  }
}
