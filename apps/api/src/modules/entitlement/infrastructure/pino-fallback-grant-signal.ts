import { Inject, Injectable, Logger } from '@nestjs/common';

import type { FallbackGrantCounter, FallbackGrantSignalPort } from '../domain/ports';
import { FALLBACK_GRANT_COUNTER } from '../entitlement.tokens';

/**
 * In-process counter of fallback grants (035). Singleton — incremented once per emitted signal so
 * "exactly one signal per grant" is assertable (SC-003) and any non-zero production rate is alarmable.
 */
@Injectable()
export class InProcessFallbackGrantCounter implements FallbackGrantCounter {
  private n = 0;

  increment(): void {
    this.n += 1;
  }

  count(): number {
    return this.n;
  }
}

/**
 * The alarmable observability signal (035, FR-005). A `warn`-level structured log with the stable field
 * `event: 'entitlement.fallback_grant'` carrying ids + the classification only — no secrets, no
 * unredacted PII. Emitted ONLY when the interim fallback grants a `paid` resource for free; a non-zero
 * rate in production means a mis-wired or not-yet-wired 029 is leaking paid content, so it pages the
 * operator. Increments the counter exactly once per emit.
 */
@Injectable()
export class PinoFallbackGrantSignal implements FallbackGrantSignalPort {
  private readonly logger = new Logger('EntitlementFallbackGrant');

  constructor(@Inject(FALLBACK_GRANT_COUNTER) private readonly counter: FallbackGrantCounter) {}

  emitGrant(input: {
    tenantId: string;
    accountId: string;
    courseId: string;
    accessRequirement: 'paid';
  }): void {
    this.logger.warn({
      event: 'entitlement.fallback_grant',
      tenantId: input.tenantId,
      accountId: input.accountId,
      courseId: input.courseId,
      accessRequirement: input.accessRequirement,
    });
    this.counter.increment();
  }
}
