/**
 * T015 — US1 CRITICAL PATH (a) (SC-001/SC-002/SC-011/SC-012/SC-013, FR-001…FR-006/
 * FR-028): the HTTP org-meeting-defaults surface over the booted app. GET baseline,
 * PUT set + audit, less-safe allowed-but-audited, Auditor denied, MFA-gated, cross-tenant
 * 404, validation, idempotency.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getMeetingDefaults, putMeetingDefaults } from './admin-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

const VALID_BODY = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'SPEAKER',
  chatEnabled: true,
  screenSharePolicy: 'HOST_ONLY',
  reminderOffsetsMinutes: [1440, 10],
};

describe('US1 — org meeting defaults (T015, CRITICAL PATH a)', () => {
  let h: Harness;
  let org: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('GET baseline before any save → source DEFAULT, updatedByAccountId null', async () => {
    const res = await getMeetingDefaults(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    expect(res.body['source']).toBe('DEFAULT');
    expect(res.body['updatedByAccountId']).toBeNull();
    expect(res.body['updatedAt']).toBeNull();
    expect(res.body['admissionPolicy']).toBe('WAITING_ROOM');
    expect(res.body['recordingDefault']).toBe(false);
  });

  it('US1-AS1: PUT sets the defaults → source ORG + an admin.org_defaults.updated event', async () => {
    const res = await putMeetingDefaults(h, org.orgId, org.owner.accessToken, VALID_BODY);
    expect(res.status).toBe(200);
    expect(res.body['source']).toBe('ORG');
    expect(res.body['layoutMode']).toBe('SPEAKER');

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const event = events[0];
    expect(event?.targetType).toBe('OrgMeetingDefaults');
    expect(event?.targetId).toBe(org.orgId);
    expect(event?.actorAccountId).toBe(org.owner.accountId);
    expect(event?.newValue).not.toBeNull();

    // A follow-up GET reflects the saved ORG row.
    const after = await getMeetingDefaults(h, org.orgId, org.owner.accessToken);
    expect(after.body['source']).toBe('ORG');
    expect(after.body['updatedByAccountId']).toBe(org.owner.accountId);
  });

  it('US1-AS5: a less-safe value (OPEN + recording on) is allowed but audited', async () => {
    const before = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    const res = await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...VALID_BODY,
      admissionPolicy: 'OPEN',
      recordingDefault: true,
    });
    expect(res.status).toBe(200);
    expect(res.body['admissionPolicy']).toBe('OPEN');
    expect(res.body['recordingDefault']).toBe(true);

    const after = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    expect(after.length).toBe(before.length + 1); // never silent
  });

  it('US1-AS6: an AUDITOR PUT → 403 PERMISSION_DENIED (recorded access.denied)', async () => {
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const res = await putMeetingDefaults(h, org.orgId, auditor.accessToken, VALID_BODY);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
    const denied = await findAuditEvents(h, { organizationId: org.orgId, action: 'access.denied' });
    expect(denied.length).toBeGreaterThanOrEqual(1);
  });

  it('the AUDITOR may GET the defaults (read-only access preserved)', async () => {
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const res = await getMeetingDefaults(h, org.orgId, auditor.accessToken);
    expect(res.status).toBe(200);
  });

  it('an Admin WITHOUT MFA PUT → 403 MFA_ENROLLMENT_REQUIRED (privileged gate)', async () => {
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: false });
    const res = await putMeetingDefaults(h, org.orgId, admin.accessToken, VALID_BODY);
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('US1-AS6 cross-tenant: org A viewer on org B → 404 NOT_FOUND', async () => {
    const put = await putMeetingDefaults(h, orgB.orgId, org.owner.accessToken, VALID_BODY);
    expect(put.status).toBe(404);
    const get = await getMeetingDefaults(h, orgB.orgId, org.owner.accessToken);
    expect(get.status).toBe(404);
  });

  it('validation: a bad enum / extra field → 400 VALIDATION_FAILED (whitelist)', async () => {
    const badEnum = await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...VALID_BODY,
      admissionPolicy: 'NOPE',
    });
    expect(badEnum.status).toBe(400);
    expect(badEnum.body['code']).toBe('VALIDATION_FAILED');

    const extra = await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...VALID_BODY,
      bogus: true,
    });
    expect(extra.status).toBe(400);
    expect(extra.body['code']).toBe('VALIDATION_FAILED');
  });

  it('FR-031 idempotency: two PUTs of the same body → one stored row, each audited', async () => {
    const body = { ...VALID_BODY, layoutMode: 'GRID' };
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, body);
    const mid = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, body);
    const after = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.org_defaults.updated',
    });
    expect(after.length).toBe(mid.length + 1); // each write individually audited

    const rows = await h.prisma.orgMeetingDefaults.findMany({
      where: { organizationId: org.orgId },
    });
    expect(rows.length).toBe(1); // last validated write wins — one row
  });
});
