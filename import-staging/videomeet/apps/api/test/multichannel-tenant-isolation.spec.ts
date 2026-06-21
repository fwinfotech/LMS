import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  deliverReminder,
  getChannelPolicy,
  listContacts,
  logRowsFor,
  putChannelPolicy,
  putContact,
} from './messaging-helpers.js';

/**
 * T025 — TENANT-ISOLATED (Article VII): a contact, a channel policy, and a delivery leg never
 * cross an org boundary. Org A's contact/policy is invisible to org B; org B's owner cannot
 * write into org A; org A's SMS opt-in + policy never causes an SMS row in org B (its delivery
 * resolves only org A's contacts).
 */
describe('INVARIANT: multichannel tenant isolation (T025)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h.close();
  });
  beforeEach(async () => {
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  it("org B's owner cannot capture a contact into org A", async () => {
    const r = await putContact(h, orgA.orgId, orgB.owner.accessToken, {
      accountId: orgB.owner.accountId,
      phoneE164: '+919876530001',
      optInSms: true,
      optInWhatsapp: false,
    });
    expect([403, 404]).toContain(r.status);
    expect(
      await h.prisma.recipientContact.count({ where: { organizationId: orgA.orgId } }),
    ).toBe(0);
  });

  it("org B's contact list does NOT show org A's contacts", async () => {
    await putContact(h, orgA.orgId, orgA.owner.accessToken, {
      accountId: orgA.owner.accountId,
      phoneE164: '+919876530002',
      optInSms: true,
      optInWhatsapp: false,
    });
    const listB = await listContacts(h, orgB.orgId, orgB.owner.accessToken);
    expect(listB.status).toBe(200);
    expect((listB.body['items'] as unknown[]).length).toBe(0);
  });

  it("org B's channel policy is independent of org A's", async () => {
    await putChannelPolicy(h, orgA.orgId, orgA.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });
    const polB = await getChannelPolicy(h, orgB.orgId, orgB.owner.accessToken);
    expect(polB.status).toBe(200);
    // Org B has no policy ⇒ empty map (the EMAIL-only default), unaffected by org A.
    expect(polB.body['channelsByKind']).toEqual({});
  });

  it("org A's SMS opt-in + policy never produces an SMS row in org B", async () => {
    await putContact(h, orgA.orgId, orgA.owner.accessToken, {
      accountId: orgA.owner.accountId,
      phoneE164: '+919876530003',
      optInSms: true,
      optInWhatsapp: false,
    });
    await putChannelPolicy(h, orgA.orgId, orgA.owner.accessToken, {
      MEETING_REMINDER: ['EMAIL', 'SMS'],
    });
    await deliverReminder(h, orgA, { accountId: orgA.owner.accountId });

    expect((await logRowsFor(h, orgA.orgId, 'SMS')).length).toBe(1);
    // No SMS (or any) notification row leaked into org B.
    expect(
      await h.prisma.notificationLog.count({ where: { organizationId: orgB.orgId } }),
    ).toBe(0);
  });
});
