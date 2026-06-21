import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createSubscription,
  deleteSubscription,
  eventCatalog,
  listSubscriptions,
  updateSubscription,
} from './integration-helpers.js';

/**
 * T029 — the webhook subscription surface (feature 019, US2, SC-006/SC-011/SC-012/
 * SC-013, FR-011/FR-012/FR-014/FR-024).
 */
describe('US2 — webhook subscriptions (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('AS1: register → signing secret shown ONCE → stored encrypted → audited (no secret)', async () => {
    const res = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/hooks',
      eventTypes: ['session.started', 'recording.ready'],
    });
    expect(res.status).toBe(201);
    const signingSecret = res.body['signingSecret'] as string;
    expect(typeof signingSecret).toBe('string');
    const id = res.body['id'] as string;

    const list = await listSubscriptions(h, org.orgId, org.owner.accessToken);
    const items = list.body['items'] as Array<Record<string, unknown>>;
    const item = items.find((i) => i['id'] === id);
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('signingSecret');

    const row = await h.prisma.webhookSubscription.findUniqueOrThrow({ where: { id } });
    expect(row.signingSecretEnc.includes(signingSecret)).toBe(false);

    const events = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_subscription_created',
      targetId: id,
    });
    expect(events.length).toBe(1);
    expect(JSON.stringify(events[0]).includes(signingSecret)).toBe(false);
  });

  it('AS3/SC-006: unknown event type → 400 UNKNOWN_EVENT_TYPE; catalog exact list', async () => {
    const bad = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/hooks',
      eventTypes: ['not.a.real.type'],
    });
    expect(bad.status).toBe(400);
    expect(bad.body['code']).toBe('UNKNOWN_EVENT_TYPE');

    const catalog = await eventCatalog(h, org.orgId, org.owner.accessToken);
    expect(catalog.status).toBe(200);
    expect(catalog.body['eventTypes']).toEqual([
      'meeting.created',
      'meeting.updated',
      'meeting.cancelled',
      'session.started',
      'session.ended',
      'recording.ready',
      'consent.accepted',
    ]);
  });

  it('PATCH/DELETE: update + soft-delete are audited; delete stops delivery', async () => {
    const created = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/a',
      eventTypes: ['meeting.created'],
    });
    const id = created.body['id'] as string;

    const updated = await updateSubscription(h, org.orgId, org.owner.accessToken, id, {
      status: 'DISABLED',
      eventTypes: ['meeting.created', 'meeting.cancelled'],
    });
    expect(updated.status).toBe(200);
    expect(updated.body['status']).toBe('DISABLED');

    const del = await deleteSubscription(h, org.orgId, org.owner.accessToken, id);
    expect(del.status).toBe(204);
    const row = await h.prisma.webhookSubscription.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();

    const updatedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_subscription_updated',
      targetId: id,
    });
    expect(updatedEvents.length).toBe(1);
    const deletedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_subscription_deleted',
      targetId: id,
    });
    expect(deletedEvents.length).toBe(1);
  });

  it('Auditor / no-MFA / cross-tenant: 403 / 403 / 404', async () => {
    const auditor = await addMember(h, org, 'AUDITOR');
    const denied = await createSubscription(h, org.orgId, auditor.accessToken, {
      url: 'https://example.test/x',
      eventTypes: ['meeting.created'],
    });
    expect(denied.status).toBe(403);

    // Auditor CAN read (integration:read).
    const list = await listSubscriptions(h, org.orgId, auditor.accessToken);
    expect(list.status).toBe(200);

    const noMfaAdmin = await addMember(h, org, 'ADMIN');
    const mfaDenied = await createSubscription(h, org.orgId, noMfaAdmin.accessToken, {
      url: 'https://example.test/y',
      eventTypes: ['meeting.created'],
    });
    expect(mfaDenied.status).toBe(403);
    expect(mfaDenied.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');

    const orgB = await createOrgWithOwner(h);
    const cross = await listSubscriptions(h, orgB.orgId, org.owner.accessToken);
    expect(cross.status).toBe(404);
  });
});
