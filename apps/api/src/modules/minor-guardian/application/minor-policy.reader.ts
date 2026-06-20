import { Inject, Injectable } from '@nestjs/common';

import { defaultPolicies } from '../../tenants/application/policy-catalog';
import type { PolicyRepository } from '../../tenants/domain/ports';
import { POLICY_REPOSITORY } from '../../tenants/tenants.tokens';
import { AgeThreshold } from '../domain/age-threshold';
import { ASSURANCE_FLOOR, type AssuranceLevel, isAssuranceLevel } from '../domain/assurance';
import { parseExtraCategories } from '../domain/banned-category';

/**
 * Reads the three 006 policies that configure minor protections, applying the spec's floors:
 * `minorAgeThreshold` (>= 18), `guardianAssuranceLevel` (>= verified_contact), and
 * `minorBannedCategoriesExtra` (add-only to the banned floor). Defaults come from 006's catalog.
 */
@Injectable()
export class MinorPolicyReader {
  constructor(@Inject(POLICY_REPOSITORY) private readonly policies: PolicyRepository) {}

  private async getAll(tenantId: string): Promise<Record<string, string>> {
    return { ...defaultPolicies(), ...(await this.policies.getAll(tenantId)) };
  }

  async ageThreshold(tenantId: string): Promise<AgeThreshold> {
    const all = await this.getAll(tenantId);
    return AgeThreshold.fromPolicy(all.minorAgeThreshold);
  }

  /** The configured assurance floor — never below `verified_contact` even if a tenant misconfigures it. */
  async assuranceFloor(tenantId: string): Promise<AssuranceLevel> {
    const all = await this.getAll(tenantId);
    const raw = all.guardianAssuranceLevel ?? ASSURANCE_FLOOR;
    return isAssuranceLevel(raw) ? raw : ASSURANCE_FLOOR;
  }

  async extraBannedCategories(tenantId: string): Promise<readonly string[]> {
    const all = await this.getAll(tenantId);
    return parseExtraCategories(all.minorBannedCategoriesExtra);
  }
}
