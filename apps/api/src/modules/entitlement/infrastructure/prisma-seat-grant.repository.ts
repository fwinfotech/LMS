import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type { SeatGrantRecord, SeatGrantRepository } from '../domain/resolver-ports';

const db = () => getClient('primary');

const toRecord = (r: {
  id: string;
  tenantId: string;
  accountId: string;
  courseId: string;
  state: string;
}): SeatGrantRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  accountId: r.accountId,
  courseId: r.courseId,
  state: r.state as SeatGrantRecord['state'],
});

/**
 * Seat-grant store (039 P4). Assignment is idempotent: while a seat for (tenant, account, course) is
 * `assigned`, a retried assign returns the existing grant (no second seat, no second entitlement). The
 * unique-by-state is enforced in application terms here (no partial unique index in the schema) by a
 * find-then-create guarded against a concurrent P2002 race on the PK.
 */
@Injectable()
export class PrismaSeatGrantRepository implements SeatGrantRepository {
  async assign(input: {
    tenantId: string;
    accountId: string;
    courseId: string;
    assignedBy: string;
    now: Date;
  }): Promise<{ seatGrant: SeatGrantRecord; created: boolean }> {
    const existing = await db().seatGrant.findFirst({
      where: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        courseId: input.courseId,
        state: 'assigned',
      },
    });
    if (existing) return { seatGrant: toRecord(existing), created: false };
    try {
      const created = await db().seatGrant.create({
        data: {
          tenantId: input.tenantId,
          accountId: input.accountId,
          courseId: input.courseId,
          assignedBy: input.assignedBy,
          state: 'assigned',
          assignedAt: input.now,
        },
      });
      return { seatGrant: toRecord(created), created: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await db().seatGrant.findFirst({
          where: {
            tenantId: input.tenantId,
            accountId: input.accountId,
            courseId: input.courseId,
            state: 'assigned',
          },
        });
        if (winner) return { seatGrant: toRecord(winner), created: false };
      }
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<SeatGrantRecord | null> {
    const row = await db().seatGrant.findFirst({ where: { id, tenantId } });
    return row ? toRecord(row) : null;
  }

  async release(tenantId: string, id: string, now: Date): Promise<boolean> {
    const res = await db().seatGrant.updateMany({
      where: { id, tenantId, state: 'assigned' },
      data: { state: 'released', releasedAt: now },
    });
    return res.count > 0;
  }
}
