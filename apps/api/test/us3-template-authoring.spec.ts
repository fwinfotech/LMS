import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  deleteTemplate,
  getLeadTimes,
  getTemplates,
  putLeadTimes,
  putTemplate,
} from './notifications-helpers.js';

/**
 * T040 — US3 admin authoring (AC1/AC2/AC3/AC4/AC5). Owner authors en/hi templates +
 * a lead-time set; non-admins are denied (403); cross-tenant is NOT_FOUND; an
 * unauthored variant falls back to the built-in default.
 */
describe('US3 template + lead-time authoring (T040)', () => {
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

  it('AC1: Owner authors a template; the list shows it as source ORG', async () => {
    const put = await putTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'hi',
      { subject: 'हिंदी {{meetingTitle}}', body: 'नमस्ते {{participantName}}' },
    );
    expect(put.status).toBe(200);
    expect(put.body['source']).toBe('ORG');

    const list = await getTemplates(h, org.orgId, org.owner.accessToken);
    expect(list.status).toBe(200);
    const items = list.body['items'] as Array<Record<string, unknown>>;
    const authored = items.find(
      (i) => i['kind'] === 'MEETING_REMINDER' && i['state'] === 'STARTING_SOON' && i['locale'] === 'hi',
    );
    expect(authored?.['source']).toBe('ORG');
  });

  it('AC5: an unauthored hi variant falls back to the built-in Hindi default', async () => {
    const list = await getTemplates(h, org.orgId, org.owner.accessToken);
    const items = list.body['items'] as Array<Record<string, unknown>>;
    const hiCert = items.find(
      (i) => i['kind'] === 'CERTIFICATE_READY' && i['locale'] === 'hi',
    );
    expect(hiCert?.['source']).toBe('DEFAULT');
    expect(String(hiCert?.['subject']).length).toBeGreaterThan(0);
  });

  it('validation: an unknown placeholder → 422 NOTIFICATION_TEMPLATE_INVALID', async () => {
    const put = await putTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      { subject: 'Hi {{evilToken}}', body: 'ok' },
    );
    expect(put.status).toBe(422);
    expect(put.body['code']).toBe('NOTIFICATION_TEMPLATE_INVALID');
  });

  it('AC3: a non-admin (Host) PUT is denied (403)', async () => {
    const host = await addMember(h, org, 'HOST');
    const put = await putTemplate(
      h,
      org.orgId,
      host.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      { subject: 'x', body: 'y' },
    );
    expect(put.status).toBe(403);
  });

  it('AC4: tenant isolation — org A owner cannot author in org B', async () => {
    const orgB = await createOrgWithOwner(h);
    const put = await putTemplate(
      h,
      orgB.orgId, // org B
      org.owner.accessToken, // org A owner
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      { subject: 'x', body: 'y' },
    );
    expect([403, 404]).toContain(put.status);
  });

  it('AC2: lead-times GET/PUT (org layer over OrgMeetingDefaults)', async () => {
    const get = await getLeadTimes(h, org.orgId, org.owner.accessToken);
    expect(get.status).toBe(200);
    expect(get.body['source']).toBe('DEFAULT');

    const put = await putLeadTimes(h, org.orgId, org.owner.accessToken, [1440, 60, 10]);
    expect(put.status).toBe(200);
    expect(put.body['source']).toBe('ORG');
    expect(put.body['offsetsMinutes']).toEqual([1440, 60, 10]);

    // The value is written to the shared OrgMeetingDefaults column (one source of truth).
    const defaults = await h.prisma.orgMeetingDefaults.findUnique({
      where: { organizationId: org.orgId },
    });
    expect(defaults?.reminderOffsetsMinutes).toEqual([1440, 60, 10]);
  });

  it('lead-time validation: duplicates → 422 INVALID_LEAD_TIME', async () => {
    const put = await putLeadTimes(h, org.orgId, org.owner.accessToken, [60, 60]);
    expect(put.status).toBe(422);
    expect(put.body['code']).toBe('INVALID_LEAD_TIME');
  });

  it('delete reverts to the built-in default (idempotent)', async () => {
    await putTemplate(h, org.orgId, org.owner.accessToken, 'CERTIFICATE_READY', 'DEFAULT', 'en', {
      subject: 'custom',
      body: 'custom',
    });
    const del = await deleteTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'CERTIFICATE_READY',
      'DEFAULT',
      'en',
    );
    expect(del.status).toBe(200);
    expect(del.body['source']).toBe('DEFAULT');
    // A second delete is an idempotent no-op.
    const del2 = await deleteTemplate(
      h,
      org.orgId,
      org.owner.accessToken,
      'CERTIFICATE_READY',
      'DEFAULT',
      'en',
    );
    expect(del2.status).toBe(200);
  });
});
