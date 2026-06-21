import { Inject, Injectable } from '@nestjs/common';

import { API_ENV, type ApiEnv } from '../config/env.js';

/**
 * T016 — the plan-tier storage/size quota seam (owned by 015). The default
 * {@link DefaultFilePlanLimitsAdapter} returns the org-configured allow-list + max
 * size from env (FILE_ALLOWED_MIME_TYPES / FILE_MAX_SIZE_BYTES); the effective
 * ceiling is the MIN of the org limit and the plan limit (the default returns "no
 * tighter limit"). When 015 lands it REPLACES the binding without an interface
 * change; the org-configured allow-list/size limit still applies.
 */

export interface FilePlanLimits {
  readonly allowedMimeTypes: readonly string[];
  readonly maxSizeBytes: number;
}

export interface FilePlanLimitsPort {
  limitsFor(organizationId: string): Promise<FilePlanLimits>;
}

export const FILE_PLAN_LIMITS_PORT = Symbol('FILE_PLAN_LIMITS_PORT');

/** Safe default: the org-configured allow-list + max size (no tighter plan limit). */
@Injectable()
export class DefaultFilePlanLimitsAdapter implements FilePlanLimitsPort {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  async limitsFor(organizationId: string): Promise<FilePlanLimits> {
    void organizationId;
    return {
      allowedMimeTypes: this.env.fileAllowedMimeTypes,
      maxSizeBytes: this.env.fileMaxSizeBytes,
    };
  }
}
