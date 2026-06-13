import { Inject, Injectable } from '@nestjs/common';
import { API_ENV, type ApiEnv } from '../../config/env.js';
import type {
  FilePlanLimits,
  FilePlanLimitsPort,
} from '../../files/file-plan-limits.port.js';
import { EntitlementService } from '../entitlement.service.js';

/**
 * T033 — the real org-backed FilePlanLimitsPort (010). `limitsFor(orgId)` resolves the
 * org's entitlement, then returns:
 *   - allowedMimeTypes: the plan's list if set, else the org-configured env allow-list;
 *   - maxSizeBytes: the MIN of the org-configured env ceiling and the plan ceiling
 *     (an absent plan ceiling = the org-configured "no tighter limit" default).
 *
 * The FilePlanLimitsPort INTERFACE (apps/api/src/files/file-plan-limits.port.ts) is NOT
 * touched; only the binding is repointed. files.service.ts is UNCHANGED. The env defaults
 * are the documented no-plan fallback the DefaultFilePlanLimitsAdapter returns.
 */
@Injectable()
export class FilePlanLimitsAdapter implements FilePlanLimitsPort {
  constructor(
    private readonly entitlements: EntitlementService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async limitsFor(organizationId: string): Promise<FilePlanLimits> {
    const { limits } = await this.entitlements.resolve(organizationId);
    const allowedMimeTypes =
      limits.fileAllowedMimeTypes !== null
        ? limits.fileAllowedMimeTypes
        : this.env.fileAllowedMimeTypes;
    const maxSizeBytes =
      limits.fileMaxSizeBytes !== null
        ? Math.min(this.env.fileMaxSizeBytes, limits.fileMaxSizeBytes)
        : this.env.fileMaxSizeBytes;
    return { allowedMimeTypes, maxSizeBytes };
  }
}
