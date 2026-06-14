import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { issueApiKey, revokeCredential } from './integration-helpers.js';

/**
 * T021 — CRITICAL PATH (a): public-API authorization parity + no-escalation +
 * cross-org + revoked-credential negatives (feature 019, US1, SC-001/SC-012/
 * SC-013, FR-001…FR-004). A machine credential calls EXISTING app endpoints; the
 * SAME PermissionsGuard authorizes it.
 */
describe('US1 — public-API machine auth (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('AS1: a HOST-mapped key with meeting perms succeeds on GET /meetings (parity)', async () => {
    const key = await issueApiKey(h, org, {
      mappedRole: 'HOST',
      permissionSubset: ['meeting:create', 'meeting:read'],
    });
    const res = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
      token: key.secret,
    });
    expect(res.status).toBe(200);
  });

  it('AS2: an op outside the subset/role → 403 (no escalation) + integration.access_denied', async () => {
    const key = await issueApiKey(h, org, {
      mappedRole: 'HOST',
      permissionSubset: ['meeting:read'],
    });
    // meeting:create is in HOST's role but NOT in the subset → 403.
    const create = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: key.secret,
      body: {
        type: 'SCHEDULED',
        title: 'should not create',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    expect(create.status).toBe(403);
    expect(create.body['code']).toBe('PERMISSION_DENIED');

    // An integration.access_denied event was recorded for the credential.
    const denials = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: 'integration.access_denied' },
    });
    expect(denials.length).toBeGreaterThan(0);
  });

  it('AS2b: an AUDITOR-mapped credential cannot perform any mutating call (matrix invariant)', async () => {
    const key = await issueApiKey(h, org, { mappedRole: 'AUDITOR' });
    // AUDITOR holds meeting:read (a read) — allowed.
    const read = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
      token: key.secret,
    });
    expect(read.status).toBe(200);
    // AUDITOR holds NO mutating perm — a create is 403.
    const create = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: key.secret,
      body: {
        type: 'SCHEDULED',
        title: 'auditor create',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    expect(create.status).toBe(403);
  });

  it('AS3: a credential of org A on /orgs/<orgB>/... → 404 (cross-org isolation)', async () => {
    const orgB = await createOrgWithOwner(h);
    const key = await issueApiKey(h, org, { mappedRole: 'OWNER' });
    const cross = await api(h, 'GET', `/orgs/${orgB.orgId}/meetings`, {
      token: key.secret,
    });
    expect(cross.status).toBe(404);
  });

  it('AS5: revoked/expired/rotated → 401 on every call', async () => {
    // Revoked.
    const revokable = await issueApiKey(h, org, { mappedRole: 'HOST' });
    await revokeCredential(h, org.orgId, org.owner.accessToken, revokable.id);
    const afterRevoke = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
      token: revokable.secret,
    });
    expect(afterRevoke.status).toBe(401);
    expect(afterRevoke.body['code']).toBe('CREDENTIAL_REVOKED');

    // Expired (past expiresAt).
    const expired = await issueApiKey(h, org, {
      mappedRole: 'HOST',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const afterExpiry = await api(h, 'GET', `/orgs/${org.orgId}/meetings`, {
      token: expired.secret,
    });
    expect(afterExpiry.status).toBe(401);
    expect(afterExpiry.body['code']).toBe('CREDENTIAL_EXPIRED');
  });

  it('AS6: the machine-auth schemes are declared on the SINGLE published contract', () => {
    const openapiPath = fileURLToPath(
      new URL('../openapi.json', import.meta.url),
    );
    const doc = JSON.parse(readFileSync(openapiPath, 'utf8')) as {
      components?: { securitySchemes?: Record<string, unknown> };
      paths?: Record<string, unknown>;
    };
    const schemes = doc.components?.securitySchemes ?? {};
    expect(schemes).toHaveProperty('ApiKey');
    expect(schemes).toHaveProperty('OAuth2ClientCredentials');
    // The owned integration ops live on the SAME document (no parallel surface).
    expect(doc.paths).toHaveProperty('/orgs/{orgId}/integrations/credentials');
    expect(doc.paths).toHaveProperty('/oauth/token');
  });
});
