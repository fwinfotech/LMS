/**
 * T031 — US1-AS1: signup + verify + POST /orgs → org exists, creator holds
 * OWNER membership, audited; unverified → 403 EMAIL_NOT_VERIFIED; second
 * org while member → 409 ALREADY_IN_ORGANIZATION (FR-007/FR-008).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createAccount,
  createHarness,
  findAuditEvents,
  type Harness,
  PASSWORD,
  uniqueEmail,
} from './helpers.js';

describe('US1 — organization creation (T031)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('a verified account creates an org and becomes its OWNER, with audit events (US1-AS1)', async () => {
    const actor = await createAccount(h, { displayName: 'Practice Owner' });
    const response = await api(h, 'POST', '/orgs', {
      token: actor.accessToken,
      body: { name: 'Serenity Therapy Practice' },
    });
    expect(response.status).toBe(201);

    const organization = response.body['organization'] as Record<string, unknown>;
    expect(organization['name']).toBe('Serenity Therapy Practice');
    expect(organization['invitationValidityDays']).toBe(7); // FR-020 default

    const membership = response.body['membership'] as Record<string, unknown>;
    expect(membership['role']).toBe('OWNER');
    expect(membership['status']).toBe('ACTIVE');
    expect(membership['accountId']).toBe(actor.accountId);

    // DB truth: organization + OWNER membership rows exist.
    const orgId = organization['id'] as string;
    const dbMembership = await h.prisma.membership.findFirst({
      where: { organizationId: orgId, accountId: actor.accountId },
    });
    expect(dbMembership?.role).toBe('OWNER');
    expect(dbMembership?.status).toBe('ACTIVE');

    // org.created + the owner-membership event are recorded (US1-AS1).
    const events = await findAuditEvents(h, { organizationId: orgId });
    const actions = events.map((e) => e.action);
    expect(actions).toContain('org.created');
    expect(actions).toContain('membership.role_changed');

    // GET /me now reflects the membership.
    const me = await api(h, 'GET', '/me', { token: actor.accessToken });
    const meMembership = me.body['membership'] as Record<string, unknown>;
    expect(meMembership['organizationId']).toBe(orgId);
    expect(meMembership['role']).toBe('OWNER');
  });

  it('an unverified account is refused — 403 EMAIL_NOT_VERIFIED (FR-001)', async () => {
    const email = uniqueEmail('unverified-org');
    await api(h, 'POST', '/auth/signup', {
      body: {
        email,
        displayName: 'No Verify',
        password: PASSWORD,
        termsVersion: '2026-06-01',
      },
    });
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: PASSWORD },
    });
    const response = await api(h, 'POST', '/orgs', {
      token: signin.body['accessToken'] as string,
      body: { name: 'Nope' },
    });
    expect(response.status).toBe(403);
    expect(response.body['code']).toBe('EMAIL_NOT_VERIFIED');
  });

  it('a member of one org cannot create a second — 409 ALREADY_IN_ORGANIZATION (FR-008)', async () => {
    const actor = await createAccount(h);
    const first = await api(h, 'POST', '/orgs', {
      token: actor.accessToken,
      body: { name: 'First Org' },
    });
    expect(first.status).toBe(201);

    const second = await api(h, 'POST', '/orgs', {
      token: actor.accessToken,
      body: { name: 'Second Org' },
    });
    expect(second.status).toBe(409);
    expect(second.body['code']).toBe('ALREADY_IN_ORGANIZATION');

    // No second org/membership was created.
    const memberships = await h.prisma.membership.count({
      where: { accountId: actor.accountId, status: 'ACTIVE' },
    });
    expect(memberships).toBe(1);
  });
});
