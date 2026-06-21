import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  clearOutbox,
  deliverReminder,
  logRowsFor,
  outboxOn,
  putChannelPolicy,
  putContact,
} from './messaging-helpers.js';

/**
 * US1 (T022) — an opted-in contact + a policy listing SMS for MEETING_REMINDER ⇒ BOTH an EMAIL
 * and an SMS NotificationLog row are recorded, and the dev-outbox captured the SMS body. No
 * opt-in ⇒ EMAIL only + the SMS leg recorded SUPPRESSED (never silently dropped). WhatsApp is
 * an INDEPENDENT opt-in (SMS opt-in alone does NOT enable WhatsApp).
 */
describe('US1 multichannel delivery (T022)', () => {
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

  it('opted-in contact + SMS policy ⇒ EMAIL + SMS rows, SMS body captured', async () => {
    const put = await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876500001',
      optInSms: true,
      optInWhatsapp: false,
    });
    expect(put.status).toBe(200);
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });

    await deliverReminder(h, org, { accountId: org.owner.accountId });

    const email = await logRowsFor(h, org.orgId, 'EMAIL');
    const sms = await logRowsFor(h, org.orgId, 'SMS');
    expect(email.length).toBe(1);
    expect(sms.length).toBe(1);
    expect(email[0]!.status).toBe('RENDERED');
    expect(sms[0]!.status).toBe('RENDERED');
    // The dev outbox captured the SMS body (NO-LIVE-SEND).
    const captured = outboxOn(h, 'SMS');
    expect(captured.length).toBe(1);
    expect(captured[0]!.to).toBe('+919876500001');
    expect(captured[0]!.body.length).toBeGreaterThan(0);
  });

  it('SMS policy but NO opt-in ⇒ EMAIL delivered, SMS leg recorded SUPPRESSED (not dropped)', async () => {
    // No contact captured for this subject.
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });

    await deliverReminder(h, org, { accountId: org.owner.accountId });

    const email = await logRowsFor(h, org.orgId, 'EMAIL');
    const sms = await logRowsFor(h, org.orgId, 'SMS');
    expect(email.length).toBe(1);
    expect(email[0]!.status).toBe('RENDERED');
    // NO-SILENT-DROP: the SMS leg IS recorded, as SUPPRESSED with a reason.
    expect(sms.length).toBe(1);
    expect(sms[0]!.status).toBe('SUPPRESSED');
    expect(sms[0]!.reason).toBe('no_opted_in_contact');
    // Nothing was transmitted on SMS.
    expect(outboxOn(h, 'SMS').length).toBe(0);
  });

  it('no policy ⇒ EMAIL-only safe default (no SMS row at all)', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876500003',
      optInSms: true,
      optInWhatsapp: false,
    });

    await deliverReminder(h, org, { accountId: org.owner.accountId });

    expect((await logRowsFor(h, org.orgId, 'EMAIL')).length).toBe(1);
    // Absent policy ⇒ EMAIL-only — no SMS leg is attempted.
    expect((await logRowsFor(h, org.orgId, 'SMS')).length).toBe(0);
  });

  it('US2: SMS opt-in alone does NOT enable WhatsApp (independent opt-in)', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876500004',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS', 'WHATSAPP'],
    });

    await deliverReminder(h, org, { accountId: org.owner.accountId });

    expect((await logRowsFor(h, org.orgId, 'SMS'))[0]!.status).toBe('RENDERED');
    // WhatsApp has no opt-in (and no whatsappE164) ⇒ SUPPRESSED, never transmitted.
    const wa = await logRowsFor(h, org.orgId, 'WHATSAPP');
    expect(wa.length).toBe(1);
    expect(wa[0]!.status).toBe('SUPPRESSED');
    expect(wa[0]!.reason).toBe('no_opted_in_contact');
    expect(outboxOn(h, 'WHATSAPP').length).toBe(0);
  });

  it('US2: independent WhatsApp opt-in drives a delivered WHATSAPP row', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      whatsappE164: '+919876500005',
      optInSms: false,
      optInWhatsapp: true,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'WHATSAPP'],
    });

    await deliverReminder(h, org, { accountId: org.owner.accountId });

    const wa = await logRowsFor(h, org.orgId, 'WHATSAPP');
    expect(wa.length).toBe(1);
    expect(wa[0]!.status).toBe('RENDERED');
    expect(outboxOn(h, 'WHATSAPP').length).toBe(1);
    expect(outboxOn(h, 'WHATSAPP')[0]!.to).toBe('+919876500005');
  });
});
