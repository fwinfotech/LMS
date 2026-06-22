import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';

import { EntitlementService } from '../billing/entitlement.service';
import { AppException } from '../common/app.exception';
import { isConferencingRoute } from '../common/is-conferencing-route';
import type { ActorRequest } from '../common/request-actor';
import { API_ENV, type ApiEnv } from '../config/env';

interface Bucket {
  /** Window start (epoch ms). */
  windowStart: number;
  count: number;
  /** The per-minute allowance resolved for this window (entitlement-derived). */
  limit: number;
}

const WINDOW_MS = 60_000;

/**
 * T027 — the RateLimitGuard (feature 019, US1/US6, FR-005/SC-010). Runs AFTER
 * auth (it keys on the resolved machine credential). A per-`credentialId`
 * fixed-window token bucket sized by the org's plan entitlement
 * (`apiRateLimitPerMinute` via the 015 EntitlementService, falling back to
 * INTEGRATION_RATE_LIMIT_PER_MIN). Over-limit → typed 429 RATE_LIMIT_EXCEEDED with
 * a Retry-After header + the RateLimitErrorDto body (never an opaque 5xx). Only
 * machine-credential calls are limited; human sessions are unaffected. An O(1)
 * in-memory check (the durable distributed limiter is a later slice).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly entitlements: EntitlementService,
  ) {}

  /** Test-only: clear all buckets so a suite can vary configuration deterministically. */
  reset(): void {
    this.buckets.clear();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    // M4 fold: scope this VideoMeet global guard to conferencing routes only.
    if (!isConferencingRoute(request)) return true;

    const actor = request.actor;
    if (actor?.machine === undefined || actor.membership === null) {
      return true; // human session (or unauthenticated) — not rate-limited here
    }

    const key = actor.machine.credentialId;
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (existing === undefined || now - existing.windowStart >= WINDOW_MS) {
      const limit = await this.entitlements.apiRateLimitPerMinute(
        actor.membership.organizationId,
        this.env.integrationRateLimitPerMin,
      );
      this.buckets.set(key, { windowStart: now, count: 1, limit });
      return true;
    }

    if (existing.count >= existing.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((existing.windowStart + WINDOW_MS - now) / 1000),
      );
      throw new AppException(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMIT_EXCEEDED',
        'Public-API rate limit exceeded',
        {
          retryAfterSeconds,
          details: { retryAfterSeconds, limit: existing.limit },
        },
      );
    }

    existing.count += 1;
    return true;
  }
}
