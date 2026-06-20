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
 * T023 — EXACTLY-ONCE-PER-CHANNEL (the load-bearing invariant). A re-fired tick / restart
 * NEVER double-sends on any channel; EMAIL and SMS of the SAME notification are DISTINCT rows
 * (not deduped against each other); a duplicate SMS dedupes against its OWN SMS row. This is
 * the proof that the channel-distinct dedupeKey is correct — before feature 025 the second
 * (SMS) leg collided with the EMAIL key and was wrongly DEDUPED.
 */
describe('INVARIANT: exactly-once PER CHANNEL (T023)', () => {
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
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876511111',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });
  });

  it('EMAIL and SMS of the same notification are DISTINCT rows (not mutually deduped)', async () => {
    await deliverReminder(h, org, {
      accountId: org.owner.accountId,
      occurrenceId: 'occ-distinct',
      correlationId: 'cid-1',
    });
    const email = await logRowsFor(h, org.orgId, 'EMAIL');
    const sms = await logRowsFor(h, org.orgId, 'SMS');
    expect(email.length).toBe(1);
    expect(sms.length).toBe(1);
    // Distinct dedupe keys (the channel is in the key) — neither suppressed/deduped the other.
    expect(email[0]!.dedupeKey).not.toBe(sms[0]!.dedupeKey);
    expect(email[0]!.status).toBe('RENDERED');
    expect(sms[0]!.status).toBe('RENDERED');
  });

  it('a re-fired tick produces EXACTLY ONE row per channel (no double-send)', async () => {
    const args = {
      accountId: org.owner.accountId,
      occurrenceId: 'occ-refire',
      correlationId: 'cid-refire',
    };
    await deliverReminder(h, org, args);
    await deliverReminder(h, org, args); // re-fire (restart / duplicate tick)
    await deliverReminder(h, org, args); // and again

    expect((await logRowsFor(h, org.orgId, 'EMAIL')).length).toBe(1);
    expect((await logRowsFor(h, org.orgId, 'SMS')).length).toBe(1);
    // And the SMS was transmitted to the dev outbox exactly ONCE.
    expect(outboxOn(h, 'SMS').length).toBe(1);
  });

  it('a duplicate SMS dedupes against its OWN SMS row (the second deliver is DEDUPED)', async () => {
    const args = {
      accountId: org.owner.accountId,
      occurrenceId: 'occ-dup-sms',
      correlationId: 'cid-dup',
    };
    const delivery = h.app.get(
      (await import('../src/notifications/notification-delivery.service.js'))
        .NotificationDeliveryService,
    );
    const first = await delivery.deliver({
      organizationId: org.orgId,
      kind: 'MEETING_REMINDER',
      sourceRef: `occurrence:${args.occurrenceId}`,
      recipients: [
        { email: `${args.accountId}@recipients.test`, accountId: args.accountId },
      ],
      offsetMinutes: 1440,
      placeholders: { meetingTitle: 'x' },
      correlationId: args.correlationId,
    });
    const second = await delivery.deliver({
      organizationId: org.orgId,
      kind: 'MEETING_REMINDER',
      sourceRef: `occurrence:${args.occurrenceId}`,
      recipients: [
        { email: `${args.accountId}@recipients.test`, accountId: args.accountId },
      ],
      offsetMinutes: 1440,
      placeholders: { meetingTitle: 'x' },
      correlationId: args.correlationId,
    });
    // First fan: [EMAIL RENDERED, SMS RENDERED]; second fan: [EMAIL DEDUPED, SMS DEDUPED].
    expect(first.map((o) => o.status)).toEqual(['RENDERED', 'RENDERED']);
    expect(second.map((o) => o.status)).toEqual(['DEDUPED', 'DEDUPED']);
    expect((await logRowsFor(h, org.orgId, 'SMS')).length).toBe(1);
  });
});
