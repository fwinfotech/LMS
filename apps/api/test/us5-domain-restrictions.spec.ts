/**
 * T081 — US5 (CRITICAL PATH, SC-009): out-of-domain invitations rejected at
 * creation (nothing sent, audited) AND re-validated at acceptance;
 * case-insensitive exact-label matching (subdomains separate); changes
 * audited with old/new lists; guests unaffected (C5); duplicate add → 409;
 * zero domains = unrestricted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('US5 — domain-restricted invites (T081)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('zero configured domains = unrestricted (baseline)', async () => {
    const response = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'anyone@anywhere.test', role: 'HOST' },
    });
    expect(response.status).toBe(201);
  });

  it('out-of-domain invitation → 409 ORG_DOMAIN_RESTRICTED; NOTHING sent; rejected attempt audited (US5-AS1, SC-009)', async () => {
    const add = await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
      token: org.owner.accessToken,
      body: { domain: 'firm.test' },
    });
    expect(add.status).toBe(201);

    h.mailbox.clear();
    const rejected = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'someone@gmail.test', role: 'HOST' },
    });
    expect(rejected.status).toBe(409);
    expect(rejected.body['code']).toBe('ORG_DOMAIN_RESTRICTED');

    // DevMailbox is EMPTY — nothing was dispatched.
    expect(h.mailbox.messagesTo('someone@gmail.test')).toHaveLength(0);

    // No invitation row exists.
    const rows = await h.prisma.invitation.count({
      where: { organizationId: org.orgId, email: 'someone@gmail.test' },
    });
    expect(rows).toBe(0);

    // invitation.rejected_domain audited (FR-026).
    const events = await findAuditEvents(h, {
      action: 'invitation.rejected_domain',
      organizationId: org.orgId,
    });
    expect(events.length).toBeGreaterThan(0);
    expect(
      (events[0]?.newValue as Record<string, unknown>)['email'],
    ).toBe('someone@gmail.test');
  });

  it('in-domain invitation proceeds normally (US5-AS2)', async () => {
    const response = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'partner@firm.test', role: 'HOST' },
    });
    expect(response.status).toBe(201);
    expect(h.mailbox.lastTo('partner@firm.test', 'invitation')).toBeDefined();
  });

  it('pre-restriction pending invites to now-out-of-domain addresses are refused at acceptance (US5-AS3, FR-022)', async () => {
    // Remove the restriction, invite an outside address, re-add restriction.
    await api(h, 'DELETE', `/orgs/${org.orgId}/domains/firm.test`, {
      token: org.owner.accessToken,
    });
    // Unique local part — this address creates a real account below.
    const email = `preexisting-${Date.now()}@outside.test`;
    const invite = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email, role: 'PARTICIPANT' },
    });
    expect(invite.status).toBe(201);
    const invitationId = (invite.body['invitation'] as { id: string }).id;
    const rawToken = h.mailbox.lastTo(email, 'invitation')?.data['token'] as string;

    await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
      token: org.owner.accessToken,
      body: { domain: 'firm.test' },
    });

    const invitee = await createAccount(h, { email });
    const accept = await api(h, 'POST', `/invitations/${rawToken}/accept`, {
      token: invitee.accessToken,
      body: {},
    });
    expect(accept.status).toBe(409);
    expect(accept.body['code']).toBe('ORG_DOMAIN_RESTRICTED');

    // Refusal recorded; no membership created.
    const refusals = await findAuditEvents(h, {
      action: 'invitation.acceptance_refused',
      targetId: invitationId,
    });
    expect(
      refusals.map((e) => (e.newValue as Record<string, unknown>)['reason']),
    ).toContain('ORG_DOMAIN_RESTRICTED');
    expect(
      await h.prisma.membership.count({
        where: { organizationId: org.orgId, accountId: invitee.accountId },
      }),
    ).toBe(0);
  });

  it('matching is case-insensitive and exact-label — subdomains are separate (US5-AS4, FR-025)', async () => {
    // Jane@Firm.TEST matches firm.test case-insensitively.
    const mixedCase = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'Jane@Firm.TEST', role: 'HOST' },
    });
    expect(mixedCase.status).toBe(201);

    // mail.firm.test does NOT match unless explicitly listed.
    const subdomain = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'jane@mail.firm.test', role: 'HOST' },
    });
    expect(subdomain.status).toBe(409);
    expect(subdomain.body['code']).toBe('ORG_DOMAIN_RESTRICTED');

    // Listing the subdomain explicitly allows it.
    await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
      token: org.owner.accessToken,
      body: { domain: 'mail.firm.test' },
    });
    const afterListing = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'jane@mail.firm.test', role: 'HOST' },
    });
    expect(afterListing.status).toBe(201);
  });

  it('add/remove are audited with actor and old/new value lists (US5-AS5, FR-026)', async () => {
    const added = await findAuditEvents(h, {
      action: 'org.domain_added',
      organizationId: org.orgId,
    });
    expect(added.length).toBeGreaterThan(0);
    const addEvent = added[0];
    expect(addEvent?.actorAccountId).toBe(org.owner.accountId);
    expect(
      Array.isArray((addEvent?.oldValue as Record<string, unknown>)['domains']),
    ).toBe(true);
    expect(
      Array.isArray((addEvent?.newValue as Record<string, unknown>)['domains']),
    ).toBe(true);

    const removed = await findAuditEvents(h, {
      action: 'org.domain_removed',
      organizationId: org.orgId,
    });
    expect(removed.length).toBeGreaterThan(0);
    expect(removed[0]?.actorAccountId).toBe(org.owner.accountId);
  });

  it('guests are unaffected by the member domain restriction (US5-AS6, C5)', async () => {
    const auth = await api(h, 'POST', `/orgs/${org.orgId}/guest-authorizations`, {
      token: org.owner.accessToken,
      body: {
        meetingRef: 'restricted-org-meeting',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    const identify = await api(h, 'POST', '/guest/identify', {
      body: { joinToken: auth.body['joinToken'], displayName: 'Outside Guest' },
    });
    expect(identify.status).toBe(201); // no domain involvement at all
  });

  it('duplicate domain add → 409 DOMAIN_ALREADY_LISTED', async () => {
    const duplicate = await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
      token: org.owner.accessToken,
      body: { domain: 'firm.test' },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body['code']).toBe('DOMAIN_ALREADY_LISTED');
  });

  it('removing every domain returns the org to unrestricted', async () => {
    const list = await api(h, 'GET', `/orgs/${org.orgId}/domains`, {
      token: org.owner.accessToken,
    });
    for (const item of list.body['items'] as { domain: string }[]) {
      const remove = await api(
        h,
        'DELETE',
        `/orgs/${org.orgId}/domains/${item.domain}`,
        { token: org.owner.accessToken },
      );
      expect(remove.status).toBe(204);
    }
    const open = await api(h, 'POST', `/orgs/${org.orgId}/invitations`, {
      token: org.owner.accessToken,
      body: { email: 'unrestricted-again@anywhere.test', role: 'HOST' },
    });
    expect(open.status).toBe(201);
  });
});
