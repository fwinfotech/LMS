import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';
import type { DomainEvent } from '@repo/shared-kernel';

import type {
  EntitlementRecord,
  EntitlementSourceKind,
  RevokeReason,
} from '../domain/entitlement.rules';
import type { EntitlementRepository, GrantInput, GrantResult } from '../domain/resolver-ports';

const db = () => getClient('primary');

interface Row {
  id: string;
  tenantId: string;
  accountId: string;
  courseId: string;
  sourceKind: string;
  sourceRef: string;
  state: string;
}

const toRecord = (
  r: Row,
  periodEnd: Date | null,
  subscriptionStatus: string | null,
): EntitlementRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  accountId: r.accountId,
  courseId: r.courseId,
  sourceKind: r.sourceKind as EntitlementSourceKind,
  sourceRef: r.sourceRef,
  state: r.state as EntitlementRecord['state'],
  periodEnd,
  subscriptionStatus,
});

const grantedEvent = (r: {
  tenantId: string;
  accountId: string;
  courseId: string;
  sourceKind: string;
  at: Date;
}): DomainEvent => ({
  name: 'EntitlementGranted',
  occurredAt: r.at,
  tenantId: r.tenantId,
  payload: { accountId: r.accountId, courseId: r.courseId, sourceKind: r.sourceKind },
});

const revokedEvent = (r: {
  tenantId: string;
  accountId: string;
  courseId: string;
  sourceKind: string;
  reason: string;
  at: Date;
}): DomainEvent => ({
  name: 'EntitlementRevoked',
  occurredAt: r.at,
  tenantId: r.tenantId,
  payload: {
    accountId: r.accountId,
    courseId: r.courseId,
    sourceKind: r.sourceKind,
    reason: r.reason,
  },
});

/**
 * The explicit, revocable entitlement store (039). Grant inserts in a transaction and appends
 * `EntitlementGranted` to the 003 outbox in the same tx; a duplicate (P2002 on the natural key) is
 * swallowed as an idempotent no-op so there is exactly one row and exactly one event (INV-1/INV-2). Revoke
 * flips `live`→`revoked` once and appends `EntitlementRevoked` only on that first flip. All reads are
 * tenant-scoped (INV-5). Subscription period ends are joined from 029's `billing_subscription`.
 */
@Injectable()
export class PrismaEntitlementRepository implements EntitlementRepository {
  async grant(input: GrantInput): Promise<GrantResult> {
    try {
      return await db().$transaction(async (tx) => {
        const created = await tx.entitlement.create({
          data: {
            tenantId: input.tenantId,
            accountId: input.accountId,
            courseId: input.courseId,
            sourceKind: input.sourceKind,
            sourceRef: input.sourceRef,
            state: 'live',
            grantedAt: input.now,
          },
        });
        await appendToOutbox(
          tx,
          grantedEvent({
            tenantId: input.tenantId,
            accountId: input.accountId,
            courseId: input.courseId,
            sourceKind: input.sourceKind,
            at: input.now,
          }),
          { aggregateType: 'Entitlement', aggregateId: created.id, tenantId: input.tenantId },
        );
        return { entitlementId: created.id, created: true };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const existing = await db().entitlement.findFirst({
          where: {
            tenantId: input.tenantId,
            accountId: input.accountId,
            courseId: input.courseId,
            sourceKind: input.sourceKind,
            sourceRef: input.sourceRef,
          },
        });
        return { entitlementId: existing!.id, created: false };
      }
      throw e;
    }
  }

  async revoke(
    tenantId: string,
    accountId: string,
    courseId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<boolean> {
    return db().$transaction(async (tx) => {
      const flipped = await tx.entitlement.updateMany({
        where: { tenantId, accountId, courseId, sourceKind, sourceRef, state: 'live' },
        data: { state: 'revoked', revokedAt: now, revokeReason: reason },
      });
      if (flipped.count === 0) return false; // already revoked / nonexistent → no second event
      await appendToOutbox(
        tx,
        revokedEvent({ tenantId, accountId, courseId, sourceKind, reason, at: now }),
        { aggregateType: 'Entitlement', aggregateId: `${accountId}:${courseId}`, tenantId },
      );
      return true;
    });
  }

  async revokeBySourceRef(
    tenantId: string,
    sourceKind: EntitlementSourceKind,
    sourceRef: string,
    reason: RevokeReason,
    now: Date,
  ): Promise<string[]> {
    return db().$transaction(async (tx) => {
      const live = await tx.entitlement.findMany({
        where: { tenantId, sourceKind, sourceRef, state: 'live' },
      });
      if (live.length === 0) return [];
      await tx.entitlement.updateMany({
        where: { tenantId, sourceKind, sourceRef, state: 'live' },
        data: { state: 'revoked', revokedAt: now, revokeReason: reason },
      });
      for (const row of live) {
        await appendToOutbox(
          tx,
          revokedEvent({
            tenantId,
            accountId: row.accountId,
            courseId: row.courseId,
            sourceKind,
            reason,
            at: now,
          }),
          { aggregateType: 'Entitlement', aggregateId: row.id, tenantId },
        );
      }
      return live.map((r) => r.courseId);
    });
  }

  async liveFor(
    tenantId: string,
    accountId: string,
    courseId: string,
  ): Promise<EntitlementRecord[]> {
    const rows = await db().entitlement.findMany({
      where: { tenantId, accountId, courseId },
    });
    return this.withPeriodEnds(rows);
  }

  async findExpiredSubscriptions(now: Date, graceHours: number): Promise<EntitlementRecord[]> {
    const rows = await db().entitlement.findMany({
      where: { state: 'live', sourceKind: 'subscription' },
    });
    const records = await this.withPeriodEnds(rows);
    const cutoffMs = graceHours * 60 * 60 * 1000;
    return records.filter(
      (r) => r.periodEnd != null && now.getTime() > r.periodEnd.getTime() + cutoffMs,
    );
  }

  /**
   * Join 029's subscription period ends AND status so the subscription liveness rule can evaluate. The
   * status read makes liveness fail-closed on a non-`active` subscription (e.g. cancel-at-period-end)
   * independent of any revoke sweep (FIX-2/P2). Default to status `null` (treated as not-active → not
   * live) when the subscription row is missing.
   */
  private async withPeriodEnds(rows: Row[]): Promise<EntitlementRecord[]> {
    const subRefs = [
      ...new Set(rows.filter((r) => r.sourceKind === 'subscription').map((r) => r.sourceRef)),
    ];
    const periodEnds = new Map<string, Date>();
    const statuses = new Map<string, string>();
    if (subRefs.length > 0) {
      const subs = await db().billingSubscription.findMany({
        where: { id: { in: subRefs } },
        select: { id: true, currentPeriodEnd: true, status: true },
      });
      for (const s of subs) {
        periodEnds.set(s.id, s.currentPeriodEnd);
        statuses.set(s.id, s.status);
      }
    }
    return rows.map((r) =>
      r.sourceKind === 'subscription'
        ? toRecord(r, periodEnds.get(r.sourceRef) ?? null, statuses.get(r.sourceRef) ?? null)
        : toRecord(r, null, null),
    );
  }
}
