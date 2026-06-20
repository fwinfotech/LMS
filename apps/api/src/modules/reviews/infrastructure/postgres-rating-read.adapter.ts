import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { RatingReadPort } from '../domain/ports';
import type { RatingTally } from '../domain/rating-aggregate';

const db = () => getClient('primary');

/**
 * Tenant-scoped GROUP BY over *counting* reviews (state='visible' AND deleted_at IS NULL) → per-star
 * tally for `computeAggregate` (INV-4/INV-7). A hidden or soft-deleted review never contributes, and a
 * cross-organization row is never counted.
 */
@Injectable()
export class PostgresRatingReadAdapter implements RatingReadPort {
  async tally(tenantId: string, courseId: string): Promise<RatingTally> {
    const rows = await db().$queryRaw<Array<{ stars: number; n: bigint }>>`
      SELECT stars, COUNT(*)::bigint AS n
      FROM course_review
      WHERE tenant_id = ${tenantId}::uuid
        AND course_id = ${courseId}::uuid
        AND state = 'visible'
        AND deleted_at IS NULL
      GROUP BY stars
    `;
    const byStar: Partial<Record<1 | 2 | 3 | 4 | 5, number>> = {};
    for (const row of rows) {
      const star = Number(row.stars);
      if (star >= 1 && star <= 5) {
        byStar[star as 1 | 2 | 3 | 4 | 5] = Number(row.n);
      }
    }
    return { byStar };
  }
}
