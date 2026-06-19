import { Inject, Injectable } from '@nestjs/common';

import { AppConfigService } from '../../../config/app-config.service';
import type { EntitlementPort } from '../../auth/domain/ports';
import { EntitlementUnavailableError } from '../domain/entitlement.errors';
import {
  allowDecision,
  denyDecision,
  type EntitlementDecision,
} from '../domain/entitlement-decision';
import type {
  CourseAccessRequirementPort,
  FallbackGrantSignalPort,
  ProviderProbe,
} from '../domain/ports';
import { resolveFallback } from '../domain/resolve-fallback';
import { EntitlementRequiredError } from '../domain/resolver-errors';
import {
  COURSE_ACCESS_REQUIREMENT,
  FALLBACK_GRANT_SIGNAL,
  PROVIDER_PROBE,
} from '../entitlement.tokens';

/**
 * The single, reusable entitlement decision point (035, FR-001). Both enrollment (015) and
 * course-content access consult it through the rebound `ENTITLEMENT` token, so there is exactly one
 * place the "may this account access this resource?" decision is made.
 *
 * Composition with the 008 EntitlementRegistry (so 029's resolver is never broken):
 *   1. real provider present    → defer ENTIRELY to it for EVERY course; the fallback never runs, no
 *                                 signal (FR-006). The provider already returns allow for genuinely free /
 *                                 un-priced courses, so a free course still resolves to allow — but via
 *                                 the authoritative resolver, and a billing-priced course is denied for an
 *                                 unpaid buyer regardless of the `accessRequirement` attribute. This MUST
 *                                 precede the free short-circuit: 029 paywalls a course via `setProduct`
 *                                 without ever touching `accessRequirement` (still default 'free'), so a
 *                                 free-first short-circuit would let an unpaid buyer in.
 *   2. no provider + `free`      → allow (a free resource is never constrained by the fallback, FR-002).
 *   3. no provider + `allow`     → emit ONE alarmable fallback-grant signal, then allow (FR-005).
 *   4. no provider + `deny`      → refuse with EntitlementUnavailableError (fail closed, FR-004).
 *
 * The richer `EntitlementDecision` drives the signal; the port surface stays boolean for compatibility.
 * No HTTP/SQL/Redis here — all I/O is behind ports; the env is read via the typed config accessor.
 */
@Injectable()
export class EntitlementGuard implements EntitlementPort {
  constructor(
    @Inject(COURSE_ACCESS_REQUIREMENT)
    private readonly courseAccess: CourseAccessRequirementPort,
    @Inject(PROVIDER_PROBE) private readonly provider: ProviderProbe,
    @Inject(FALLBACK_GRANT_SIGNAL) private readonly signal: FallbackGrantSignalPort,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Boolean port surface (008 `EntitlementPort`). Returns `true` when access is granted; throws on a
   * refusal so 015's `if (!allowed) throw …` boundary and the distinct-code requirement both hold. The
   * code distinguishes WHO refused:
   *   - the real 039 resolver refused (no live entitlement) → `EntitlementRequiredError`
   *     (`ENTITLEMENT_REQUIRED`, "you don't have access to this paid course").
   *   - the interim fallback refused (no provider, deny mode) → `EntitlementUnavailableError`
   *     (`ENTITLEMENT_UNAVAILABLE`, "purchasing isn't available yet").
   * Both are 403 and distinct from not-enrolled (404) and not-authorized (403 FORBIDDEN).
   */
  async isAllowed(tenantId: string, accountId: string, resource: string): Promise<boolean> {
    const decision = await this.decide(tenantId, accountId, resource);
    if (!decision.allowed) {
      throw decision.source === 'provider'
        ? new EntitlementRequiredError()
        : new EntitlementUnavailableError();
    }
    return true;
  }

  /** The internal decision (drives the signal). Exposed for the content-access consumer and tests. */
  async decide(
    tenantId: string,
    accountId: string,
    courseId: string,
  ): Promise<EntitlementDecision> {
    // 1. A real provider (029/039) wins entirely for EVERY course — the fallback never runs. This MUST
    //    precede the free short-circuit: billing paywalls via `setProduct` and never sets
    //    `accessRequirement`, so a free-first short-circuit would bypass the resolver and admit an unpaid
    //    buyer (regressing 029's paywall). The provider returns allow for genuinely free / un-priced
    //    courses, so free courses still resolve to allow — via the authoritative resolver.
    if (this.provider.hasProvider()) {
      const allowed = await this.provider.isAllowed(tenantId, accountId, courseId);
      return allowed ? allowDecision('provider') : denyDecision('provider');
    }

    // 2. No real provider: a free course is never constrained by the fallback (FR-002).
    const requirement = await this.courseAccess.accessRequirement(tenantId, courseId);
    if (requirement === 'free') return allowDecision('fallback');

    // 3/4. No real provider — apply the configured fallback policy to this paid resource.
    const policy = resolveFallback(this.config.nodeEnv, this.config.entitlementFallbackPolicy);
    if (policy === 'deny') return denyDecision('fallback');

    // allow: surface a paid resource for free — emit exactly one alarmable signal (no PII). The signal
    // adapter owns the counter increment, so one grant ⇒ one signal ⇒ one count (SC-003).
    this.signal.emitGrant({ tenantId, accountId, courseId, accessRequirement: 'paid' });
    return allowDecision('fallback');
  }
}
