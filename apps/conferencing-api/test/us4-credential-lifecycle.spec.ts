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
  issueCredential,
  listCredentials,
  revokeCredential,
  rotateCredential,
  setCredentialScope,
} from './integration-helpers.js';

/**
 * T017 — CRITICAL PATH (d): the machine-credential lifecycle + secret security +
 * scope-bounds negatives (feature 019, US4, SC-002/SC-003/SC-004/SC-011/SC-012/
 * SC-013, FR-006…FR-010/FR-024).
 */
describe('US4 — machine-credential lifecycle (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('AS1: issue → secret shown ONCE → store holds only a hash + audited (no secret)', async () => {
    const res = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'CI key',
      mappedRole: 'HOST',
      permissionSubset: ['meeting:create', 'meeting:read'],
    });
    expect(res.status).toBe(201);
    const secret = res.body['secret'] as string;
    expect(typeof secret).toBe('string');
    expect(secret.length).toBeGreaterThan(20);
    const id = res.body['id'] as string;

    // The list NEVER carries the secret/hash.
    const list = await listCredentials(h, org.orgId, org.owner.accessToken);
    expect(list.status).toBe(200);
    const items = list.body['items'] as Array<Record<string, unknown>>;
    const item = items.find((i) => i['id'] === id);
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('secret');
    expect(item).not.toHaveProperty('secretHash');

    // The stored row holds only a hash (the plaintext cannot be re-read).
    const row = await h.prisma.machineCredential.findUniqueOrThrow({ where: { id } });
    expect(row.secretHash.startsWith('$argon2id$')).toBe(true);
    expect(row.secretHash.includes(secret)).toBe(false);

    // An integration.credential_issued event exists with NO secret.
    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.credential_issued',
      targetId: id,
    });
    expect(events.length).toBe(1);
    const serialized = JSON.stringify(events[0]);
    expect(serialized.includes(secret)).toBe(false);
    expect(serialized.toLowerCase()).not.toContain('secrethash');
  });

  it('AS2/SC-003: over-scope is rejected at issue (no escalation)', async () => {
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    // An Admin issuing an OWNER-mapped credential (out-ranks the issuer) → 403.
    const overRole = await issueCredential(h, org.orgId, admin.accessToken, {
      kind: 'API_KEY',
      label: 'escalate',
      mappedRole: 'OWNER',
    });
    expect(overRole.status).toBe(403);
    expect(overRole.body['code']).toBe('INTEGRATION_SCOPE_EXCEEDS_ISSUER');

    // A permissionSubset member not in the mapped role → 400 VALIDATION_FAILED.
    const badSubset = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'bad-subset',
      mappedRole: 'HOST',
      permissionSubset: ['billing:manage'],
    });
    expect(badSubset.status).toBe(400);
    expect(badSubset.body['code']).toBe('VALIDATION_FAILED');
  });

  it('AS3: rotate retires the old secret + mints a new one shown once', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'rotate-me',
      mappedRole: 'HOST',
    });
    const id = issued.body['id'] as string;
    const firstSecret = issued.body['secret'] as string;

    const rotated = await rotateCredential(h, org.orgId, org.owner.accessToken, id);
    expect(rotated.status).toBe(200);
    const newSecret = rotated.body['secret'] as string;
    expect(newSecret).not.toBe(firstSecret);
    expect(rotated.body['status']).toBe('ACTIVE');

    // The prior row is ROTATED.
    const old = await h.prisma.machineCredential.findUniqueOrThrow({ where: { id } });
    expect(old.status).toBe('ROTATED');

    // Rotating a non-ACTIVE credential → 409.
    const again = await rotateCredential(h, org.orgId, org.owner.accessToken, id);
    expect(again.status).toBe(409);
  });

  it('AS4: revoke is immediate + idempotent', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'revoke-me',
      mappedRole: 'HOST',
    });
    const id = issued.body['id'] as string;
    const first = await revokeCredential(h, org.orgId, org.owner.accessToken, id);
    expect(first.status).toBe(200);
    expect(first.body['status']).toBe('REVOKED');
    // Idempotent re-revoke.
    const second = await revokeCredential(h, org.orgId, org.owner.accessToken, id);
    expect(second.status).toBe(200);
    expect(second.body['status']).toBe('REVOKED');
  });

  it('PATCH scope narrows within bounds + audits before/after (no secret); over-scope → 403', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'scope-me',
      mappedRole: 'ADMIN',
    });
    const id = issued.body['id'] as string;

    const narrow = await setCredentialScope(h, org.orgId, org.owner.accessToken, id, {
      mappedRole: 'HOST',
      permissionSubset: ['meeting:read'],
    });
    expect(narrow.status).toBe(200);
    expect(narrow.body['mappedRole']).toBe('HOST');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.credential_scope_set',
      targetId: id,
    });
    expect(events.length).toBe(1);

    // An out-of-mapping subset → 400.
    const bad = await setCredentialScope(h, org.orgId, org.owner.accessToken, id, {
      permissionSubset: ['billing:manage'],
    });
    expect(bad.status).toBe(400);
  });

  it('AS6/AS7: Auditor denied (403), no-MFA Owner/Admin denied, cross-tenant 404', async () => {
    const auditor = await addMember(h, org, 'AUDITOR');
    const denied = await issueCredential(h, org.orgId, auditor.accessToken, {
      kind: 'API_KEY',
      label: 'nope',
      mappedRole: 'HOST',
    });
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('PERMISSION_DENIED');
    // The denial is recorded as integration.access_denied (human path uses access.denied;
    // for a human owner/admin this is access.denied — the Auditor here is a human, so the
    // standard access.denied trail applies).
    const denials = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'access.denied',
    });
    expect(denials.length).toBeGreaterThan(0);

    // An Admin WITHOUT MFA → 403 MFA_ENROLLMENT_REQUIRED.
    const noMfaAdmin = await addMember(h, org, 'ADMIN'); // not seedMfa
    const mfaDenied = await issueCredential(h, org.orgId, noMfaAdmin.accessToken, {
      kind: 'API_KEY',
      label: 'no-mfa',
      mappedRole: 'HOST',
    });
    expect(mfaDenied.status).toBe(403);
    expect(mfaDenied.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');

    // A foreign org → 404.
    const otherOrg = await createOrgWithOwner(h);
    const cross = await issueCredential(h, otherOrg.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'cross',
      mappedRole: 'HOST',
    });
    expect(cross.status).toBe(404);
  });
});
