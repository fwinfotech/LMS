import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { CourseProductLookup } from '../domain/resolver-ports';

const db = () => getClient('primary');

/**
 * Free-vs-paid decision (039, FR-002/FR-003). A course carries a PAID offering when EITHER an active
 * `billing_product` exists for it OR an active `billing_plan` covers it (its `courseIds` includes the
 * course, or it `coversAllCourses`). A course is FREE only when NEITHER exists. This closes the
 * plan-only-paid leak: a course paywalled purely via a subscription plan (no product) is genuinely paid
 * (FR-002) and must NOT short-circuit to allow. Tenant-scoped (INV-5).
 */
@Injectable()
export class PrismaCourseProductLookup implements CourseProductLookup {
  async hasPaidOffering(tenantId: string, courseId: string): Promise<boolean> {
    const product = await db().billingProduct.findUnique({
      where: { tenantId_courseId: { tenantId, courseId } },
    });
    if (product && product.active) return true;

    // An active plan that covers all courses, or that lists this course explicitly, makes it paid.
    const coveringPlan = await db().billingPlan.findFirst({
      where: {
        tenantId,
        active: true,
        OR: [{ coversAllCourses: true }, { courseIds: { has: courseId } }],
      },
      select: { id: true },
    });
    return coveringPlan != null;
  }
}
