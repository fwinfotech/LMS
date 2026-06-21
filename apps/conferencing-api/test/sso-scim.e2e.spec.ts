import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { signAssertion } from '../src/sso/mock-saml-oidc.adapter.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

/**
 * T021 (feature 032) — the enterprise SSO + SCIM invariant suite. Proves the security
 * invariants LOUDLY (the spec US1..US5 + SC-001..SC-004):
 *   - JIT maps to EXACTLY the mapped role (HOST group → HOST membership);
 *   - no-broadening (unmapped group → defaultRole floor; OWNER via JIT REFUSED);
 *   - SCIM deprovision is IMMEDIATE (active=false → membership REVOKED + ALL sessions revoked);
 *   - tenant isolation (a SCIM bearer for org A cannot touch org B);
 *   - domain binding (an assertion whose email domain != boundDomain is refused);
 *   - idempotency (re-POST same externalId → existing user, no dup membership; re-login refreshes);
 *   - audit completeness + PII-free (no assertion body / email-as-key / bearer in any payload);
 *   - default-deny config (a non-admin → 403).
 */

const KEY_REF = 'mock-cert-fingerprint-abc123';
const ISSUER = 'https://idp.acme.example/saml';

interface ConnSetup {
  orgId: string;
  ownerToken: string;
  connectionId: string;
  boundDomain: string;
  scimToken: string;
}

async function buildAssertion(opts: {
  email: string;
  groups: string[];
  externalId: string;
  issuedAt?: number;
  keyRef?: string;
}): Promise<Record<string, unknown>> {
  const claims = {
    issuer: ISSUER,
    email: opts.email,
    groups: opts.groups,
    externalId: opts.externalId,
    issuedAt: opts.issuedAt ?? Math.floor(Date.now() / 1000),
  };
  return { ...claims, signature: signAssertion(claims, opts.keyRef ?? KEY_REF) };
}

/** Create an org with a bound domain + an ENABLED SSO connection + a SCIM bearer. */
async function setupConnection(
  h: Harness,
  org: TestOrg,
  boundDomain: string,
  mappings: Array<{ idpGroup: string; mappedRole: string }> = [],
  defaultRole = 'PARTICIPANT',
): Promise<ConnSetup> {
  // Add the org domain so DomainRestrictionService.isEmailAllowed passes.
  const addDomain = await api(h, 'POST', `/orgs/${org.orgId}/domains`, {
    token: org.owner.accessToken,
    body: { domain: boundDomain },
  });
  expect(addDomain.status).toBe(201);

  const create = await api(h, 'POST', `/orgs/${org.orgId}/sso/connections`, {
    token: org.owner.accessToken,
    body: {
      protocol: 'SAML',
      boundDomain,
      defaultRole,
      idpConfig: { issuer: ISSUER, verificationKeyRef: KEY_REF },
    },
  });
  expect(create.status).toBe(201);
  const connectionId = create.body['id'] as string;

  for (const m of mappings) {
    const set = await api(h, 'PUT', `/orgs/${org.orgId}/sso/connections/${connectionId}/mappings`, {
      token: org.owner.accessToken,
      body: m,
    });
    expect(set.status).toBe(200);
  }

  const tokenRes = await api(
    h,
    'POST',
    `/orgs/${org.orgId}/sso/connections/${connectionId}/scim-token`,
    { token: org.owner.accessToken },
  );
  expect(tokenRes.status).toBe(200);
  const scimToken = tokenRes.body['token'] as string;

  return {
    orgId: org.orgId,
    ownerToken: org.owner.accessToken,
    connectionId,
    boundDomain,
    scimToken,
  };
}

describe('Feature 032 — enterprise SSO + SCIM invariants', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await h.close();
  });

  it('INVARIANT US1: JIT maps to EXACTLY the mapped role (HOST group → HOST membership)', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `clinic-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, [
      { idpGroup: 'clinicians', mappedRole: 'HOST' },
    ]);

    const email = `dr.who@${domain}`;
    const assertion = await buildAssertion({
      email,
      groups: ['clinicians'],
      externalId: 'ext-host-1',
    });
    const res = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });

    expect(res.status).toBe(200);
    expect(res.body['status']).toBe('ok');
    expect(typeof res.body['accessToken']).toBe('string');
    expect(typeof res.body['refreshToken']).toBe('string');
    const membership = res.body['membership'] as { organizationId: string; role: string };
    expect(membership.role).toBe('HOST'); // EXACTLY the mapped role
    expect(membership.organizationId).toBe(conn.orgId);

    // The DB membership is HOST + ACTIVE; the account is emailVerified (IdP-vouched).
    const dbMembership = await h.prisma.membership.findFirstOrThrow({
      where: { organizationId: conn.orgId, account: { email } },
    });
    expect(dbMembership.role).toBe('HOST');
    expect(dbMembership.status).toBe('ACTIVE');
    const account = await h.prisma.vmAccount.findUniqueOrThrow({ where: { email } });
    expect(account.emailVerifiedAt).not.toBeNull();
  });

  it('INVARIANT AS1: an UNMAPPED group provisions at defaultRole FLOOR — never higher', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `floor-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(
      h,
      org,
      domain,
      [{ idpGroup: 'clinicians', mappedRole: 'HOST' }],
      'PARTICIPANT',
    );

    const email = `intern@${domain}`;
    const assertion = await buildAssertion({
      email,
      groups: ['unmapped-group'],
      externalId: 'ext-floor-1',
    });
    const res = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });

    expect(res.status).toBe(200);
    expect((res.body['membership'] as { role: string }).role).toBe('PARTICIPANT');
    void conn;
  });

  it('INVARIANT AS2: OWNER via JIT is REFUSED — a group mapped to OWNER is rejected at creation', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `noowner-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, []);

    // A mapping to OWNER is rejected at mapping-creation (DTO + service belt-and-suspenders).
    const set = await api(
      h,
      'PUT',
      `/orgs/${org.orgId}/sso/connections/${conn.connectionId}/mappings`,
      {
        token: org.owner.accessToken,
        body: { idpGroup: 'executives', mappedRole: 'OWNER' },
      },
    );
    expect(set.status).toBe(400); // class-validator rejects OWNER (not in JIT_MAPPABLE_ROLES)

    // Even if a group claims to be owner-y, the login can NEVER yield OWNER (clamp to floor).
    const email = `ceo@${domain}`;
    const assertion = await buildAssertion({
      email,
      groups: ['executives'],
      externalId: 'ext-owner-1',
    });
    const res = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });
    expect(res.status).toBe(200);
    expect((res.body['membership'] as { role: string }).role).not.toBe('OWNER');
    expect((res.body['membership'] as { role: string }).role).toBe('PARTICIPANT');
  });

  it('INVARIANT US3: an assertion whose email domain != boundDomain is REFUSED (domain binding)', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `bound-${randomUUID().slice(0, 8)}.example`;
    await setupConnection(h, org, domain, [{ idpGroup: 'clinicians', mappedRole: 'HOST' }]);

    // The email domain does NOT match boundDomain → no ENABLED connection resolves → denied.
    const email = `attacker@evil-${randomUUID().slice(0, 6)}.example`;
    const assertion = await buildAssertion({
      email,
      groups: ['clinicians'],
      externalId: 'ext-evil-1',
    });
    const res = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });

    expect(res.status).toBe(401);
    expect(res.body['code']).toBe('SSO_LOGIN_DENIED');
    // No account was created for the rejected email.
    const account = await h.prisma.vmAccount.findUnique({ where: { email } });
    expect(account).toBeNull();
  });

  it('INVARIANT: a forged assertion (bad HMAC) is REFUSED with no account side-effect', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `forge-${randomUUID().slice(0, 8)}.example`;
    await setupConnection(h, org, domain, [{ idpGroup: 'clinicians', mappedRole: 'HOST' }]);

    const email = `forged@${domain}`;
    const assertion = await buildAssertion({
      email,
      groups: ['clinicians'],
      externalId: 'ext-forge-1',
      keyRef: 'wrong-key-ref', // signs with the WRONG key → HMAC mismatch
    });
    const res = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });
    expect(res.status).toBe(401);
    expect(res.body['code']).toBe('SSO_LOGIN_DENIED');
    expect(await h.prisma.vmAccount.findUnique({ where: { email } })).toBeNull();
  });

  it('INVARIANT US5: re-login + re-POST same externalId is idempotent (no dup membership)', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `idem-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, [
      { idpGroup: 'clinicians', mappedRole: 'HOST' },
    ]);
    const email = `repeat@${domain}`;

    const a1 = await buildAssertion({ email, groups: ['clinicians'], externalId: 'ext-idem-1' });
    const r1 = await api(h, 'POST', '/auth/sso/callback', { body: { assertion: a1 } });
    expect(r1.status).toBe(200);
    const a2 = await buildAssertion({ email, groups: ['clinicians'], externalId: 'ext-idem-1' });
    const r2 = await api(h, 'POST', '/auth/sso/callback', { body: { assertion: a2 } });
    expect(r2.status).toBe(200);

    // Exactly ONE membership for this account in this org (the re-login refreshed, not duplicated).
    const memberships = await h.prisma.membership.findMany({
      where: { organizationId: conn.orgId, account: { email } },
    });
    expect(memberships.length).toBe(1);
    const scimUsers = await h.prisma.scimUser.findMany({
      where: { ssoConnectionId: conn.connectionId, externalId: 'ext-idem-1' },
    });
    expect(scimUsers.length).toBe(1);
  });

  it('INVARIANT US2/SC-002: SCIM deprovision kills the membership AND all sessions IMMEDIATELY', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `offboard-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, [
      { idpGroup: 'clinicians', mappedRole: 'HOST' },
    ]);
    const email = `leaver@${domain}`;

    // The employee logs in via SSO and gets a live access token.
    const assertion = await buildAssertion({
      email,
      groups: ['clinicians'],
      externalId: 'ext-leave-1',
    });
    const login = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });
    expect(login.status).toBe(200);
    const userToken = login.body['accessToken'] as string;

    // The token authorizes (sanity): the user can read their own org membership view.
    const meBefore = await api(h, 'GET', `/orgs/${conn.orgId}`, { token: userToken });
    expect([200, 403]).toContain(meBefore.status); // 200 if HOST can read org; just prove not 401
    expect(meBefore.status).not.toBe(401);

    // Find the SCIM user to PATCH.
    const scimUser = await h.prisma.scimUser.findFirstOrThrow({
      where: { ssoConnectionId: conn.connectionId, externalId: 'ext-leave-1' },
    });

    // HR offboarding: SCIM PATCH active=false.
    const patch = await api(h, 'PATCH', `/scim/v2/Users/${scimUser.id}`, {
      headers: { authorization: `Bearer ${conn.scimToken}` },
      body: {
        schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
        Operations: [{ op: 'replace', path: 'active', value: false }],
      },
    });
    expect(patch.status).toBe(200);
    expect(patch.body['active']).toBe(false);

    // The membership is REVOKED.
    const membership = await h.prisma.membership.findFirstOrThrow({
      where: { organizationId: conn.orgId, account: { email } },
    });
    expect(membership.status).toBe('REVOKED');

    // ALL of the user's sessions are revoked → the live access token is rejected next request.
    const sessions = await h.prisma.vmSession.findMany({ where: { account: { email } } });
    expect(sessions.length).toBeGreaterThan(0);
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);

    const meAfter = await api(h, 'GET', `/orgs/${conn.orgId}`, { token: userToken });
    expect(meAfter.status).toBe(401); // the live token is now rejected (DB-authoritative)
  });

  it('INVARIANT US3/SC-003: a SCIM bearer for org A cannot touch org B (tenant isolation)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    const domainA = `a-${randomUUID().slice(0, 8)}.example`;
    const domainB = `b-${randomUUID().slice(0, 8)}.example`;
    const connA = await setupConnection(h, orgA, domainA, [{ idpGroup: 'g', mappedRole: 'HOST' }]);
    const connB = await setupConnection(h, orgB, domainB, [{ idpGroup: 'g', mappedRole: 'HOST' }]);

    // Provision a user in org B via B's bearer.
    const provB = await api(h, 'POST', '/scim/v2/Users', {
      headers: { authorization: `Bearer ${connB.scimToken}` },
      body: { userName: `bob@${domainB}`, externalId: 'ext-b-1', active: true },
    });
    expect(provB.status).toBe(201);
    const bScimUserId = provB.body['id'] as string;

    // Org A's bearer tries to PATCH org B's user → 404 (not found in A's connection scope).
    const cross = await api(h, 'PATCH', `/scim/v2/Users/${bScimUserId}`, {
      headers: { authorization: `Bearer ${connA.scimToken}` },
      body: { Operations: [{ op: 'replace', path: 'active', value: false }] },
    });
    expect(cross.status).toBe(404);

    // B's user remains active (untouched by A).
    const bUser = await h.prisma.scimUser.findUniqueOrThrow({ where: { id: bScimUserId } });
    expect(bUser.active).toBe(true);

    // A garbage bearer → 401.
    const bad = await api(h, 'POST', '/scim/v2/Users', {
      headers: { authorization: 'Bearer vmk_deadbeef.notarealsecret' },
      body: { userName: `x@${domainA}`, externalId: 'ext-x', active: true },
    });
    expect(bad.status).toBe(401);
    void connA;
  });

  it('INVARIANT US5: SCIM provisioning is idempotent on (connection, externalId)', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `scimidem-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, []);
    const body = { userName: `carol@${domain}`, externalId: 'ext-scim-idem', active: true };

    const p1 = await api(h, 'POST', '/scim/v2/Users', {
      headers: { authorization: `Bearer ${conn.scimToken}` },
      body,
    });
    expect(p1.status).toBe(201);
    const p2 = await api(h, 'POST', '/scim/v2/Users', {
      headers: { authorization: `Bearer ${conn.scimToken}` },
      body,
    });
    expect(p2.status).toBe(200); // existing returned, not a second create
    expect(p2.body['id']).toBe(p1.body['id']);

    const scimUsers = await h.prisma.scimUser.findMany({
      where: { ssoConnectionId: conn.connectionId, externalId: 'ext-scim-idem' },
    });
    expect(scimUsers.length).toBe(1);
    const memberships = await h.prisma.membership.findMany({
      where: { organizationId: conn.orgId, account: { email: `carol@${domain}` } },
    });
    expect(memberships.length).toBe(1);
  });

  it('INVARIANT US4: default-deny config — a non-admin member gets 403', async () => {
    const org = await createOrgWithOwner(h);
    const participant = await addMember(h, org, 'PARTICIPANT');
    const domain = `deny-${randomUUID().slice(0, 8)}.example`;

    const create = await api(h, 'POST', `/orgs/${org.orgId}/sso/connections`, {
      token: participant.accessToken,
      body: {
        protocol: 'SAML',
        boundDomain: domain,
        defaultRole: 'PARTICIPANT',
        idpConfig: { issuer: ISSUER, verificationKeyRef: KEY_REF },
      },
    });
    expect(create.status).toBe(403);
  });

  it('INVARIANT US3: a second ENABLED connection on the same domain is REFUSED (409)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    const domain = `shared-${randomUUID().slice(0, 8)}.example`;
    await setupConnection(h, orgA, domain, []);

    // Org B adds the same domain + tries to create an ENABLED connection on it → 409.
    await api(h, 'POST', `/orgs/${orgB.orgId}/domains`, {
      token: orgB.owner.accessToken,
      body: { domain },
    });
    const dup = await api(h, 'POST', `/orgs/${orgB.orgId}/sso/connections`, {
      token: orgB.owner.accessToken,
      body: {
        protocol: 'OIDC',
        boundDomain: domain,
        defaultRole: 'PARTICIPANT',
        idpConfig: { issuer: ISSUER, verificationKeyRef: KEY_REF },
      },
    });
    expect(dup.status).toBe(409);
    expect(dup.body['code']).toBe('SSO_DOMAIN_ALREADY_BOUND');
  });

  it('INVARIANT SC-004: audit is complete + PII-FREE (no assertion body / email-as-key / bearer)', async () => {
    const org = await createOrgWithOwner(h);
    const domain = `audit-${randomUUID().slice(0, 8)}.example`;
    const conn = await setupConnection(h, org, domain, [
      { idpGroup: 'clinicians', mappedRole: 'HOST' },
    ]);
    const email = `audited@${domain}`;
    const assertion = await buildAssertion({
      email,
      groups: ['clinicians'],
      externalId: 'ext-audit-1',
    });
    const login = await api(h, 'POST', '/auth/sso/callback', { body: { assertion } });
    expect(login.status).toBe(200);

    const succeeded = await findAuditEvents(h, {
      organizationId: conn.orgId,
      action: 'sso.login_succeeded',
    });
    expect(succeeded.length).toBeGreaterThanOrEqual(1);
    const provisioned = await findAuditEvents(h, {
      organizationId: conn.orgId,
      action: 'sso.user_provisioned',
    });
    expect(provisioned.length).toBeGreaterThanOrEqual(1);
    const roleMapped = await findAuditEvents(h, {
      organizationId: conn.orgId,
      action: 'sso.user_role_mapped',
    });
    expect(roleMapped.length).toBeGreaterThanOrEqual(1);

    // No audit payload anywhere for this org contains the asserted email or the signature.
    const allEvents = await findAuditEvents(h, { organizationId: conn.orgId });
    const serialized = JSON.stringify(allEvents);
    expect(serialized.includes(email)).toBe(false); // the asserted email is NEVER a payload value
    expect(serialized.includes(assertion['signature'] as string)).toBe(false);
    // The succeeded event carries the sha256 assertionDigest (evidence) — not the body.
    const succeededPayload = JSON.stringify(succeeded[0]);
    expect(succeededPayload.includes('assertionDigest')).toBe(true);

    // The append-only SsoLoginEvent ledger recorded the login with a digest, not the body.
    const ledger = await h.prisma.ssoLoginEvent.findMany({
      where: { ssoConnectionId: conn.connectionId },
    });
    expect(ledger.length).toBeGreaterThanOrEqual(1);
    expect(ledger[0]?.assertionDigest.length).toBe(64); // sha256 hex
    expect(JSON.stringify(ledger).includes(email)).toBe(false);
  });
});
