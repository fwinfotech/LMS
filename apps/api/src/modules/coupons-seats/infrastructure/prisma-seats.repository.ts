import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import type {
  SeatAssignmentRecord,
  SeatAssignmentRepository,
  SeatPoolRecord,
  SeatPoolRepository,
} from '../domain/ports';

const db = () => getClient('primary');

interface PoolRow {
  id: string;
  tenantId: string;
  courseId: string;
  totalSeats: number;
  assignedSeats: number;
  currency: string;
}

const toPool = (r: PoolRow): SeatPoolRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  courseId: r.courseId,
  totalSeats: r.totalSeats,
  assignedSeats: r.assignedSeats,
  currency: r.currency,
});

interface AssignmentRow {
  id: string;
  tenantId: string;
  poolId: string;
  courseId: string;
  learnerId: string;
  status: string;
  enrollmentId: string | null;
}

const toAssignment = (r: AssignmentRow): SeatAssignmentRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  poolId: r.poolId,
  courseId: r.courseId,
  learnerId: r.learnerId,
  status: r.status as 'assigned' | 'revoked',
  enrollmentId: r.enrollmentId,
});

@Injectable()
export class PrismaSeatPoolRepository implements SeatPoolRepository {
  async create(input: {
    id: string;
    tenantId: string;
    courseId: string;
    totalSeats: number;
    currency: string;
    purchasedInvoiceId: string | null;
  }): Promise<SeatPoolRecord> {
    const row = await db().seatPool.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        courseId: input.courseId,
        totalSeats: input.totalSeats,
        currency: input.currency,
        purchasedInvoiceId: input.purchasedInvoiceId,
      },
    });
    return toPool(row as PoolRow);
  }

  async findById(tenantId: string, poolId: string): Promise<SeatPoolRecord | null> {
    const row = await db().seatPool.findFirst({ where: { id: poolId, tenantId, deletedAt: null } });
    return row ? toPool(row as PoolRow) : null;
  }

  async list(
    tenantId: string,
    filter: { courseId?: string; page: number; pageSize: number },
  ): Promise<{ items: SeatPoolRecord[]; total: number }> {
    const where: Prisma.SeatPoolWhereInput = {
      tenantId,
      deletedAt: null,
      ...(filter.courseId !== undefined ? { courseId: filter.courseId } : {}),
    };
    const [rows, total] = await Promise.all([
      db().seatPool.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (filter.page - 1) * filter.pageSize,
        take: filter.pageSize,
      }),
      db().seatPool.count({ where }),
    ]);
    return { items: rows.map((r) => toPool(r as PoolRow)), total };
  }
}

interface PoolLockRow {
  id: string;
  total_seats: number;
  assigned_seats: number;
}

@Injectable()
export class PrismaSeatAssignmentRepository implements SeatAssignmentRepository {
  async findActive(
    tenantId: string,
    poolId: string,
    learnerId: string,
  ): Promise<SeatAssignmentRecord | null> {
    const row = await db().seatAssignment.findFirst({
      where: { tenantId, poolId, learnerId, status: 'assigned' },
    });
    return row ? toAssignment(row as AssignmentRow) : null;
  }

  /**
   * Atomic assign under a pool FOR UPDATE lock (041, INV-SEAT-RECONCILE/IDEMPOTENT/POOL-NEVER-OVERSUBSCRIBED).
   * Lock the pool row, return the existing active assignment idempotently, else refuse if exhausted, else
   * create the assignment + increment the counter. The partial-unique index backstops the last-seat race:
   * a concurrent winner makes the loser's insert hit P2002 → return the winner's row, consuming no seat.
   */
  async assignUnderLock(input: {
    assignmentId: string;
    tenantId: string;
    poolId: string;
    courseId: string;
    learnerId: string;
    now: Date;
  }): Promise<{ assignment: SeatAssignmentRecord; created: boolean; exhausted: boolean }> {
    return db().$transaction(async (tx) => {
      const locked = await tx.$queryRaw<PoolLockRow[]>(Prisma.sql`
        SELECT id, total_seats, assigned_seats
        FROM seat_pool
        WHERE id = ${input.poolId}::uuid AND tenant_id = ${input.tenantId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `);
      const pool = locked[0];
      if (!pool) {
        // The pool vanished (deleted) — treat as exhausted-equivalent not-found; caller already validated.
        return {
          assignment: toAssignment({
            id: input.assignmentId,
            tenantId: input.tenantId,
            poolId: input.poolId,
            courseId: input.courseId,
            learnerId: input.learnerId,
            status: 'assigned',
            enrollmentId: null,
          }),
          created: false,
          exhausted: true,
        };
      }

      // Idempotent: an existing active assignment consumes no extra seat.
      const existing = await tx.seatAssignment.findFirst({
        where: {
          tenantId: input.tenantId,
          poolId: input.poolId,
          learnerId: input.learnerId,
          status: 'assigned',
        },
      });
      if (existing) {
        return {
          assignment: toAssignment(existing as AssignmentRow),
          created: false,
          exhausted: false,
        };
      }

      if (pool.assigned_seats >= pool.total_seats) {
        return {
          assignment: toAssignment({
            id: input.assignmentId,
            tenantId: input.tenantId,
            poolId: input.poolId,
            courseId: input.courseId,
            learnerId: input.learnerId,
            status: 'assigned',
            enrollmentId: null,
          }),
          created: false,
          exhausted: true,
        };
      }

      let created: AssignmentRow;
      try {
        created = (await tx.seatAssignment.create({
          data: {
            id: input.assignmentId,
            tenantId: input.tenantId,
            poolId: input.poolId,
            courseId: input.courseId,
            learnerId: input.learnerId,
            status: 'assigned',
            assignedAt: input.now,
          },
        })) as AssignmentRow;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          // Lost the partial-unique race — return the winner, consuming no extra seat.
          const winner = await tx.seatAssignment.findFirst({
            where: {
              tenantId: input.tenantId,
              poolId: input.poolId,
              learnerId: input.learnerId,
              status: 'assigned',
            },
          });
          if (winner) {
            return {
              assignment: toAssignment(winner as AssignmentRow),
              created: false,
              exhausted: false,
            };
          }
        }
        throw e;
      }

      await tx.seatPool.update({
        where: { id: input.poolId },
        data: { assignedSeats: { increment: 1 } },
      });
      await appendToOutbox(
        tx,
        {
          name: 'SeatAssigned',
          occurredAt: input.now,
          tenantId: input.tenantId,
          payload: {
            poolId: input.poolId,
            courseId: input.courseId,
            learnerId: input.learnerId,
            assignmentId: created.id,
          },
        },
        { aggregateType: 'SeatPool', aggregateId: input.poolId, tenantId: input.tenantId },
      );
      return { assignment: toAssignment(created), created: true, exhausted: false };
    });
  }

  async setEnrollmentId(
    tenantId: string,
    assignmentId: string,
    enrollmentId: string,
  ): Promise<void> {
    await db().seatAssignment.updateMany({
      where: { id: assignmentId, tenantId },
      data: { enrollmentId },
    });
  }

  /**
   * Atomic revoke under the pool lock (041, FR-010). Flip the active assignment to revoked (never delete),
   * decrement the counter, append SeatRevoked. The freed seat is immediately reassignable.
   */
  async revokeUnderLock(input: {
    tenantId: string;
    poolId: string;
    learnerId: string;
    now: Date;
  }): Promise<SeatAssignmentRecord | null> {
    return db().$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`
        SELECT id FROM seat_pool
        WHERE id = ${input.poolId}::uuid AND tenant_id = ${input.tenantId}::uuid
        FOR UPDATE
      `);
      const active = await tx.seatAssignment.findFirst({
        where: {
          tenantId: input.tenantId,
          poolId: input.poolId,
          learnerId: input.learnerId,
          status: 'assigned',
        },
      });
      if (!active) return null;

      await tx.seatAssignment.update({
        where: { id: active.id },
        data: { status: 'revoked', revokedAt: input.now },
      });
      await tx.seatPool.update({
        where: { id: input.poolId },
        data: { assignedSeats: { decrement: 1 } },
      });
      await appendToOutbox(
        tx,
        {
          name: 'SeatRevoked',
          occurredAt: input.now,
          tenantId: input.tenantId,
          payload: {
            poolId: input.poolId,
            courseId: active.courseId,
            learnerId: input.learnerId,
            assignmentId: active.id,
          },
        },
        { aggregateType: 'SeatPool', aggregateId: input.poolId, tenantId: input.tenantId },
      );
      return toAssignment({ ...(active as AssignmentRow), status: 'revoked' });
    });
  }

  async countActive(tenantId: string, poolId: string): Promise<number> {
    return db().seatAssignment.count({ where: { tenantId, poolId, status: 'assigned' } });
  }

  async hasActiveForCourse(
    tenantId: string,
    accountId: string,
    courseId: string,
  ): Promise<boolean> {
    const n = await db().seatAssignment.count({
      where: { tenantId, learnerId: accountId, courseId, status: 'assigned' },
    });
    return n > 0;
  }
}
