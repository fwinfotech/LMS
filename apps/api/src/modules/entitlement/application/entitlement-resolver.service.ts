import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { AppConfigService } from '../../../config/app-config.service';
import type { EntitlementPort } from '../../auth/domain/ports';
import { anyLiveSource } from '../domain/entitlement.rules';
import type { CourseProductLookup, EntitlementRepository } from '../domain/resolver-ports';
import { COURSE_PRODUCT_LOOKUP, ENTITLEMENT_REPOSITORY } from '../entitlement.tokens';

/**
 * The single authoritative paid-entitlement resolver (039). Registered into the 008 `EntitlementRegistry`,
 * so 035's guard defers entirely to it (provider-wins-first) and 015's enrollment + content-access consult
 * it with no call-site change (FR-007, SC-008). Replaces 029's interim derived `BillingEntitlementService`.
 *
 * `isAllowed(tenant, account, course)`:
 *   - free course (NO active billing product AND NO covering subscription plan) ⇒ allow — a free resource
 *     is never constrained (FR-003). A plan-only paid course (no product but a plan covers it) is PAID
 *     (FR-002) and falls through to the entitlement check, so it is NOT silently allowed.
 *   - else allow iff **any** live entitlement covers the course (FR-001/002/006), evaluated against the
 *     live entitlement state with no positive cache (Clarification — grant/revoke take effect immediately).
 *
 * No HTTP/SQL/cache here — all I/O is behind ports; the clock is injected so liveness is deterministic.
 */
@Injectable()
export class EntitlementResolverService implements EntitlementPort {
  constructor(
    @Inject(ENTITLEMENT_REPOSITORY) private readonly entitlements: EntitlementRepository,
    @Inject(COURSE_PRODUCT_LOOKUP) private readonly products: CourseProductLookup,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly config: AppConfigService,
  ) {}

  async isAllowed(tenantId: string, accountId: string, courseId: string): Promise<boolean> {
    // Free / un-priced course → never constrained. A course is free ONLY when it has neither an active
    // product NOR a covering subscription plan; a plan-only paid course is paid (FR-002) and falls through.
    if (!(await this.products.hasPaidOffering(tenantId, courseId))) return true;

    const records = await this.entitlements.liveFor(tenantId, accountId, courseId);
    return anyLiveSource(records, this.clock.now(), this.config.entitlementGraceWindowHours);
  }
}
