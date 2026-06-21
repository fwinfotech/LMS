import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  clearOutbox,
  deliverReminder,
  listContacts,
  logRowsFor,
  optOutContact,
  outboxOn,
  putChannelPolicy,
  putContact,
} from './messaging-helpers.js';

/**
 * T024 — contact capture is an AUDITED, trust-relevant state change (notification.contact_opted_in),
 * idempotent on the subject, with the raw phone NEVER returned (masked) and NEVER audited in clear.
 * Opt-out writes notification.contact_opted_out and the subsequent SMS leg records SUPPRESSED
 * 'no_opted_in_contact' (never silently dropped).
 */
describe('contact opt-in / opt-out (T024)', () => {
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
    clearOutbox(h);
  });

  it('capture ⇒ a contact row + notification.contact_opted_in audit (PII-free)', async () => {
    const put = await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876520001',
      optInSms: true,
      optInWhatsapp: false,
    });
    expect(put.status).toBe(200);
    // The response MASKS the number (never the raw phone).
    expect(put.body['phoneMasked']).not.toContain('9876520001');
    expect(JSON.stringify(put.body)).not.toContain('+919876520001');

    const row = await h.prisma.recipientContact.findFirst({
      where: { organizationId: org.orgId, accountId: org.owner.accountId },
    });
    expect(row).not.toBeNull();
    expect(row!.optInSms).toBe(true);
    expect(row!.phoneE164).toBe('+919876520001'); // stored to route the send

    const audits = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'notification.contact_opted_in',
    });
    expect(audits.length).toBe(1);
    // PII-FREE: the audit body never carries the phone number.
    expect(JSON.stringify(audits[0])).not.toContain('+919876520001');
    expect(JSON.stringify(audits[0])).not.toContain('9876520001');
  });

  it('re-capture is IDEMPOTENT (one row per subject)', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876520002',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876520099',
      optInSms: true,
      optInWhatsapp: true,
      whatsappE164: '+919876520099',
    });
    const rows = await h.prisma.recipientContact.findMany({
      where: { organizationId: org.orgId, accountId: org.owner.accountId },
    });
    expect(rows.length).toBe(1);
    expect(rows[0]!.phoneE164).toBe('+919876520099'); // updated in place
    expect(rows[0]!.optInWhatsapp).toBe(true);
  });

  it('the list surface masks every number', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876520003',
      optInSms: true,
      optInWhatsapp: false,
    });
    const list = await listContacts(h, org.orgId, org.owner.accessToken);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain('+919876520003');
  });

  it('opt-out ⇒ notification.contact_opted_out + subsequent SMS leg SUPPRESSED (not dropped)', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876520004',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });

    const out = await optOutContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
    });
    expect(out.status).toBe(200);
    expect(out.body['optInSms']).toBe(false);

    const audits = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'notification.contact_opted_out',
    });
    expect(audits.length).toBe(1);
    expect(JSON.stringify(audits[0])).not.toContain('+919876520004');

    // A reminder after opt-out: the SMS leg is recorded SUPPRESSED, never transmitted.
    await deliverReminder(h, org, { accountId: org.owner.accountId });
    const sms = await logRowsFor(h, org.orgId, 'SMS');
    expect(sms.length).toBe(1);
    expect(sms[0]!.status).toBe('SUPPRESSED');
    expect(sms[0]!.reason).toBe('no_opted_in_contact');
    expect(outboxOn(h, 'SMS').length).toBe(0);
  });

  it('opt-in without the channel number is rejected (422, nothing saved)', async () => {
    const put = await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      optInSms: true,
      optInWhatsapp: false,
    });
    expect(put.status).toBe(422);
    expect(put.body['code']).toBe('RECIPIENT_CONTACT_INVALID');
    expect(
      await h.prisma.recipientContact.count({ where: { organizationId: org.orgId } }),
    ).toBe(0);
  });

  it('a malformed (non-E.164) number is rejected at the DTO boundary (400)', async () => {
    const put = await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '12345',
      optInSms: true,
      optInWhatsapp: false,
    });
    expect([400, 422]).toContain(put.status);
  });
});
