/**
 * T060 — cross-cutting (SC-012, FR-029): authorization is default-deny and the Auditor is
 * read-only on EVERY surface. Across every owned config-write route an AUDITOR is 403
 * PERMISSION_DENIED and an Owner/Admin without MFA is 403 MFA_ENROLLMENT_REQUIRED; every
 * read route succeeds for the Auditor and is 403 for a role lacking the read permission.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  getCompliance,
  getDashboard,
  getDiagnosticsHealth,
  getRetention,
  listLegalHolds,
  placeLegalHold,
  putMeetingDefaults,
  putRetention,
  seedEndedSession,
} from './admin-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

const DEFAULTS_BODY = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'DEFAULT',
  chatEnabled: true,
  screenSharePolicy: 'HOST_ONLY',
  reminderOffsetsMinutes: [],
};

describe('admin authorization matrix (T060, SC-012)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: SeededMember;
  let scopeId: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const scope = await seedEndedSession(h, org, new Date());
    scopeId = scope.mediaSessionId;
  });

  afterAll(async () => {
    await h.close();
  });

  it('every config-WRITE route → 403 PERMISSION_DENIED for an AUDITOR (recorded)', async () => {
    const writes = [
      () => putMeetingDefaults(h, org.orgId, auditor.accessToken, DEFAULTS_BODY),
      () =>
        putRetention(h, org.orgId, auditor.accessToken, 'RECORDING', {
          mode: 'DAYS',
          retentionDays: 30,
        }),
      () =>
        placeLegalHold(h, org.orgId, auditor.accessToken, {
          dataClass: 'RECORDING',
          scopeType: 'SESSION',
          scopeId,
        }),
    ];
    for (const write of writes) {
      const res = await write();
      expect(res.status).toBe(403);
      expect(res.body['code']).toBe('PERMISSION_DENIED');
    }
  });

  it('every config-WRITE route → 403 MFA_ENROLLMENT_REQUIRED for an Owner/Admin without MFA', async () => {
    const admin = await addMember(h, org, 'ADMIN', { seedMfa: false });
    const writes = [
      () => putMeetingDefaults(h, org.orgId, admin.accessToken, DEFAULTS_BODY),
      () =>
        putRetention(h, org.orgId, admin.accessToken, 'RECORDING', {
          mode: 'DAYS',
          retentionDays: 30,
        }),
      () =>
        placeLegalHold(h, org.orgId, admin.accessToken, {
          dataClass: 'RECORDING',
          scopeType: 'SESSION',
          scopeId,
        }),
    ];
    for (const write of writes) {
      const res = await write();
      expect(res.status).toBe(403);
      expect(res.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
    }
  });

  it('every READ route SUCCEEDS for the Auditor (read-only access preserved)', async () => {
    const reads = [
      () => getDashboard(h, org.orgId, auditor.accessToken),
      () => getRetention(h, org.orgId, auditor.accessToken),
      () => listLegalHolds(h, org.orgId, auditor.accessToken),
      () => getDiagnosticsHealth(h, org.orgId, auditor.accessToken),
      () => getCompliance(h, org.orgId, auditor.accessToken),
    ];
    for (const read of reads) {
      const res = await read();
      expect(res.status).toBe(200);
    }
  });

  it('a role lacking the read permission (Participant) → 403 on the read routes', async () => {
    const participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    const reads = [
      () => getRetention(h, org.orgId, participant.accessToken),
      () => getDiagnosticsHealth(h, org.orgId, participant.accessToken),
      () => getCompliance(h, org.orgId, participant.accessToken),
    ];
    for (const read of reads) {
      const res = await read();
      expect(res.status).toBe(403);
    }
  });
});
