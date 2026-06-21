/**
 * T021 — US4 CRITICAL PATH (b) (SC-004/SC-005/SC-011/SC-012/SC-013, FR-007…FR-011/
 * FR-028): the HTTP retention surface. Defaults + bounds, set + audit, out-of-bounds
 * rejected (nothing saved), RETAIN validity, Auditor/MFA/cross-tenant denials.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getRetention, putRetention } from './admin-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

interface RetentionItem {
  dataClass: string;
  mode: string;
  retentionDays: number | null;
  source: string;
  minDays: number;
  maxDays: number | null;
}

describe('US4 — retention config (T021, CRITICAL PATH b)', () => {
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

  it('US4-AS1: GET defaults → five classes, safe defaults + bounds (audit RETAIN, attendance never-due)', async () => {
    const res = await getRetention(h, org.orgId, org.owner.accessToken);
    expect(res.status).toBe(200);
    const items = res.body['items'] as RetentionItem[];
    // Six classes since feature 016 added NOTIFICATION_LOG to the configurable set.
    expect(items.length).toBe(6);
    const byClass = new Map(items.map((i) => [i.dataClass, i]));

    expect(byClass.get('CHAT')?.source).toBe('DEFAULT');
    expect(byClass.get('CHAT')?.mode).toBe('DAYS');
    expect(byClass.get('AUDIT_LOG')?.mode).toBe('RETAIN');
    expect(byClass.get('AUDIT_LOG')?.maxDays).toBeNull();
    expect(byClass.get('ATTENDANCE')?.retentionDays).toBeNull(); // never-due safe default
    expect(byClass.get('RECORDING')?.minDays).toBe(1);
    expect(byClass.get('RECORDING')?.maxDays).toBe(3650);
  });

  it('US4-AS2/AS5: PUT RECORDING=30 → source ORG + an admin.retention.updated event', async () => {
    const res = await putRetention(h, org.orgId, org.owner.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 30,
    });
    expect(res.status).toBe(200);
    expect(res.body['source']).toBe('ORG');
    expect(res.body['retentionDays']).toBe(30);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'admin.retention.updated',
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
    const event = events[0];
    expect(event?.targetType).toBe('RetentionPolicy');
    expect(event?.targetId).toBe('RECORDING');
    expect((event?.newValue as Record<string, unknown>)['retentionDays']).toBe(30);
  });

  it('US4-AS4: an out-of-bounds value → 400 RETENTION_OUT_OF_BOUNDS, nothing saved', async () => {
    // First set a valid value.
    await putRetention(h, org.orgId, org.owner.accessToken, 'CHAT', {
      mode: 'DAYS',
      retentionDays: 14,
    });
    // Then an out-of-bounds value (above the 3650 max).
    const res = await putRetention(h, org.orgId, org.owner.accessToken, 'CHAT', {
      mode: 'DAYS',
      retentionDays: 99999,
    });
    expect(res.status).toBe(400);
    expect(res.body['code']).toBe('RETENTION_OUT_OF_BOUNDS');

    // The prior valid value stands.
    const after = await getRetention(h, org.orgId, org.owner.accessToken);
    const chat = (after.body['items'] as RetentionItem[]).find((i) => i.dataClass === 'CHAT');
    expect(chat?.retentionDays).toBe(14);
  });

  it('RETAIN validity: AUDIT_LOG accepts RETAIN; CHAT rejects RETAIN (platform disallows)', async () => {
    const audit = await putRetention(h, org.orgId, org.owner.accessToken, 'AUDIT_LOG', {
      mode: 'RETAIN',
    });
    expect(audit.status).toBe(200);
    expect(audit.body['mode']).toBe('RETAIN');

    const chat = await putRetention(h, org.orgId, org.owner.accessToken, 'CHAT', {
      mode: 'RETAIN',
    });
    expect(chat.status).toBe(400);
    expect(chat.body['code']).toBe('VALIDATION_FAILED');
  });

  it('US4-AS6: an AUDITOR PUT → 403 (recorded); without MFA → 403 MFA_ENROLLMENT_REQUIRED', async () => {
    const auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR', { mfaEnabled: true });
    const denied = await putRetention(h, org.orgId, auditor.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 60,
    });
    expect(denied.status).toBe(403);
    expect(denied.body['code']).toBe('PERMISSION_DENIED');

    // The Auditor CAN read retention.
    const read = await getRetention(h, org.orgId, auditor.accessToken);
    expect(read.status).toBe(200);

    const admin = await addMember(h, org, 'ADMIN', { seedMfa: false });
    const noMfa = await putRetention(h, org.orgId, admin.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 60,
    });
    expect(noMfa.status).toBe(403);
    expect(noMfa.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
  });

  it('US4-AS6 cross-tenant + unknown class: org B → 404; unknown :dataClass → 404', async () => {
    const foreign = await getRetention(h, orgB.orgId, org.owner.accessToken);
    expect(foreign.status).toBe(404);

    const unknown = await putRetention(h, org.orgId, org.owner.accessToken, 'NONSENSE', {
      mode: 'DAYS',
      retentionDays: 30,
    });
    expect(unknown.status).toBe(404);
  });
});
