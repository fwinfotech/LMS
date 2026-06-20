import { Inject, Injectable } from '@nestjs/common';
import { ForbiddenError, ValidationFailedError } from '@repo/shared-kernel';

import { PolicyService, type Principal } from '../../../auth/application/policy.service';
import {
  type BillingConfigPatch,
  type BillingConfigRecord,
  type BillingConfigRepository,
} from '../../billing-lifecycle.ports';
import { BILLING_CONFIG_REPOSITORY } from '../../billing-lifecycle.tokens';

/**
 * Per-org money-lifecycle config (042, FR-006/009/010). Admin-only read/update; the row is lazily created
 * with the shipped defaults (7-day grace, [1,3,5] retries, end-of-period cancel, self-service refund off,
 * cancel-day-consumed on). Validates ascending retry offsets and non-negative day counts.
 */
@Injectable()
export class BillingConfigService {
  constructor(
    private readonly policy: PolicyService,
    @Inject(BILLING_CONFIG_REPOSITORY) private readonly repo: BillingConfigRepository,
  ) {}

  async get(actor: Principal): Promise<BillingConfigRecord> {
    this.assertAdmin(actor);
    return this.repo.getOrCreate(actor.tenantId);
  }

  async update(actor: Principal, patch: BillingConfigPatch): Promise<BillingConfigRecord> {
    this.assertAdmin(actor);
    this.validate(patch);
    await this.repo.getOrCreate(actor.tenantId); // ensure the row exists
    return this.repo.update(actor.tenantId, patch);
  }

  private validate(patch: BillingConfigPatch): void {
    if (
      patch.graceDays !== undefined &&
      (!Number.isInteger(patch.graceDays) || patch.graceDays < 1)
    ) {
      throw new ValidationFailedError('graceDays must be a positive integer', [
        { field: 'graceDays', message: 'must_be_positive' },
      ]);
    }
    if (
      patch.renewalLeadDays !== undefined &&
      (!Number.isInteger(patch.renewalLeadDays) || patch.renewalLeadDays < 0)
    ) {
      throw new ValidationFailedError('renewalLeadDays must be a non-negative integer', [
        { field: 'renewalLeadDays', message: 'must_be_non_negative' },
      ]);
    }
    if (patch.retryDaysOffsets !== undefined) {
      const o = patch.retryDaysOffsets;
      const ok =
        o.length > 0 &&
        o.every((v) => Number.isInteger(v) && v > 0) &&
        o.every((v, i) => i === 0 || v > (o[i - 1] as number));
      if (!ok) {
        throw new ValidationFailedError(
          'retryDaysOffsets must be strictly ascending positive integers',
          [{ field: 'retryDaysOffsets', message: 'must_be_ascending_positive' }],
        );
      }
      const grace = patch.graceDays;
      if (grace !== undefined && o.some((v) => v >= grace)) {
        throw new ValidationFailedError('every retry offset must fall within the grace window', [
          { field: 'retryDaysOffsets', message: 'offset_beyond_grace' },
        ]);
      }
    }
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Billing configuration requires an administrator');
    }
  }
}
