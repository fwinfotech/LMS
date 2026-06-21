import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  baselineWatermark,
  getUsage,
  runRefresh,
  seedAttendance,
  seedHeldSession,
  seedPresence,
} from './analytics-helpers.js';
import {
  addMember,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

/**
 * T027 — content-free (SC-006). No usage response field carries content; a crafted request for a
 * content field returns no content (enforced at the data-access layer — the fact model has no
 * content column). The metric set is fixed server-side; an extra/unknown query field is rejected
 * by the global ValidationPipe whitelist (forbidNonWhitelisted).
 */
describe('Analytics content-free (SC-006)', () => {
  let h: Harness;
  let org: TestOrg;
  let admin: TestMember;
  const day = new Date('2026-05-31T05:30:00.000Z');

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    admin = await addMember(h, org, 'ADMIN', { seedMfa: true });

    await baselineWatermark(h);
    const s = await seedHeldSession(h, org, { day });
    await seedPresence(h, org, s, 'acct:c', day);
    await seedAttendance(h, org, s, {
      identityKey: 'acct:c',
      verdict: 'PRESENT',
      firstJoinAt: day,
    });
    await runRefresh(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the usage payload carries metrics only — no message/file/recording content', async () => {
    const res = await getUsage(h, org.orgId, admin.accessToken, '?from=2026-05-01&to=2026-06-30');
    expect(res.status).toBe(200);
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(
      /bodyText|messageBody|storageKey|contentHash|fileBytes|displayName|verifyTokenHash|recordingMedia/i,
    );
  });

  it('a crafted query for a content field is rejected (whitelist) — no content returned', async () => {
    const res = await getUsage(
      h,
      org.orgId,
      admin.accessToken,
      '?preset=last30&content=messageBody&select=storageKey',
    );
    // forbidNonWhitelisted rejects the unknown params → 400/422; the body never carries content.
    expect([400, 422]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toMatch(/messageBody|storageKey/i);
  });

  it('the AnalyticsDailyFact model has no content column (data-access-layer guarantee)', async () => {
    const fact = await h.prisma.analyticsDailyFact.findFirst({
      where: { organizationId: org.orgId },
    });
    expect(fact).not.toBeNull();
    const keys = Object.keys(fact ?? {});
    for (const forbidden of ['body', 'content', 'message', 'storageKey', 'mediaBytes']) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
