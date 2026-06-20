import { randomUUID } from 'node:crypto';

import { ForbiddenError, ValidationFailedError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../../auth/application/policy.service';
import type {
  BillingConfigPatch,
  BillingConfigRecord,
  BillingConfigRepository,
} from '../../billing-lifecycle.ports';
import { BillingConfigService } from './billing-config.service';

const defaults = (tenantId: string): BillingConfigRecord => ({
  tenantId,
  graceDays: 7,
  retryDaysOffsets: [1, 3, 5],
  defaultCancelPolicy: 'end_of_period',
  selfServiceRefundEnabled: false,
  cancelDayConsumed: true,
  renewalLeadDays: 1,
});

class FakeConfigRepo implements BillingConfigRepository {
  rows = new Map<string, BillingConfigRecord>();
  createdCount = 0;
  async getOrCreate(tenantId: string): Promise<BillingConfigRecord> {
    let row = this.rows.get(tenantId);
    if (!row) {
      row = defaults(tenantId);
      this.rows.set(tenantId, row);
      this.createdCount += 1;
    }
    return row;
  }
  async update(tenantId: string, patch: BillingConfigPatch): Promise<BillingConfigRecord> {
    const row = { ...(this.rows.get(tenantId) ?? defaults(tenantId)), ...patch };
    this.rows.set(tenantId, row);
    return row;
  }
}

const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const learner: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };

describe('BillingConfigService (042 — FR-006/009/010)', () => {
  let repo: FakeConfigRepo;
  let svc: BillingConfigService;
  beforeEach(() => {
    repo = new FakeConfigRepo();
    svc = new BillingConfigService(new PolicyService(), repo);
  });

  it('lazily creates the shipped-defaults row on first get', async () => {
    const cfg = await svc.get(admin);
    expect(cfg.graceDays).toBe(7);
    expect(cfg.retryDaysOffsets).toEqual([1, 3, 5]);
    expect(cfg.selfServiceRefundEnabled).toBe(false);
    expect(repo.createdCount).toBe(1);
  });

  it('a non-admin cannot read or update config (403)', async () => {
    await expect(svc.get(learner)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(svc.update(learner, { graceDays: 10 })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects a negative graceDays (422)', async () => {
    await expect(svc.update(admin, { graceDays: 0 })).rejects.toBeInstanceOf(ValidationFailedError);
  });

  it('rejects non-ascending retry offsets (422)', async () => {
    await expect(svc.update(admin, { retryDaysOffsets: [3, 1] })).rejects.toBeInstanceOf(
      ValidationFailedError,
    );
  });

  it('accepts a valid update', async () => {
    const cfg = await svc.update(admin, { graceDays: 10, retryDaysOffsets: [2, 4, 6] });
    expect(cfg.graceDays).toBe(10);
    expect(cfg.retryDaysOffsets).toEqual([2, 4, 6]);
  });
});
