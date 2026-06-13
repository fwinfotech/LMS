/**
 * T020 (US1, SC-001/SC-013/FR-008…FR-010): an Owner sets seats + places/revokes temporary
 * grants self-serve; a reduction below the active-member count → 409 SEAT_FLOOR_BREACH
 * (nothing changes); seats < 1 / past expiresAt → 400; revoking a non-ACTIVE grant → 409.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  deleteSeatGrant,
  getSeats,
  postSeatGrant,
  putPlan,
  putSeats,
} from './billing-helpers.js';

describe('US1 — seats & temporary grants (T020)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    await putPlan(h, org.orgId, org.owner.accessToken, 'therapy_pro'); // baseSeats 5
  });

  afterAll(async () => {
    await h.close();
  });

  it('PUT seats updates the base count + audits seat.count_changed', async () => {
    const res = await putSeats(h, org.orgId, org.owner.accessToken, 8);
    expect(res.status).toBe(200);
    expect(res.body['baseSeats']).toBe(8);
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'seat.count_changed',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });

  it('a reduction below the active-member count → 409 SEAT_FLOOR_BREACH (nothing changes)', async () => {
    // Owner + 2 members = 3 active members.
    await addMember(h, org, 'HOST');
    await addMember(h, org, 'PARTICIPANT');
    const res = await putSeats(h, org.orgId, org.owner.accessToken, 2);
    expect(res.status).toBe(409);
    expect(res.body['code']).toBe('SEAT_FLOOR_BREACH');
    const seats = await getSeats(h, org.orgId, org.owner.accessToken);
    expect(seats.body['baseSeats']).toBe(8); // unchanged
  });

  it('seats < 1 → 400', async () => {
    const res = await putSeats(h, org.orgId, org.owner.accessToken, 0);
    expect(res.status).toBe(400);
  });

  it('POST a temporary grant (201, audits seat.grant_placed); past expiresAt → 400', async () => {
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const ok = await postSeatGrant(h, org.orgId, org.owner.accessToken, {
      seats: 2,
      expiresAt: future,
      reason: 'Intern cohort',
    });
    expect(ok.status).toBe(201);
    expect(ok.body['seats']).toBe(2);
    const placed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'seat.grant_placed',
    });
    expect(placed.length).toBeGreaterThanOrEqual(1);

    const past = new Date(Date.now() - 86_400_000).toISOString();
    const bad = await postSeatGrant(h, org.orgId, org.owner.accessToken, {
      seats: 2,
      expiresAt: past,
    });
    expect(bad.status).toBe(400);
  });

  it('DELETE revokes an ACTIVE grant; revoking again → 409 SEAT_GRANT_STATE_CONFLICT', async () => {
    const future = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const created = await postSeatGrant(h, org.orgId, org.owner.accessToken, {
      seats: 1,
      expiresAt: future,
    });
    const grantId = created.body['id'] as string;
    const revoked = await deleteSeatGrant(h, org.orgId, org.owner.accessToken, grantId);
    expect(revoked.status).toBe(200);
    expect(revoked.body['status']).toBe('REVOKED');
    const expired = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'seat.grant_expired',
    });
    expect(expired.length).toBeGreaterThanOrEqual(1);

    const again = await deleteSeatGrant(h, org.orgId, org.owner.accessToken, grantId);
    expect(again.status).toBe(409);
    expect(again.body['code']).toBe('SEAT_GRANT_STATE_CONFLICT');
  });
});
