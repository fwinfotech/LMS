import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { EnrollmentAccessPort } from '../domain/resolver-ports';

const db = () => getClient('primary');

/**
 * Drives 015's enrollment access (039 → 015, FR-013). `suspend` sets an ACTIVE enrollment to
 * `access_suspended` (preserving the record + progress; never withdraws). `restore` sets an
 * `access_suspended` enrollment back to `active`. Both are tenant-scoped and no-ops when there is no
 * matching enrollment in the target state (a learner may hold an entitlement without an enrollment, or a
 * withdrawn enrollment must NOT be silently reactivated by a re-grant — withdrawal stays explicit).
 */
@Injectable()
export class EnrollmentAccessAdapter implements EnrollmentAccessPort {
  async suspend(tenantId: string, accountId: string, courseId: string): Promise<void> {
    await db().enrollment.updateMany({
      where: { tenantId, learnerId: accountId, courseId, status: 'active' },
      data: { status: 'access_suspended' },
    });
  }

  async restore(tenantId: string, accountId: string, courseId: string): Promise<void> {
    await db().enrollment.updateMany({
      where: { tenantId, learnerId: accountId, courseId, status: 'access_suspended' },
      data: { status: 'active' },
    });
  }
}
