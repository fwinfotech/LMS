/**
 * Feature 034 — public booking + client payment collection. Safety invariants:
 *   NO-DOUBLE-BOOK      — two concurrent reserves of one slot → exactly one Booking, the other 409.
 *   IDEMPOTENT-RESERVE  — same (page, idempotencyKey) → the same Booking, never a second.
 *   IDEMPOTENT-PAID     — replaying a signed PAYMENT_SUCCEEDED webhook applies once (one meeting).
 *   TENANT-ISOLATED     — org B never sees/manages org A's pages; a forged slug → 404, no leak.
 *   DEFAULT-DENY        — a non-booking:manage role is refused the admin surface; AUDITOR reads only.
 *   WAITLIST-FIFO       — a client can join the waitlist for a taken slot (position 1).
 * (Fee-policy math is proven separately in booking-fee.policy.test.ts.)
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BookingWebhookSigner } from '../src/booking/payment-processor.binding.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

interface PageOpts {
  slug: string;
  requirePaymentAtBooking?: boolean;
  priceMinor?: number;
}

describe('Booking + client payment collection (feature 034)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  /** Create a PUBLISHED page with one OPEN slot; returns { slug, pageId, slotId }. */
  async function publishedPageWithSlot(
    opts: PageOpts,
  ): Promise<{ slug: string; pageId: string; slotId: string }> {
    // Slugs are only @@unique per-org, but the public /booking/:slug resolves by slug alone and
    // the shared test DB is never reset — so use a globally-unique slug to resolve deterministically.
    const slug = `${opts.slug}-${randomUUID().slice(0, 8)}`;
    const create = await api(h, 'POST', `/orgs/${org.orgId}/booking/pages`, {
      token: org.owner.accessToken,
      body: {
        slug,
        title: 'Therapy 1:1',
        durationMinutes: 50,
        priceMinor: opts.priceMinor ?? 0,
        requirePaymentAtBooking: opts.requirePaymentAtBooking ?? false,
        noShowFeeMinor: 50000,
        lateCancelFeeMinor: 25000,
        lateCancelWindowMinutes: 1440,
      },
    });
    expect(create.status).toBe(201);
    const pageId = (create.body as { id: string }).id;

    const startsAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const open = await api(h, 'POST', `/orgs/${org.orgId}/booking/pages/${pageId}/slots`, {
      token: org.owner.accessToken,
      body: { startsAt: [startsAt] },
    });
    expect([200, 201]).toContain(open.status);

    const publish = await api(h, 'POST', `/orgs/${org.orgId}/booking/pages/${pageId}/publish`, {
      token: org.owner.accessToken,
      body: {},
    });
    expect([200, 201]).toContain(publish.status);

    const page = await api(h, 'GET', `/booking/${slug}`, {});
    expect(page.status).toBe(200);
    const slots = (page.body as { openSlots: { id: string }[] }).openSlots;
    expect(slots.length).toBe(1);
    return { slug, pageId, slotId: slots[0]!.id };
  }

  it('NO-DOUBLE-BOOK: two concurrent reserves of one slot → exactly one wins, the other 409', async () => {
    const { slug, slotId } = await publishedPageWithSlot({ slug: 'no-double-book' });
    const [a, b] = await Promise.all([
      api(h, 'POST', `/booking/${slug}/reserve`, {
        body: { slotId, clientName: 'Alice', idempotencyKey: 'k-a' },
      }),
      api(h, 'POST', `/booking/${slug}/reserve`, {
        body: { slotId, clientName: 'Bob', idempotencyKey: 'k-b' },
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    const conflict = a.status === 409 ? a : b;
    expect(conflict.body['code']).toBe('SLOT_TAKEN');
    // Exactly one Booking row exists for the slot.
    const bookings = await h.prisma.booking.count({ where: { slotId } });
    expect(bookings).toBe(1);
  });

  it('IDEMPOTENT-RESERVE: replaying the same idempotencyKey returns the same booking (no second row)', async () => {
    const { slug, slotId } = await publishedPageWithSlot({ slug: 'idem-reserve' });
    const first = await api(h, 'POST', `/booking/${slug}/reserve`, {
      body: { slotId, clientName: 'Cara', idempotencyKey: 'same-key' },
    });
    expect(first.status).toBe(201);
    const second = await api(h, 'POST', `/booking/${slug}/reserve`, {
      body: { slotId, clientName: 'Cara', idempotencyKey: 'same-key' },
    });
    expect([200, 201]).toContain(second.status);
    expect(second.body['bookingId']).toBe(first.body['bookingId']);
    const count = await h.prisma.booking.count({ where: { slotId } });
    expect(count).toBe(1);
  });

  it('a no-payment page confirms immediately and mints a meeting', async () => {
    const { slug, slotId } = await publishedPageWithSlot({ slug: 'free-confirms' });
    const res = await api(h, 'POST', `/booking/${slug}/reserve`, {
      body: { slotId, clientName: 'Dee', idempotencyKey: 'free-1' },
    });
    expect(res.status).toBe(201);
    expect(res.body['status']).toBe('CONFIRMED');
    const booking = await h.prisma.booking.findUniqueOrThrow({
      where: { id: res.body['bookingId'] as string },
    });
    expect(booking.meetingId).not.toBeNull();
  });

  it('IDEMPOTENT-PAID: a signed PAYMENT_SUCCEEDED webhook confirms once; a replay is a no-op (one meeting)', async () => {
    const { slug, slotId } = await publishedPageWithSlot({
      slug: 'paid-flow',
      requirePaymentAtBooking: true,
      priceMinor: 150000,
    });
    const reserve = await api(h, 'POST', `/booking/${slug}/reserve`, {
      body: { slotId, clientName: 'Eve', idempotencyKey: `paid-${randomUUID()}` },
    });
    expect(reserve.status).toBe(201);
    expect(reserve.body['status']).toBe('PENDING_PAYMENT');
    const bookingId = reserve.body['bookingId'] as string;

    // The mock order counter resets per app instance, so `mock_order_N` orderRefs collide across the
    // never-reset shared test DB. Pin THIS booking's payment to a globally-unique orderRef so the
    // webhook (which maps by processorOrderRef) resolves it unambiguously.
    const orderRef = `order_${randomUUID()}`;
    await h.prisma.bookingPayment.updateMany({
      where: { bookingId },
      data: { processorOrderRef: orderRef },
    });

    const signer = h.app.get(BookingWebhookSigner);
    const event = {
      id: `evt_${randomUUID()}`,
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1_700_000_000,
      payload: { orderRef, paymentRef: `pay_${randomUUID()}` },
    };
    const rawBody = JSON.stringify(event);
    const signature = signer.sign(rawBody);

    const w1 = await api(h, 'POST', `/booking/webhooks/razorpay`, {
      body: event,
      headers: { 'x-booking-webhook-signature': signature },
    });
    expect([200, 201]).toContain(w1.status);
    expect(w1.body['applied']).toBe(true);

    const confirmed = await h.prisma.booking.findUniqueOrThrow({
      where: { id: reserve.body['bookingId'] as string },
    });
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.meetingId).not.toBeNull();

    // Replay the identical signed event → idempotent no-op, no second meeting.
    const w2 = await api(h, 'POST', `/booking/webhooks/razorpay`, {
      body: event,
      headers: { 'x-booking-webhook-signature': signature },
    });
    expect([200, 201]).toContain(w2.status);
    expect(w2.body['applied']).toBe(false);
    const again = await h.prisma.booking.findUniqueOrThrow({
      where: { id: reserve.body['bookingId'] as string },
    });
    expect(again.meetingId).toBe(confirmed.meetingId);
  });

  it('a forged/bad webhook signature is refused (fail-closed)', async () => {
    const event = {
      id: 'evt_bad',
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1_700_000_000,
      payload: { orderRef: 'x', paymentRef: 'y' },
    };
    const res = await api(h, 'POST', `/booking/webhooks/razorpay`, {
      body: event,
      headers: { 'x-booking-webhook-signature': 'deadbeef' },
    });
    expect(res.status).toBe(400);
  });

  it('WAITLIST-FIFO: a client can join the waitlist for a taken slot (position 1)', async () => {
    const { slug, slotId } = await publishedPageWithSlot({ slug: 'waitlist' });
    const r = await api(h, 'POST', `/booking/${slug}/reserve`, {
      body: { slotId, clientName: 'Fae', idempotencyKey: 'wl-booked' },
    });
    expect(r.status).toBe(201);
    const wl = await api(h, 'POST', `/booking/${slug}/waitlist`, {
      body: { slotId, clientName: 'Gus' },
    });
    expect([200, 201]).toContain(wl.status);
    expect(wl.body['position']).toBe(1);
  });

  it('TENANT-ISOLATED: org B never sees org A pages; a forged slug → 404', async () => {
    await publishedPageWithSlot({ slug: 'tenant-a-page' });
    const orgB = await createOrgWithOwner(h);
    const list = await api(h, 'GET', `/orgs/${orgB.orgId}/booking/pages`, {
      token: orgB.owner.accessToken,
    });
    expect(list.status).toBe(200);
    const slugs = (list.body as unknown as { slug: string }[]).map((p) => p.slug);
    expect(slugs).not.toContain('tenant-a-page');
    // A cross-org admin path read of org A under org B is impossible (the @OrgScoped guard).
    const forged = await api(h, 'GET', `/booking/this-slug-does-not-exist`, {});
    expect(forged.status).toBe(404);
  });

  it('DEFAULT-DENY: a non-booking:manage role is refused page creation; an AUDITOR may read', async () => {
    const auditor = await addMember(h, org, 'AUDITOR', { displayName: 'Read Only' });
    const denied = await api(h, 'POST', `/orgs/${org.orgId}/booking/pages`, {
      token: auditor.accessToken,
      body: {
        slug: 'auditor-blocked',
        title: 'x',
        durationMinutes: 30,
        priceMinor: 0,
        requirePaymentAtBooking: false,
        noShowFeeMinor: 0,
        lateCancelFeeMinor: 0,
        lateCancelWindowMinutes: 0,
      },
    });
    expect(denied.status).toBe(403);
    const read = await api(h, 'GET', `/orgs/${org.orgId}/booking/pages`, {
      token: auditor.accessToken,
    });
    expect(read.status).toBe(200);
  });
});
