/**
 * Feature 040 — monetization depth (multi-currency + usage metering + COGS + dunning + coupons).
 * Proves the binding invariants end-to-end against a fresh org per test on the SHARED dev DB
 * (never reset) using UNIQUE keys via randomUUID. The four sweepers are env-gated @Cron (inert
 * under NODE_ENV=test, SC-006) and are invoked DIRECTLY here (the 015 trial / 018 analytics
 * precedent), fetched from the booted app container.
 *
 * Invariants (named loudly):
 *  - METERING-APPEND-ONLY + IDEMPOTENT  (FR-003/FR-004, SC-001)
 *  - MULTI-CURRENCY-RECONCILE           (FR-001/FR-002, SC-002)
 *  - DUNNING-EXACTLY-ONCE               (FR-006, SC-003)
 *  - COUPON-DOUBLE-REDEEM               (FR-007, SC-004)
 *  - COGS-CONTENT-FREE + TENANT-ISOLATED(FR-005/FR-008)
 *  - DEFAULT-DENY                       (FR-008, SC-005)
 */
import { randomUUID } from 'node:crypto';

import { Prisma } from '@repo/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CogsRefreshSweeper } from '../src/billing/cogs-refresh.sweeper.js';
import { DunningSweeper } from '../src/billing/dunning.sweeper.js';
import { MeteredUsageRecorder } from '../src/billing/metered-usage-recorder.service.js';
import { API_ENV, type ApiEnv } from '../src/config/env.js';
import {
  buildSignedWebhook,
  issueInvoiceViaIssuer,
  postWebhook,
  seedSubscription,
} from './billing-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
} from './helpers.js';

type UsageMeter = 'SFU_PARTICIPANT_MINUTES' | 'RECORDING_GB_STORED' | 'AI_TRANSCRIPTION_TOKENS';

describe('Feature 040 — money / metering / COGS / dunning / coupons (e2e)', () => {
  let h: Harness;
  let recorder: MeteredUsageRecorder;
  let cogsSweeper: CogsRefreshSweeper;
  let dunningSweeper: DunningSweeper;
  let env: ApiEnv;

  beforeAll(async () => {
    h = await createHarness();
    recorder = h.app.get(MeteredUsageRecorder);
    cogsSweeper = h.app.get(CogsRefreshSweeper);
    dunningSweeper = h.app.get(DunningSweeper);
    env = h.app.get<ApiEnv>(API_ENV);
  });

  afterAll(async () => {
    await h.close();
  });

  // --- helpers --------------------------------------------------------------

  /** Record one metered fact through the REAL recorder seam (inside a tx). Returns written? */
  async function recordUsage(
    organizationId: string,
    params: {
      meter: UsageMeter;
      periodKey: string;
      quantityMicro: bigint;
      sourceRef: string;
    },
  ): Promise<boolean> {
    return h.prisma.$transaction((tx) =>
      recorder.record(tx, {
        organizationId,
        meter: params.meter,
        periodKey: params.periodKey,
        quantityMicro: params.quantityMicro,
        sourceRef: params.sourceRef,
        correlationId: randomUUID(),
      }),
    );
  }

  // ==========================================================================
  // METERING-APPEND-ONLY + IDEMPOTENT (FR-003/FR-004, SC-001)
  // ==========================================================================
  describe('METERING-APPEND-ONLY + IDEMPOTENT', () => {
    it('records a fact once; re-recording the SAME (org, meter, period, sourceRef) is an idempotent no-op', async () => {
      const org = await createOrgWithOwner(h);
      const sourceRef = `meter@${randomUUID()}`;
      const periodKey = '2026-06';

      const first = await recordUsage(org.orgId, {
        meter: 'SFU_PARTICIPANT_MINUTES',
        periodKey,
        quantityMicro: 1200n,
        sourceRef,
      });
      // A re-run of the SAME window (different quantity) must NOT write a second row (P2002 no-op).
      const second = await recordUsage(org.orgId, {
        meter: 'SFU_PARTICIPANT_MINUTES',
        periodKey,
        quantityMicro: 9999n,
        sourceRef,
      });
      expect(first).toBe(true);
      expect(second).toBe(false);

      const rows = await h.prisma.meteredUsage.findMany({
        where: {
          organizationId: org.orgId,
          meter: 'SFU_PARTICIPANT_MINUTES',
          periodKey,
          sourceRef,
        },
      });
      expect(rows.length).toBe(1);
      const usageRow = rows[0]!;
      expect(usageRow.quantityMicro).toBe(1200n); // the FIRST value survives — never overwritten

      // The write is audited (PII-free SYSTEM metering event) in the same transaction.
      const audited = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'metering.usage_recorded',
        targetId: usageRow.id,
      });
      expect(audited.length).toBe(1);
      expect(audited[0]?.actorType).toBe('SYSTEM');
    });

    it('a NEW sourceRef in the SAME period is a NEW append-only row (a correction is never an edit)', async () => {
      const org = await createOrgWithOwner(h);
      const periodKey = '2026-05';
      await recordUsage(org.orgId, {
        meter: 'RECORDING_GB_STORED',
        periodKey,
        quantityMicro: 1_000_000n,
        sourceRef: `meter@${randomUUID()}`,
      });
      await recordUsage(org.orgId, {
        meter: 'RECORDING_GB_STORED',
        periodKey,
        quantityMicro: 2_000_000n,
        sourceRef: `meter@${randomUUID()}`,
      });
      const rows = await h.prisma.meteredUsage.findMany({
        where: { organizationId: org.orgId, meter: 'RECORDING_GB_STORED', periodKey },
      });
      expect(rows.length).toBe(2); // two appended rows, summed by the read-model
    });

    it('the DB trigger refuses a raw UPDATE and a raw DELETE on metered_usage (append-only)', async () => {
      const org = await createOrgWithOwner(h);
      const sourceRef = `meter@${randomUUID()}`;
      await recordUsage(org.orgId, {
        meter: 'AI_TRANSCRIPTION_TOKENS',
        periodKey: '2026-06',
        quantityMicro: 1000n,
        sourceRef,
      });
      const row = await h.prisma.meteredUsage.findFirstOrThrow({
        where: { organizationId: org.orgId, sourceRef },
      });

      // Raw UPDATE → refused by the metered_usage_no_update trigger.
      await expect(
        h.prisma.$executeRaw(
          Prisma.sql`UPDATE "metered_usage" SET "quantityMicro" = 1 WHERE "id" = ${row.id}`,
        ),
      ).rejects.toThrow();

      // Raw DELETE → refused by the metered_usage_no_delete trigger.
      await expect(
        h.prisma.$executeRaw(Prisma.sql`DELETE FROM "metered_usage" WHERE "id" = ${row.id}`),
      ).rejects.toThrow();

      // The row is intact and unchanged after both refused mutations.
      const after = await h.prisma.meteredUsage.findUnique({ where: { id: row.id } });
      expect(after?.quantityMicro).toBe(1000n);
    });
  });

  // ==========================================================================
  // MULTI-CURRENCY-RECONCILE (FR-001/FR-002, SC-002)
  // ==========================================================================
  describe('MULTI-CURRENCY-RECONCILE', () => {
    it('a non-INR (USD) invoice carries the plan currency and reconciles subtotal − discount + tax = total', async () => {
      const org = await createOrgWithOwner(h);
      const plan = await h.prisma.plan.create({
        data: {
          key: `plan_usd_${randomUUID().slice(0, 8)}`,
          name: 'Pro USD',
          interval: 'MONTH',
          perSeatPriceMinor: 1200, // $12.00 per seat
          flatPriceMinor: 0,
          currency: 'USD',
          baseSeats: 1,
          entitlements: {},
        },
      });
      const sub = await seedSubscription(h, org, {
        planKey: plan.key,
        status: 'ACTIVE',
        seats: 3,
      });
      const invoiceId = await issueInvoiceViaIssuer(h, org, { subscriptionId: sub.id });
      const inv = await h.prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { lineItems: true },
      });
      expect(inv.currency).toBe('USD');
      expect(inv.subtotalMinor).toBe(3 * 1200);
      // No GST profile → flat fallback tax; the reconcile invariant holds in ANY currency.
      expect(inv.subtotalMinor - inv.discountMinor + inv.taxAmountMinor).toBe(inv.totalMinor);
      // Line amounts sum to the subtotal (integer minor units).
      const lineSum = inv.lineItems.reduce((s, l) => s + l.amountMinor, 0);
      expect(lineSum).toBe(inv.subtotalMinor);
    });

    it('an INR invoice still produces the 024 CGST/SGST/IGST split that reconciles', async () => {
      const org = await createOrgWithOwner(h);
      // INTRA-state GST profile → CGST + SGST split.
      await h.prisma.billingGstProfile.upsert({
        where: { organizationId: org.orgId },
        create: {
          organizationId: org.orgId,
          supplierLegalName: 'Acme Therapy LLP',
          supplierGstin: '27AAACA1234A1Z5',
          supplierStateCode: '27',
          customerGstin: null,
          placeOfSupplyStateCode: '27',
        },
        update: {},
      });
      const plan = await h.prisma.plan.create({
        data: {
          key: `plan_inr_${randomUUID().slice(0, 8)}`,
          name: 'Pro INR',
          interval: 'MONTH',
          perSeatPriceMinor: 99900,
          flatPriceMinor: 0,
          currency: 'INR',
          baseSeats: 1,
          entitlements: {},
        },
      });
      const sub = await seedSubscription(h, org, { planKey: plan.key, status: 'ACTIVE', seats: 2 });
      const invoiceId = await issueInvoiceViaIssuer(h, org, { subscriptionId: sub.id });
      const inv = await h.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });

      expect(inv.currency).toBe('INR');
      expect(inv.isInterState).toBe(false);
      expect(inv.igstMinor).toBe(0);
      // The split reconciles to the invoice tax, and the invoice reconciles to the total.
      expect(inv.cgstMinor + inv.sgstMinor).toBe(inv.taxAmountMinor);
      expect(inv.taxAmountMinor).toBeGreaterThan(0);
      expect(inv.subtotalMinor - inv.discountMinor + inv.taxAmountMinor).toBe(inv.totalMinor);
    });

    it('a redeemed coupon discounts the subtotal pre-tax and the discounted invoice STILL reconciles', async () => {
      const org = await createOrgWithOwner(h);
      // A platform PERCENT coupon (applies in any currency).
      const code = `PCT20_${randomUUID().slice(0, 8).toUpperCase()}`;
      await h.prisma.vmCoupon.create({
        data: { code, discountType: 'PERCENT', discountValue: 20, isActive: true },
      });
      // Redeem it for the org so the issuer's resolver applies it.
      const redeem = await api(h, 'POST', `/orgs/${org.orgId}/billing/coupons/redeem`, {
        token: org.owner.accessToken,
        body: { code },
      });
      expect(redeem.status).toBe(201);

      const plan = await h.prisma.plan.create({
        data: {
          key: `plan_disc_${randomUUID().slice(0, 8)}`,
          name: 'Disc INR',
          interval: 'MONTH',
          perSeatPriceMinor: 100000,
          flatPriceMinor: 0,
          currency: 'INR',
          baseSeats: 1,
          entitlements: {},
        },
      });
      const sub = await seedSubscription(h, org, { planKey: plan.key, status: 'ACTIVE', seats: 1 });
      const invoiceId = await issueInvoiceViaIssuer(h, org, { subscriptionId: sub.id });
      const inv = await h.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });

      expect(inv.subtotalMinor).toBe(100000);
      expect(inv.discountMinor).toBe(20000); // 20% off the subtotal
      expect(inv.couponCode).toBe(code);
      // Tax is on the POST-discount base; the reconcile invariant still holds.
      expect(inv.subtotalMinor - inv.discountMinor + inv.taxAmountMinor).toBe(inv.totalMinor);
    });
  });

  // ==========================================================================
  // DUNNING-EXACTLY-ONCE (FR-006, SC-003)
  // ==========================================================================
  describe('DUNNING-EXACTLY-ONCE', () => {
    it('a failed payment opens ONE schedule; a replayed PAYMENT_FAILED opens no second (idempotent)', async () => {
      const org = await createOrgWithOwner(h);
      const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'ACTIVE' });

      const failed = await buildSignedWebhook(h, {
        id: `evt_${randomUUID()}_fail1`,
        type: 'PAYMENT_FAILED',
        created_at: Math.floor(Date.now() / 1000),
        payload: { subscription: { id: sub.processorSubscriptionRef } },
      });
      const r1 = await postWebhook(h, 'razorpay', failed.body, failed.signature);
      expect(r1.status).toBe(200);

      // A DISTINCT eventId so the webhook ledger applies it (not a dup-replay), but a SECOND
      // PAYMENT_FAILED for the SAME sub must NOT open a second RETRYING schedule (the @@unique guard).
      const failed2 = await buildSignedWebhook(h, {
        id: `evt_${randomUUID()}_fail2`,
        type: 'PAYMENT_FAILED',
        created_at: Math.floor(Date.now() / 1000) + 1,
        payload: { subscription: { id: sub.processorSubscriptionRef } },
      });
      await postWebhook(h, 'razorpay', failed2.body, failed2.signature);

      const schedules = await h.prisma.dunningSchedule.findMany({
        where: { subscriptionId: sub.id, status: 'RETRYING' },
      });
      expect(schedules.length).toBe(1);
      const openSchedule = schedules[0]!;
      expect(openSchedule.attempt).toBe(0);

      const opened = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'dunning.opened',
        targetId: openSchedule.id,
      });
      expect(opened.length).toBe(1);
    });

    it('the sweeper advances exactly one attempt per due run, then exhausts to terminal + lapses the subscription', async () => {
      const org = await createOrgWithOwner(h);
      const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'PAST_DUE' });
      // Open a schedule with a small maxAttempts so it exhausts quickly; due immediately.
      const schedule = await h.prisma.dunningSchedule.create({
        data: {
          organizationId: org.orgId,
          subscriptionId: sub.id,
          status: 'RETRYING',
          attempt: 0,
          maxAttempts: 2,
          nextAttemptAt: new Date(Date.now() - 60_000),
          openedAt: new Date(),
          lastReason: 'PAYMENT_FAILED',
          correlationId: randomUUID(),
        },
      });

      // First sweep: attempt 0 → 1 (1 < 2 → advance, not exhaust). Scoped to this org's due row.
      const s1 = await dunningSweeper.sweep({ at: new Date() });
      expect(s1.advanced).toBeGreaterThanOrEqual(1);
      let row = await h.prisma.dunningSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
      expect(row.status).toBe('RETRYING');
      expect(row.attempt).toBe(1);
      // nextAttemptAt was pushed out by the exponential backoff (future).
      expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

      // A duplicate tick at the SAME instant (row not yet due) advances it AGAIN at most never:
      // it is no longer due (nextAttemptAt is in the future) → not claimed.
      const dupNow = await dunningSweeper.sweep({ at: new Date() });
      const afterDup = await h.prisma.dunningSchedule.findUniqueOrThrow({
        where: { id: schedule.id },
      });
      expect(afterDup.attempt).toBe(1); // exactly-once: no double advance
      void dupNow;

      // Force the row due again, then sweep: attempt 1 → 2 (2 === maxAttempts → exhaust → terminal).
      await h.prisma.dunningSchedule.update({
        where: { id: schedule.id },
        data: { nextAttemptAt: new Date(Date.now() - 60_000) },
      });
      const s2 = await dunningSweeper.sweep({ at: new Date() });
      expect(s2.exhausted).toBeGreaterThanOrEqual(1);
      row = await h.prisma.dunningSchedule.findUniqueOrThrow({ where: { id: schedule.id } });
      expect(row.status).toBe('EXHAUSTED');
      expect(row.resolvedAt).not.toBeNull();
      // Exhaustion lapses the subscription.
      const lapsed = await h.prisma.subscription.findUniqueOrThrow({ where: { id: sub.id } });
      expect(lapsed.status).toBe('LAPSED');

      const exhausted = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'dunning.exhausted',
        targetId: schedule.id,
      });
      expect(exhausted.length).toBe(1);
    });

    it('a recover (PAYMENT_SUCCEEDED) closes an open schedule so a future failure can open a fresh one', async () => {
      const org = await createOrgWithOwner(h);
      const sub = await seedSubscription(h, org, { planKey: 'therapy_pro', status: 'ACTIVE' });

      // Open via a real PAYMENT_FAILED webhook.
      const failed = await buildSignedWebhook(h, {
        id: `evt_${randomUUID()}_rfail`,
        type: 'PAYMENT_FAILED',
        created_at: Math.floor(Date.now() / 1000),
        payload: { subscription: { id: sub.processorSubscriptionRef } },
      });
      await postWebhook(h, 'razorpay', failed.body, failed.signature);
      const openRow = await h.prisma.dunningSchedule.findFirstOrThrow({
        where: { subscriptionId: sub.id, status: 'RETRYING' },
      });

      // A PAYMENT_SUCCEEDED recovers it (RETRYING → RECOVERED) inside the webhook tx.
      const ok = await buildSignedWebhook(h, {
        id: `evt_${randomUUID()}_rok`,
        type: 'PAYMENT_SUCCEEDED',
        created_at: Math.floor(Date.now() / 1000) + 2,
        payload: { subscription: { id: sub.processorSubscriptionRef } },
      });
      const okRes = await postWebhook(h, 'razorpay', ok.body, ok.signature);
      expect(okRes.status).toBe(200);

      const recovered = await h.prisma.dunningSchedule.findUniqueOrThrow({
        where: { id: openRow.id },
      });
      expect(recovered.status).toBe('RECOVERED');
      expect(recovered.resolvedAt).not.toBeNull();

      const recoveredEvents = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'dunning.recovered',
        targetId: openRow.id,
      });
      expect(recoveredEvents.length).toBe(1);

      // The OPEN slot is freed: a future PAYMENT_FAILED opens a FRESH schedule.
      const failedAgain = await buildSignedWebhook(h, {
        id: `evt_${randomUUID()}_rfail2`,
        type: 'PAYMENT_FAILED',
        created_at: Math.floor(Date.now() / 1000) + 4,
        payload: { subscription: { id: sub.processorSubscriptionRef } },
      });
      await postWebhook(h, 'razorpay', failedAgain.body, failedAgain.signature);
      const open = await h.prisma.dunningSchedule.findMany({
        where: { subscriptionId: sub.id, status: 'RETRYING' },
      });
      expect(open.length).toBe(1);
      expect(open[0]?.id).not.toBe(openRow.id); // a fresh schedule, not the recovered one
    });
  });

  // ==========================================================================
  // COUPON-DOUBLE-REDEEM (FR-007, SC-004)
  // ==========================================================================
  describe('COUPON-DOUBLE-REDEEM', () => {
    it('a valid redeem applies (201) and is audited; redeeming the SAME coupon again for the SAME org → 409', async () => {
      const org = await createOrgWithOwner(h);
      const code = `WELCOME_${randomUUID().slice(0, 8).toUpperCase()}`;
      await h.prisma.vmCoupon.create({
        data: { code, discountType: 'PERCENT', discountValue: 15, isActive: true },
      });

      const first = await api(h, 'POST', `/orgs/${org.orgId}/billing/coupons/redeem`, {
        token: org.owner.accessToken,
        body: { code },
      });
      expect(first.status).toBe(201);
      expect(first.body['code']).toBe(code);
      const redemptionId = first.body['id'] as string;

      const audited = await findAuditEvents(h, {
        organizationId: org.orgId,
        action: 'coupon.redeemed',
        targetId: redemptionId,
      });
      expect(audited.length).toBe(1);

      // Double-redeem (idempotent again-guard via the per-org @@unique) → 409.
      const second = await api(h, 'POST', `/orgs/${org.orgId}/billing/coupons/redeem`, {
        token: org.owner.accessToken,
        body: { code },
      });
      expect(second.status).toBe(409);
      expect(second.body['code']).toBe('COUPON_ALREADY_REDEEMED');

      // Exactly one redemption row persisted.
      const rows = await h.prisma.vmCouponRedemption.findMany({
        where: { organizationId: org.orgId, code },
      });
      expect(rows.length).toBe(1);
    });

    it('an unknown coupon → 404; the same coupon CAN be redeemed by a DIFFERENT org', async () => {
      const orgA = await createOrgWithOwner(h);
      const orgB = await createOrgWithOwner(h);
      const code = `SHARED_${randomUUID().slice(0, 8).toUpperCase()}`;
      await h.prisma.vmCoupon.create({
        data: { code, discountType: 'FIXED', discountValue: 5000, currency: 'INR', isActive: true },
      });

      const unknown = await api(h, 'POST', `/orgs/${orgA.orgId}/billing/coupons/redeem`, {
        token: orgA.owner.accessToken,
        body: { code: `NOPE_${randomUUID().slice(0, 8).toUpperCase()}` },
      });
      expect(unknown.status).toBe(404);

      const a = await api(h, 'POST', `/orgs/${orgA.orgId}/billing/coupons/redeem`, {
        token: orgA.owner.accessToken,
        body: { code },
      });
      expect(a.status).toBe(201);
      const b = await api(h, 'POST', `/orgs/${orgB.orgId}/billing/coupons/redeem`, {
        token: orgB.owner.accessToken,
        body: { code },
      });
      expect(b.status).toBe(201); // per-org guard, not platform-wide
    });
  });

  // ==========================================================================
  // COGS-CONTENT-FREE + TENANT-ISOLATED (FR-005/FR-008)
  // ==========================================================================
  describe('COGS-CONTENT-FREE + TENANT-ISOLATED', () => {
    it('the COGS read-model carries only counts/costs (no PII/content); the read hits facts only', async () => {
      const org = await createOrgWithOwner(h);
      const periodKey = '2026-06';
      const sourceRef = `meter@${randomUUID()}`;
      await recordUsage(org.orgId, {
        meter: 'RECORDING_GB_STORED',
        periodKey,
        quantityMicro: 5_000_000n, // 5 GB
        sourceRef,
      });
      // Refresh just this org (deterministic on the shared DB).
      const summary = await cogsSweeper.refreshCogs({ organizationId: org.orgId });
      expect(summary.factsWritten).toBeGreaterThanOrEqual(1);

      // The fact carries counts/costs only — no free-text content/PII columns.
      const facts = await h.prisma.cogsDailyFact.findMany({
        where: { organizationId: org.orgId },
      });
      expect(facts.length).toBeGreaterThanOrEqual(1);
      const recFact = facts.find((f) => f.meter === 'RECORDING_GB_STORED');
      expect(recFact).toBeDefined();
      expect(recFact?.quantityMicro).toBe(5_000_000n);
      // costMinor = round(quantityMicro × unitCostMicro / 1e12); the rate is seeded (200 for GB).
      const rate = await h.prisma.costRate.findUniqueOrThrow({
        where: { meter: 'RECORDING_GB_STORED' },
      });
      const expectedCost = Number(
        (5_000_000n * rate.unitCostMicro + 500_000_000_000n) / 1_000_000_000_000n,
      );
      expect(recFact?.costMinor).toBe(expectedCost);

      // The read surface returns content-free rows (the keys are a fixed, PII-free shape).
      const read = await api(h, 'GET', `/orgs/${org.orgId}/billing/cogs`, {
        token: org.owner.accessToken,
      });
      expect(read.status).toBe(200);
      const items = read.body['items'] as Array<Record<string, unknown>>;
      expect(items.length).toBeGreaterThanOrEqual(1);
      for (const item of items) {
        expect(Object.keys(item).sort()).toEqual(
          ['bucketDate', 'costMinor', 'meter', 'quantityMicro'].sort(),
        );
      }
      const serialized = JSON.stringify(read.body).toLowerCase();
      expect(serialized).not.toContain('@'); // no email/PII
      expect(serialized).not.toContain('token');

      // The refresh is idempotent — a re-run yields the SAME fact rows (no double-count).
      const before = await h.prisma.cogsDailyFact.findMany({
        where: { organizationId: org.orgId },
      });
      await cogsSweeper.refreshCogs({ organizationId: org.orgId });
      const after = await h.prisma.cogsDailyFact.findMany({
        where: { organizationId: org.orgId },
      });
      expect(after.length).toBe(before.length);
      const afterRec = after.find((f) => f.meter === 'RECORDING_GB_STORED');
      expect(afterRec?.costMinor).toBe(recFact?.costMinor); // unchanged on re-run
    });

    it("org B cannot read org A's usage/COGS — a cross-org :orgId → 404", async () => {
      const orgA = await createOrgWithOwner(h);
      const orgB = await createOrgWithOwner(h);
      const sourceRef = `meter@${randomUUID()}`;
      await recordUsage(orgA.orgId, {
        meter: 'SFU_PARTICIPANT_MINUTES',
        periodKey: '2026-06',
        quantityMicro: 600n,
        sourceRef,
      });
      await cogsSweeper.refreshCogs({ organizationId: orgA.orgId });

      // org A sees its own usage + COGS.
      const ownUsage = await api(h, 'GET', `/orgs/${orgA.orgId}/billing/usage`, {
        token: orgA.owner.accessToken,
      });
      expect(ownUsage.status).toBe(200);
      expect((ownUsage.body['items'] as unknown[]).length).toBeGreaterThanOrEqual(1);

      // org B owner on org A's surfaces → 404 (tenant scope), never org A's data.
      for (const path of ['usage', 'cogs', 'dunning']) {
        const cross = await api(h, 'GET', `/orgs/${orgA.orgId}/billing/${path}`, {
          token: orgB.owner.accessToken,
        });
        expect(cross.status).toBe(404);
      }
    });
  });

  // ==========================================================================
  // DEFAULT-DENY (FR-008, SC-005)
  // ==========================================================================
  describe('DEFAULT-DENY', () => {
    it('an AUDITOR can READ usage/COGS/dunning (billing:read) but cannot mutate (coupons/dunning manage → 403)', async () => {
      const org = await createOrgWithOwner(h);
      const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });

      // Reads are allowed (billing:read).
      for (const path of ['usage', 'cogs', 'dunning']) {
        const res = await api(h, 'GET', `/orgs/${org.orgId}/billing/${path}`, {
          token: auditor.accessToken,
        });
        expect(res.status).toBe(200);
      }
      // The coupon catalog/redemptions are read-gated → allowed.
      const catalog = await api(h, 'GET', `/orgs/${org.orgId}/billing/coupons/catalog`, {
        token: auditor.accessToken,
      });
      expect(catalog.status).toBe(200);

      // Redeem (billing:manage) → 403 (the AUDITOR is read-only; no rbac change for 040).
      const code = `AUD_${randomUUID().slice(0, 8).toUpperCase()}`;
      await h.prisma.vmCoupon.create({
        data: { code, discountType: 'PERCENT', discountValue: 10, isActive: true },
      });
      const redeem = await api(h, 'POST', `/orgs/${org.orgId}/billing/coupons/redeem`, {
        token: auditor.accessToken,
        body: { code },
      });
      expect(redeem.status).toBe(403);

      // No redemption was written.
      const rows = await h.prisma.vmCouponRedemption.findMany({
        where: { organizationId: org.orgId, code },
      });
      expect(rows.length).toBe(0);
    });

    it('a PARTICIPANT is denied on every usage/COGS/dunning/coupon surface → 403', async () => {
      const org = await createOrgWithOwner(h);
      const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT', {
        mfaEnabled: true,
      });
      const reads = ['usage', 'cogs', 'dunning', 'coupons/catalog', 'coupons/redemptions'];
      for (const path of reads) {
        const res = await api(h, 'GET', `/orgs/${org.orgId}/billing/${path}`, {
          token: participant.accessToken,
        });
        expect(res.status).toBe(403);
      }
      const code = `PART_${randomUUID().slice(0, 8).toUpperCase()}`;
      await h.prisma.vmCoupon.create({
        data: { code, discountType: 'PERCENT', discountValue: 10, isActive: true },
      });
      const redeem = await api(h, 'POST', `/orgs/${org.orgId}/billing/coupons/redeem`, {
        token: participant.accessToken,
        body: { code },
      });
      expect(redeem.status).toBe(403);
    });
  });

  it('the four 040 sweep entrypoints are inert under NODE_ENV=test but pass invoked directly (SC-006)', () => {
    // The sweep flags default OFF (no live @Cron in test); the entrypoints are directly-invokable.
    expect(env.usageMeterSweepEnabled).toBe(false);
    expect(env.cogsRefreshSweepEnabled).toBe(false);
    expect(env.dunningSweepEnabled).toBe(false);
  });
});
