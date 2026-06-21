/**
 * T039 (US3, SC-004/FR-009): the sweeper expires a due ACTIVE TEMPORARY grant exactly once,
 * withdraws the extra seats (the resolved seatAllowance drops), audits seat.grant_expired
 * with a "system" actor; an expired grant never lingers as a free entitlement; org-scoped.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
} from './helpers.js';
import { BillingTrialSweeper } from '../src/billing/billing-trial.sweeper.js';
import { getSeats } from './billing-helpers.js';
import { seedSeatGrant, seedSubscription } from './billing-helpers.js';

describe('US3 — temporary seat-grant expiry (T039)', () => {
  let h: Harness;
  let sweeper: BillingTrialSweeper;

  beforeAll(async () => {
    h = await createHarness();
    sweeper = h.app.get(BillingTrialSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a due ACTIVE grant is expired exactly once; the allowance drops; system actor', async () => {
    const org = await createOrgWithOwner(h);
    const sub = await seedSubscription(h, org, {
      planKey: 'therapy_pro',
      status: 'ACTIVE',
      seats: 5,
    });
    const grantId = await seedSeatGrant(h, org, sub.id, {
      seats: 3,
      expiresAt: new Date(Date.now() - 3600_000),
    });

    const before = await getSeats(h, org.orgId, org.owner.accessToken);
    expect(before.body['seatAllowance']).toBe(8);

    await sweeper.sweep();
    const grant = await h.prisma.seatGrant.findUnique({ where: { id: grantId } });
    expect(grant?.status).toBe('EXPIRED');

    const after = await getSeats(h, org.orgId, org.owner.accessToken);
    expect(after.body['seatAllowance']).toBe(5); // extra seats withdrawn

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'seat.grant_expired',
    });
    expect(events.length).toBe(1);
    expect(events[0]?.actorType).toBe('SYSTEM');

    // Re-run does not double-expire.
    await sweeper.sweep();
    const again = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'seat.grant_expired',
    });
    expect(again.length).toBe(1);
  });
});
