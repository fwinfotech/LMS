import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { OrgReviewSettingsPort } from '../domain/ports';

const db = () => getClient('primary');

export const DEFAULT_MIN_FOR_AVERAGE = 5;

/**
 * Per-org review settings (FR-003/FR-017) read from the existing OrganizationPolicySetting store.
 * `reviews.require_completion` ("true"/absent) and `reviews.min_for_average` (default 5).
 */
@Injectable()
export class OrgReviewSettingsAdapter implements OrgReviewSettingsPort {
  async requiresCompletion(tenantId: string): Promise<boolean> {
    const setting = await db().organizationPolicySetting.findUnique({
      where: { tenantId_key: { tenantId, key: 'reviews.require_completion' } },
    });
    return setting?.value === 'true';
  }

  async minForAverage(tenantId: string): Promise<number> {
    const setting = await db().organizationPolicySetting.findUnique({
      where: { tenantId_key: { tenantId, key: 'reviews.min_for_average' } },
    });
    if (!setting) return DEFAULT_MIN_FOR_AVERAGE;
    const parsed = Number.parseInt(setting.value, 10);
    return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_MIN_FOR_AVERAGE;
  }
}
