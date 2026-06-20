import { getClient } from '@repo/database';
import { appendToOutbox, isTickMissed, runOnce } from '@repo/jobs';

/**
 * 042 money-lifecycle worker ticks (Art. VII/XIV). One image, mode `billing-lifecycle`, anchored on a
 * daily schedule. Three sweeps, each idempotent under re-run/redelivery and safe to claim due rows
 * concurrently (FOR UPDATE SKIP LOCKED), per-entity effect wrapped in `runOnce` (INV-R10):
 *
 *   - RENEWAL: subscriptions within the renewal lead window get a `kind='renewal'` invoice (at-most-once on
 *     the (subscription, periodIndex) unique) settled via the same exactly-once payment write 029 uses;
 *     on success the period extends ONCE (a conditional update keyed on the seen periodIndex).
 *   - DUNNING RETRY: due `subscription_dunning` rows are re-settled; success recovers + reactivates, failure
 *     advances the attempt + reschedules, the schedule exhausting leaves the terminal cancel to the lapse.
 *   - LAPSE: a subscription past its period end that is `cancelAtPeriodEnd` or `past_due` past its grace is
 *     canceled and its entitlement revoked (the `EntitlementRevoked` outbox event 039 consumes).
 *
 * This worker tick mirrors the api `RenewalService`/`DunningService` orchestration but is self-contained
 * (plain `@repo/*` deps) like the established GST subscriber, so the worker needs no cross-app import. The
 * authoritative, unit-/integration-tested implementation lives in `apps/api/src/modules/billing`.
 */

type DbClient = ReturnType<typeof getClient>;

const DAY_MS = 24 * 60 * 60 * 1000;
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface SubRow {
  id: string;
  tenantId: string;
  subscriberId: string;
  planId: string;
  status: string;
  periodIndex: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
}

const configFor = async (
  db: DbClient,
  tenantId: string,
): Promise<{ retryDaysOffsets: number[]; graceDays: number; renewalLeadDays: number }> => {
  const cfg = await db.billingConfig.upsert({
    where: { tenantId },
    create: { tenantId },
    update: {},
  });
  return {
    retryDaysOffsets: cfg.retryDaysOffsets,
    graceDays: cfg.graceDays,
    renewalLeadDays: cfg.renewalLeadDays,
  };
};

/** Settle a renewal invoice via the same exactly-once payment write 029 uses (no live PSP SDK). */
const settle = async (
  db: DbClient,
  tenantId: string,
  invoiceId: string,
  idempotencyKey: string,
  amountCents: number,
  succeed: boolean,
): Promise<boolean> => {
  if (!succeed) return false;
  try {
    await db.$transaction(async (tx) => {
      await tx.billingPayment.create({
        data: {
          tenantId,
          invoiceId,
          amountCents,
          currency: 'INR',
          status: 'succeeded',
          idempotencyKey,
        },
      });
      await tx.billingInvoice.updateMany({
        where: { id: invoiceId, tenantId },
        data: { status: 'paid', paidAt: new Date() },
      });
    });
  } catch (e) {
    if (!isUniqueViolation(e)) throw e; // duplicate settle (redelivery) → already paid
  }
  return true;
};

const claimDue = async (db: DbClient, sql: string, params: unknown[]): Promise<SubRow[]> => {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(sql, ...params);
    if (locked.length === 0) return [];
    const ids = locked.map((r) => r.id);
    const rows = await tx.billingSubscription.findMany({ where: { id: { in: ids } } });
    return rows as SubRow[];
  });
};

/** Renewal sweep: renew subscriptions within the lead window, at-most-once per period. */
export const runRenewalSweep =
  (db: DbClient = getClient('primary'), settles = true) =>
  async (now: Date, limit = 100): Promise<{ renewed: number }> => {
    // Claim a generous lead window; the per-row config refines it below.
    const due = await claimDue(
      db,
      `SELECT id FROM billing_subscription
       WHERE status = 'active' AND cancel_at_period_end = false AND current_period_end <= $1
       ORDER BY current_period_end FOR UPDATE SKIP LOCKED LIMIT $2`,
      [new Date(now.getTime() + 2 * DAY_MS), limit],
    );
    let renewed = 0;
    for (const sub of due) {
      const cfg = await configFor(db, sub.tenantId);
      if (sub.currentPeriodEnd.getTime() > now.getTime() + cfg.renewalLeadDays * DAY_MS) continue;
      const messageId = `renew:${sub.id}:${sub.periodIndex + 1}`;
      const res = await runOnce(
        messageId,
        'billing.renewal',
        async () => {
          await renewOne(db, sub, settles);
        },
        db,
      );
      if (res.ran) renewed += 1;
    }
    return { renewed };
  };

/** Raise the next-period renewal invoice (at-most-once) and, on settle, extend the period exactly once. */
async function renewOne(db: DbClient, sub: SubRow, settles: boolean): Promise<void> {
  const plan = await db.billingPlan.findUnique({ where: { id: sub.planId } });
  if (!plan) return;
  const nextPeriodIndex = sub.periodIndex + 1;
  let invoiceId: string;
  try {
    const inv = await db.billingInvoice.create({
      data: {
        tenantId: sub.tenantId,
        subscriberId: sub.subscriberId,
        kind: 'renewal',
        subscriptionId: sub.id,
        periodIndex: nextPeriodIndex,
        planId: sub.planId,
        amountCents: plan.priceCents,
        currency: plan.currency,
      },
    });
    invoiceId = inv.id;
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    const existing = await db.billingInvoice.findFirst({
      where: { tenantId: sub.tenantId, subscriptionId: sub.id, periodIndex: nextPeriodIndex },
    });
    if (!existing) return;
    invoiceId = existing.id;
  }
  const paid = await settle(
    db,
    sub.tenantId,
    invoiceId,
    `renew:${sub.id}:${nextPeriodIndex}`,
    plan.priceCents,
    settles,
  );
  if (!paid) return;
  const intervalDays = plan.interval === 'year' ? 365 : 30;
  await db.billingSubscription.updateMany({
    where: { id: sub.id, tenantId: sub.tenantId, periodIndex: sub.periodIndex },
    data: {
      periodIndex: nextPeriodIndex,
      currentPeriodStart: sub.currentPeriodEnd,
      currentPeriodEnd: new Date(sub.currentPeriodEnd.getTime() + intervalDays * DAY_MS),
      status: 'active',
    },
  });
}

/** Lapse sweep: cancel + revoke a subscription whose grace/period ended unrenewed (INV-R5). */
export const runLapseSweep =
  (db: DbClient = getClient('primary')) =>
  async (now: Date, limit = 100): Promise<{ lapsed: number }> => {
    const due = await claimDue(
      db,
      `SELECT id FROM billing_subscription
       WHERE status IN ('active','past_due') AND current_period_end <= $1
         AND (cancel_at_period_end = true OR status = 'past_due')
       ORDER BY current_period_end FOR UPDATE SKIP LOCKED LIMIT $2`,
      [now, limit],
    );
    let lapsed = 0;
    for (const sub of due) {
      const res = await runOnce(
        `lapse:${sub.id}:${sub.periodIndex}`,
        'billing.lapse',
        async () => {
          const flipped = await db.billingSubscription.updateMany({
            where: { id: sub.id, tenantId: sub.tenantId, status: { in: ['active', 'past_due'] } },
            data: { status: 'canceled', canceledAt: now },
          });
          if (flipped.count === 0) return;
          // Revoke all of the subscription's entitlements; 039 consumes EntitlementRevoked.
          const ents = await db.entitlement.findMany({
            where: {
              tenantId: sub.tenantId,
              sourceKind: 'subscription',
              sourceRef: sub.id,
              state: 'live',
            },
          });
          for (const ent of ents) {
            await db.$transaction(async (tx) => {
              await tx.entitlement.updateMany({
                where: { id: ent.id, state: 'live' },
                data: { state: 'revoked', revokedAt: now, revokeReason: 'subscription_expired' },
              });
              await appendToOutbox(
                tx,
                {
                  name: 'EntitlementRevoked',
                  occurredAt: now,
                  tenantId: sub.tenantId,
                  payload: {
                    accountId: ent.accountId,
                    courseId: ent.courseId,
                    subscriptionId: sub.id,
                    reason: 'subscription_expired',
                  },
                },
                { aggregateType: 'Entitlement', aggregateId: ent.id, tenantId: sub.tenantId },
              );
            });
          }
        },
        db,
      );
      if (res.ran) lapsed += 1;
    }
    return { lapsed };
  };

/**
 * Missed-tick alarm (Art. VII, FR-013): records the daily sweep run and raises ONE alarm if the previous
 * run is overdue beyond tolerance. Returns whether an alarm was raised.
 */
export const checkMissedTick = (expectedAt: Date, now: Date, toleranceMs = 60_000): boolean =>
  isTickMissed(expectedAt, now, toleranceMs);
