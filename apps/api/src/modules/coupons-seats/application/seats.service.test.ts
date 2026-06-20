import { randomUUID } from 'node:crypto';

import type { AuditRecordPort } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../../auth/application/policy.service';
import type { EnrollmentsService } from '../../enrollments/application/enrollments.service';
import type {
  MemberLookup,
  SeatAssignmentRecord,
  SeatAssignmentRepository,
  SeatBillingPort,
  SeatPoolRecord,
  SeatPoolRepository,
} from '../domain/ports';
import { SeatsService } from './seats.service';

const ids = { uuid: () => randomUUID() };
const audit: AuditRecordPort = { record: async () => {} };
const clock = { now: () => new Date('2026-06-20T00:00:00.000Z') };

/** The fake mutates assignedSeats in place to model the under-lock counter, so it holds a writable view. */
type MutableSeatPool = Omit<SeatPoolRecord, 'assignedSeats'> & { assignedSeats: number };

class FakePoolRepo implements SeatPoolRepository {
  pools = new Map<string, MutableSeatPool>();
  async create(input: {
    id: string;
    tenantId: string;
    courseId: string;
    totalSeats: number;
    currency: string;
  }): Promise<SeatPoolRecord> {
    const row: SeatPoolRecord = {
      id: input.id,
      tenantId: input.tenantId,
      courseId: input.courseId,
      totalSeats: input.totalSeats,
      assignedSeats: 0,
      currency: input.currency,
    };
    this.pools.set(row.id, row);
    return row;
  }
  async findById(tenantId: string, poolId: string): Promise<SeatPoolRecord | null> {
    const p = this.pools.get(poolId);
    return p && p.tenantId === tenantId ? p : null;
  }
  async list() {
    return { items: [...this.pools.values()], total: this.pools.size };
  }
}

class FakeAssignmentRepo implements SeatAssignmentRepository {
  rows: (SeatAssignmentRecord & { revoked?: boolean })[] = [];
  constructor(private readonly pools: FakePoolRepo) {}

  async findActive(t: string, poolId: string, learnerId: string) {
    return (
      this.rows.find(
        (r) =>
          r.tenantId === t &&
          r.poolId === poolId &&
          r.learnerId === learnerId &&
          r.status === 'assigned',
      ) ?? null
    );
  }
  async assignUnderLock(input: {
    assignmentId: string;
    tenantId: string;
    poolId: string;
    courseId: string;
    learnerId: string;
  }) {
    const pool = this.pools.pools.get(input.poolId)!;
    const existing = await this.findActive(input.tenantId, input.poolId, input.learnerId);
    if (existing) return { assignment: existing, created: false, exhausted: false };
    if (pool.assignedSeats >= pool.totalSeats) {
      return {
        assignment: {
          id: input.assignmentId,
          tenantId: input.tenantId,
          poolId: input.poolId,
          courseId: input.courseId,
          learnerId: input.learnerId,
          status: 'assigned' as const,
          enrollmentId: null,
        },
        created: false,
        exhausted: true,
      };
    }
    const row: SeatAssignmentRecord = {
      id: input.assignmentId,
      tenantId: input.tenantId,
      poolId: input.poolId,
      courseId: input.courseId,
      learnerId: input.learnerId,
      status: 'assigned',
      enrollmentId: null,
    };
    this.rows.push(row);
    pool.assignedSeats += 1;
    return { assignment: row, created: true, exhausted: false };
  }
  async setEnrollmentId(_t: string, assignmentId: string, enrollmentId: string) {
    const r = this.rows.find((x) => x.id === assignmentId);
    if (r) (r as { enrollmentId: string | null }).enrollmentId = enrollmentId;
  }
  async revokeUnderLock(input: { tenantId: string; poolId: string; learnerId: string }) {
    const active = await this.findActive(input.tenantId, input.poolId, input.learnerId);
    if (!active) return null;
    (active as { status: string }).status = 'revoked';
    const pool = this.pools.pools.get(input.poolId)!;
    pool.assignedSeats -= 1;
    return { ...active, status: 'revoked' as const };
  }
  async countActive(t: string, poolId: string) {
    return this.rows.filter(
      (r) => r.tenantId === t && r.poolId === poolId && r.status === 'assigned',
    ).length;
  }
  async hasActiveForCourse(t: string, accountId: string, courseId: string) {
    return this.rows.some(
      (r) =>
        r.tenantId === t &&
        r.learnerId === accountId &&
        r.courseId === courseId &&
        r.status === 'assigned',
    );
  }
}

class FakeMemberLookup implements MemberLookup {
  members = new Set<string>();
  async isActiveMember(_t: string, accountId: string) {
    return this.members.has(accountId);
  }
}

class FakeBilling implements SeatBillingPort {
  price: number | null = 5000;
  async productPriceCents() {
    return this.price;
  }
  async settlePoolPurchase() {
    return { invoiceId: randomUUID() };
  }
}

const tenantId = randomUUID();
const admin: Principal = { accountId: randomUUID(), tenantId, role: 'org_admin' };
const learnerOf: Principal = { accountId: randomUUID(), tenantId, role: 'learner' };

const make = () => {
  const pools = new FakePoolRepo();
  const assignments = new FakeAssignmentRepo(pools);
  const members = new FakeMemberLookup();
  const billing = new FakeBilling();
  const enrollCalls: { courseId: string; learnerId: string }[] = [];
  const withdrawCalls: { courseId: string; learnerId: string }[] = [];
  const enrollments = {
    enroll: async (_a: Principal, courseId: string, learnerId: string) => {
      enrollCalls.push({ courseId, learnerId });
      return { id: randomUUID(), courseId, learnerId, status: 'active', enrolledAt: '' };
    },
    withdraw: async (_a: Principal, courseId: string, learnerId: string) => {
      withdrawCalls.push({ courseId, learnerId });
    },
  } as unknown as EnrollmentsService;
  const svc = new SeatsService(
    pools,
    assignments,
    members,
    billing,
    enrollments,
    new PolicyService(),
    ids,
    clock,
    audit,
  );
  return { svc, pools, assignments, members, billing, enrollCalls, withdrawCalls };
};

describe('041 SeatsService', () => {
  let ctx: ReturnType<typeof make>;
  const courseId = randomUUID();
  beforeEach(() => {
    ctx = make();
    ctx.members.members.add(learnerOf.accountId);
  });

  describe('buyPool', () => {
    it('non-admin is refused', async () => {
      await expect(
        ctx.svc.buyPool(learnerOf, { courseId, totalSeats: 5, idempotencyKey: 'k' }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_FORBIDDEN' });
    });
    it('requires a paid product', async () => {
      ctx.billing.price = null;
      await expect(
        ctx.svc.buyPool(admin, { courseId, totalSeats: 5, idempotencyKey: 'k' }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_NOT_FOUND' });
    });
    it('rejects totalSeats <= 0', async () => {
      await expect(
        ctx.svc.buyPool(admin, { courseId, totalSeats: 0, idempotencyKey: 'k' }),
      ).rejects.toMatchObject({ code: 'COUPONS_SEATS_VALIDATION_FAILED' });
    });
    it('creates a pool with availableSeats == totalSeats', async () => {
      const v = await ctx.svc.buyPool(admin, { courseId, totalSeats: 5, idempotencyKey: 'k' });
      expect(v).toMatchObject({ totalSeats: 5, assignedSeats: 0, availableSeats: 5 });
    });
  });

  describe('assignSeat', () => {
    it('grants enrollment + decrements available + is idempotent (repeat consumes no seat)', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 2, idempotencyKey: 'k' });
      const v1 = await ctx.svc.assignSeat(admin, pool.id, learnerOf.accountId);
      expect(v1).toMatchObject({ status: 'assigned', availableSeats: 1 });
      expect(ctx.enrollCalls).toHaveLength(1);

      const v2 = await ctx.svc.assignSeat(admin, pool.id, learnerOf.accountId);
      expect(v2.assignmentId).toBe(v1.assignmentId); // same assignment
      expect(v2.availableSeats).toBe(1); // no extra seat consumed
      expect(ctx.assignments.countActive(tenantId, pool.id)).resolves.toBe(1);
    });

    it('refuses a non-member (FR-018) and never invites', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 2, idempotencyKey: 'k' });
      await expect(ctx.svc.assignSeat(admin, pool.id, randomUUID())).rejects.toMatchObject({
        reason: 'learner_not_member',
      });
    });

    it('refuses when the pool is exhausted', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'k' });
      ctx.members.members.add('m2');
      await ctx.svc.assignSeat(admin, pool.id, learnerOf.accountId);
      await expect(ctx.svc.assignSeat(admin, pool.id, 'm2')).rejects.toMatchObject({
        reason: 'pool_exhausted',
      });
    });

    it('non-admin is refused', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'k' });
      await expect(
        ctx.svc.assignSeat(learnerOf, pool.id, learnerOf.accountId),
      ).rejects.toMatchObject({
        code: 'COUPONS_SEATS_FORBIDDEN',
      });
    });
  });

  describe('revokeSeat', () => {
    it('withdraws access, frees the seat for immediate reassignment, retains the row', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'k' });
      await ctx.svc.assignSeat(admin, pool.id, learnerOf.accountId);

      const r = await ctx.svc.revokeSeat(admin, pool.id, learnerOf.accountId);
      expect(r).toMatchObject({ status: 'revoked', availableSeats: 1 });
      expect(ctx.withdrawCalls).toContainEqual({ courseId, learnerId: learnerOf.accountId });
      // row retained (revoked, not deleted)
      expect(ctx.assignments.rows.some((x) => x.status === 'revoked')).toBe(true);

      // freed seat is reassignable immediately (no cooldown)
      const again = await ctx.svc.assignSeat(admin, pool.id, learnerOf.accountId);
      expect(again.status).toBe('assigned');
      expect(again.availableSeats).toBe(0);
    });

    it('refuses when there is no active assignment', async () => {
      const pool = await ctx.svc.buyPool(admin, { courseId, totalSeats: 1, idempotencyKey: 'k' });
      await expect(ctx.svc.revokeSeat(admin, pool.id, learnerOf.accountId)).rejects.toMatchObject({
        code: 'SEAT_ASSIGNMENT_NOT_FOUND',
      });
    });
  });
});
