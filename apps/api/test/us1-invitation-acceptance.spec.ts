/**
 * T033 — US1-AS3 (accept → exact granted role), US1-AS6 (single-active-org
 * refusal, no partial membership), email mismatch, unverified email,
 * use-time expiry, refusal auditing (FR-019, FR-022, FR-023, C2).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  uniqueEmail,
  type Harness,
  type TestOrg,
} from './helpers.js';

async function invite(
  h: Harness,
  org: TestOrg,
  email: string,
  role = 'HOST',
): Promise<{ invitationId: string; rawToken: string }> {
  const response = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
    token: org.owner.accessToken,
    body: { email, role },
  });
  if (response.status !== 201) {
    throw new Error(`invite failed ${response.status}`);
  }
  return {
    invitationId: (response.body['invitation'] as { id: string }).id,
    rawToken: h.mailbox.lastTo(email, 'invitation')?.data['token'] as string,
  };
}

describe('US1 — invitation acceptance (T033)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the invitee lands in the org with exactly the granted role + audit (US1-AS3)', async () => {
    const email = uniqueEmail('accept');
    const { invitationId, rawToken } = await invite(h, org, email, 'HOST');

    const invitee = await createAccount(h, { email });
    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: invitee.accessToken,
      body: {},
    });
    expect(accept.status).toBe(200);

    const membership = accept.body['membership'] as Record<string, unknown>;
    expect(membership['role']).toBe('HOST'); // exactly the granted role
    expect(membership['status']).toBe('ACTIVE');
    expect(membership['accountId']).toBe(invitee.accountId);
    expect(
      (accept.body['organization'] as Record<string, unknown>)['id'],
    ).toBe(org.orgId);

    // Provenance: the membership records which invite created it.
    const row = await h.prisma.membership.findUniqueOrThrow({
      where: { id: membership['id'] as string },
    });
    expect(row.invitationId).toBe(invitationId);

    // Acceptance recorded: who, when, role (FR-023).
    const events = await findAuditEvents(h, {
      action: 'invitation.accepted',
      targetId: invitationId,
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.actorAccountId).toBe(invitee.accountId);
    expect((events[0]?.newValue as Record<string, unknown>)['role']).toBe(
      'HOST',
    );
  });

  it('an account in another org is refused — 409 ALREADY_IN_ORGANIZATION, NO partial membership (US1-AS6/C2)', async () => {
    const otherOrg = await createOrgWithOwner(h);
    const email = otherOrg.owner.email; // already the owner of another org

    const { invitationId, rawToken } = await invite(h, org, email);
    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: otherOrg.owner.accessToken,
      body: {},
    });
    expect(accept.status).toBe(409);
    expect(accept.body['code']).toBe('ALREADY_IN_ORGANIZATION');

    // No partial membership row was created.
    const memberships = await h.prisma.membership.count({
      where: { organizationId: org.orgId, accountId: otherOrg.owner.accountId },
    });
    expect(memberships).toBe(0);

    // The invitation stays PENDING (nothing consumed).
    const invitation = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(invitation.status).toBe('PENDING');

    const refusals = await findAuditEvents(h, {
      action: 'invitation.acceptance_refused',
      targetId: invitationId,
    });
    expect(refusals.length).toBeGreaterThan(0);
    expect(
      (refusals[0]?.newValue as Record<string, unknown>)['reason'],
    ).toBe('ALREADY_IN_ORGANIZATION');
  });

  it('a different account gets 403 INVITATION_EMAIL_MISMATCH (invites bind to the address)', async () => {
    const email = uniqueEmail('intended');
    const { invitationId, rawToken } = await invite(h, org, email);

    const interloper = await createAccount(h);
    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: interloper.accessToken,
      body: {},
    });
    expect(accept.status).toBe(403);
    expect(accept.body['code']).toBe('INVITATION_EMAIL_MISMATCH');

    const refusals = await findAuditEvents(h, {
      action: 'invitation.acceptance_refused',
      targetId: invitationId,
    });
    expect(
      refusals.map((e) => (e.newValue as Record<string, unknown>)['reason']),
    ).toContain('INVITATION_EMAIL_MISMATCH');
  });

  it('an unverified invitee gets 403 EMAIL_NOT_VERIFIED (FR-001)', async () => {
    const email = uniqueEmail('unverified-invitee');
    const { invitationId, rawToken } = await invite(h, org, email);

    // Sign up with the invited address but skip verification.
    await api(h, 'POST', '/auth/signup', {
      body: {
        email,
        displayName: 'Unverified Invitee',
        password: 'correct horse battery staple 1',
        termsVersion: '2026-06-01',
      },
    });
    const signin = await api(h, 'POST', '/auth/signin', {
      body: { email, password: 'correct horse battery staple 1' },
    });

    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: signin.body['accessToken'] as string,
      body: {},
    });
    expect(accept.status).toBe(403);
    expect(accept.body['code']).toBe('EMAIL_NOT_VERIFIED');

    const refusals = await findAuditEvents(h, {
      action: 'invitation.acceptance_refused',
      targetId: invitationId,
    });
    expect(
      refusals.map((e) => (e.newValue as Record<string, unknown>)['reason']),
    ).toContain('EMAIL_NOT_VERIFIED');
  });

  it('expiry is re-checked at the acceptance instant — use-time authoritative (US1-AS5, research R12)', async () => {
    const email = uniqueEmail('lastsecond');
    const { invitationId, rawToken } = await invite(h, org, email);
    const invitee = await createAccount(h, { email });

    // Sweeper has NOT run; the row is still PENDING but past its expiry.
    await h.prisma.invitation.update({
      where: { id: invitationId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: invitee.accessToken,
      body: {},
    });
    expect(accept.status).toBe(409);
    expect(accept.body['code']).toBe('INVITATION_EXPIRED');

    // The expiry is reflected in status (US1-AS5) and the attempt recorded.
    const row = await h.prisma.invitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(row.status).toBe('EXPIRED');

    const refused = await findAuditEvents(h, {
      action: 'invitation.acceptance_refused',
      targetId: invitationId,
    });
    expect(refused.length).toBeGreaterThan(0);

    // No membership was created.
    const memberships = await h.prisma.membership.count({
      where: { organizationId: org.orgId, accountId: invitee.accountId },
    });
    expect(memberships).toBe(0);
  });
});
