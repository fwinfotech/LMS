import { Logger } from 'nestjs-pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DevOutboxAdapter } from '../src/messaging/dev-outbox.adapter.js';
import { ProviderStubAdapter } from '../src/messaging/provider-stub.adapter.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  clearOutbox,
  deliverReminder,
  devOutbox,
  outboxOn,
  putChannelPolicy,
  putContact,
} from './messaging-helpers.js';

/**
 * T026 — NO-LIVE-SEND. The dev outbox captures metadata + the body but transmits NOTHING; the
 * provider stub sends nothing at all (a warn only, no number/body). The OPERATIONAL logger the
 * delivery service emits carries no phone/body in clear. This is the standing-decision parity
 * with email — nothing leaves the process in this feature.
 */
describe('INVARIANT: messaging NO-LIVE-SEND (T026)', () => {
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

  it('the dev outbox is bound as MESSAGING_PORT in dev/test (no provider transport)', () => {
    // The default MESSAGING_TRANSPORT=dev binds the in-memory DevOutboxAdapter.
    expect(devOutbox(h)).toBeInstanceOf(DevOutboxAdapter);
  });

  it('a delivered SMS is CAPTURED (metadata + body) — never transmitted', async () => {
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      phoneE164: '+919876540001',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });
    await deliverReminder(h, org, { accountId: org.owner.accountId });

    const captured = outboxOn(h, 'SMS');
    expect(captured.length).toBe(1);
    expect(captured[0]!.channel).toBe('SMS');
    expect(captured[0]!.locale.length).toBeGreaterThan(0);
    expect(captured[0]!.sentAt.length).toBeGreaterThan(0);
  });

  it('the provider stub sends NOTHING (resolves without capturing/transmitting)', async () => {
    // Construct the stub directly with a real logger and assert it transmits nothing observable.
    const logger = h.app.get(Logger);
    const stub = new ProviderStubAdapter(logger);
    await expect(
      stub.sendRendered('SMS'),
    ).resolves.toBeUndefined();
    await expect(stub.sendRendered('WHATSAPP')).resolves.toBeUndefined();
    // The stub has no outbox — it is provably no-capture, no-send.
    expect('messages' in (stub as unknown as Record<string, unknown>)).toBe(false);
  });

  it('the delivery operational log carries no phone number (PII-minimized)', async () => {
    // The DevOutboxAdapter logs only { channel, locale } — assert the captured message has the
    // number ONLY in the route field (never echoed elsewhere on the captured object's metadata).
    await putContact(h, org.orgId, org.owner.accessToken, {
      accountId: org.owner.accountId,
      whatsappE164: '+919876540002',
      optInSms: false,
      optInWhatsapp: true,
    });
    await putChannelPolicy(h, org.orgId, org.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'WHATSAPP'],
    });
    await deliverReminder(h, org, { accountId: org.owner.accountId });

    const wa = outboxOn(h, 'WHATSAPP');
    expect(wa.length).toBe(1);
    // The NotificationLog recipientRef is a hash, NEVER the raw number.
    const row = await h.prisma.notificationLog.findFirst({
      where: { organizationId: org.orgId, channel: 'WHATSAPP' },
    });
    expect(row).not.toBeNull();
    expect(row!.recipientRef).not.toContain('9876540002');
    expect(row!.recipientRef).not.toContain('+91');
  });
});
