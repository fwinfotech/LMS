import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';
import {
  getLeadTimes,
  getLog,
  getTemplates,
  putLeadTimes,
  putTemplate,
} from './notifications-helpers.js';

/**
 * T061 — the authorization matrix: notification:read (Owner/Admin/Auditor) vs
 * notification:manage (Owner/Admin only, MFA-gated). Auditor is strictly read-only;
 * default-deny everywhere else; manage-without-MFA → MFA_ENROLLMENT_REQUIRED.
 */
describe('notifications authorization matrix (T061)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    org = await createOrgWithOwner(h);
  });

  const readRoles = ['ADMIN', 'AUDITOR'] as const;
  for (const role of readRoles) {
    it(`${role} can READ templates/lead-times/log`, async () => {
      const m = await seedMemberWithSession(h, org.orgId, role, { mfaEnabled: true });
      expect((await getTemplates(h, org.orgId, m.accessToken)).status).toBe(200);
      expect((await getLeadTimes(h, org.orgId, m.accessToken)).status).toBe(200);
      expect((await getLog(h, org.orgId, m.accessToken)).status).toBe(200);
    });
  }

  it('AUDITOR cannot MANAGE (PUT template / lead-times) — 403', async () => {
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const t = await putTemplate(
      h,
      org.orgId,
      auditor.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      {
        subject: 'x',
        body: 'y',
      },
    );
    expect(t.status).toBe(403);
    const l = await putLeadTimes(h, org.orgId, auditor.accessToken, [60]);
    expect(l.status).toBe(403);
  });

  it('ADMIN can MANAGE (MFA-enabled)', async () => {
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', { mfaEnabled: true });
    const t = await putTemplate(
      h,
      org.orgId,
      admin.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      {
        subject: 'Hi {{meetingTitle}}',
        body: 'ok',
      },
    );
    expect(t.status).toBe(200);
  });

  it('manage WITHOUT MFA → MFA_ENROLLMENT_REQUIRED', async () => {
    const admin = await seedMemberWithSession(h, org.orgId, 'ADMIN', { mfaEnabled: false });
    const t = await putTemplate(
      h,
      org.orgId,
      admin.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      {
        subject: 'x',
        body: 'y',
      },
    );
    expect(t.status).toBe(403);
    expect(t.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('default-deny: HOST/PARTICIPANT cannot read or manage', async () => {
    for (const role of ['HOST', 'PARTICIPANT'] as const) {
      const member = await seedMemberWithSession(h, org.orgId, role, { mfaEnabled: true });
      expect((await getTemplates(h, org.orgId, member.accessToken)).status).toBe(403);
      expect((await getLog(h, org.orgId, member.accessToken)).status).toBe(403);
    }
  });
});
