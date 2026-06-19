import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { SubscriptionCoverage, SubscriptionLifecyclePort } from '../domain/resolver-ports';

const db = () => getClient('primary');

/**
 * Reads a subscription's plan coverage + period end from 029 (039). Drives the subscription grant fan-out
 * (which of the plan's courses to grant) and the period end the liveness rule bounds. Tenant-scoped.
 */
@Injectable()
export class PrismaSubscriptionLifecycleAdapter implements SubscriptionLifecyclePort {
  async coverageFor(
    tenantId: string,
    subscriptionId: string,
  ): Promise<SubscriptionCoverage | null> {
    const sub = await db().billingSubscription.findFirst({
      where: { id: subscriptionId, tenantId },
      include: { plan: true },
    });
    if (!sub) return null;
    return {
      courseIds: sub.plan.courseIds,
      coversAllCourses: sub.plan.coversAllCourses,
      periodEnd: sub.currentPeriodEnd,
    };
  }
}
