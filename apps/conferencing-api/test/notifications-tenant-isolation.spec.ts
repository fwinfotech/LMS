import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import {
  buildSignedNotificationWebhook,
  getLogEntry,
  postNotificationWebhook,
  putTemplate,
} from './notifications-helpers.js';

/**
 * T062 — tenant isolation (SC-011): templates, lead-times, delivery-log, and webhook
 * reconciliation never cross an org boundary; a cross-tenant log id → NOTIFICATION_NOT_FOUND;
 * a webhook for another tenant's id reconciles only that tenant's row (never creates / crosses).
 */
describe('notifications tenant isolation (T062)', () => {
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

  it('org A owner authoring against org B → denied', async () => {
    const r = await putTemplate(
      h,
      orgB.orgId,
      orgA.owner.accessToken,
      'MEETING_REMINDER',
      'STARTING_SOON',
      'en',
      {
        subject: 'x',
        body: 'y',
      },
    );
    expect([403, 404]).toContain(r.status);
  });

  it("org B cannot read org A's log entry (NOTIFICATION_NOT_FOUND)", async () => {
    const row = await h.prisma.notificationLog.create({
      data: {
        organizationId: orgA.orgId,
        kind: 'MEETING_REMINDER',
        channel: 'EMAIL',
        locale: 'en',
        dedupeKey: `k-${Math.random()}`,
        sourceRef: 's',
        recipientRef: 'r',
        correlationId: 'c',
      },
    });
    const get = await getLogEntry(h, orgB.orgId, orgB.owner.accessToken, row.id);
    expect(get.status).toBe(404);
    expect(get.body['code']).toBe('NOTIFICATION_NOT_FOUND');
  });

  it('a webhook reconciles ONLY the owning org row (never crosses)', async () => {
    const pmId = `pm-iso-${randomUUID()}`;
    const row = await h.prisma.notificationLog.create({
      data: {
        organizationId: orgA.orgId,
        kind: 'MEETING_REMINDER',
        channel: 'EMAIL',
        locale: 'en',
        dedupeKey: `k-${randomUUID()}`,
        sourceRef: 's',
        recipientRef: 'r',
        providerMessageId: pmId,
        status: 'RENDERED',
        correlationId: 'c',
      },
    });
    const w = buildSignedNotificationWebhook({
      event: 'delivered',
      providerMessageId: pmId,
      occurredAt: new Date().toISOString(),
    });
    const r = await postNotificationWebhook(h, 'ses', w.body, w.signature);
    expect(r.body['status']).toBe('applied');
    const updated = await h.prisma.notificationLog.findUnique({ where: { id: row.id } });
    expect(updated!.organizationId).toBe(orgA.orgId);
    // No row was created in org B.
    expect(await h.prisma.notificationLog.count({ where: { organizationId: orgB.orgId } })).toBe(0);
  });
});
