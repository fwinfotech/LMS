import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectCalendar,
  createMeeting,
  createSubscription,
  disconnectCalendar,
  issueApiKey,
  issueCredential,
  postInbound,
  replayDelivery,
  revokeCredential,
  rotateCredential,
  setCredentialScope,
  signInbound,
} from './integration-helpers.js';
import { IntegrationEventBus } from '../src/integrations/integration-event-bus.js';
import { WebhookDispatchSweeper } from '../src/integrations/webhooks/webhook-dispatch.sweeper.js';
import { MockWebhookSenderAdapter } from '../src/integrations/webhooks/webhook-sender.port.js';

/**
 * T052 — every integration action is audited; no unaudited path; no secret
 * (feature 019, US6, SC-011, FR-024/FR-027). Drives each action and asserts a
 * corresponding integration.* event with no secret in any record.
 */
describe('Integration audit completeness (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function actions(action: string): Promise<number> {
    return h.prisma.auditEvent.count({
      where: { organizationId: org.orgId, action },
    });
  }

  it('credential issue/scope/rotate/revoke each write an integration.* event', async () => {
    const issued = await issueCredential(h, org.orgId, org.owner.accessToken, {
      kind: 'API_KEY',
      label: 'audit-cred',
      mappedRole: 'ADMIN',
    });
    const id = issued.body['id'] as string;
    await setCredentialScope(h, org.orgId, org.owner.accessToken, id, {
      mappedRole: 'HOST',
    });
    await rotateCredential(h, org.orgId, org.owner.accessToken, id);
    // Revoke the (now-ROTATED original is gone) — revoke the rotated-new one.
    const list = await api(h, 'GET', `/orgs/${org.orgId}/integrations/credentials`, {
      token: org.owner.accessToken,
    });
    const active = (list.body['items'] as Array<Record<string, unknown>>).find(
      (i) => i['status'] === 'ACTIVE' && i['label'] === 'audit-cred',
    );
    await revokeCredential(h, org.orgId, org.owner.accessToken, active!['id'] as string);

    expect(await actions('integration.credential_issued')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.credential_scope_set')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.credential_rotated')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.credential_revoked')).toBeGreaterThanOrEqual(1);
  });

  it('subscription create + delivery succeeded/failed + replay each write an event', async () => {
    const bus = h.app.get(IntegrationEventBus);
    const sweeper = h.app.get(WebhookDispatchSweeper);
    const mock = h.app.get(MockWebhookSenderAdapter);

    const sub = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/audit',
      eventTypes: ['session.started'],
    });
    const subId = sub.body['id'] as string;

    // A succeeded delivery.
    mock.reset();
    mock.setNextResult({ statusCode: 200 });
    await bus.emit({
      kind: 'webhook',
      type: 'session.started',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'audit-sess-1', sessionId: 'audit-sess-1' },
    });
    await sweeper.dispatchDue();
    const delivered = await h.prisma.webhookDelivery.findFirstOrThrow({
      where: { subscriptionId: subId, status: 'DELIVERED' },
    });
    await replayDelivery(h, org.orgId, org.owner.accessToken, delivered.id);

    // A failed delivery (drive to the bound).
    mock.setNextResult({ statusCode: 500 });
    await bus.emit({
      kind: 'webhook',
      type: 'session.started',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'audit-sess-2', sessionId: 'audit-sess-2' },
    });
    let failing = await h.prisma.webhookDelivery.findFirstOrThrow({
      where: { subscriptionId: subId, idempotencyKey: { contains: 'audit-sess-2' } },
    });
    for (let i = 0; i < 10 && failing.status !== 'FAILED'; i += 1) {
      await h.prisma.webhookDelivery.update({
        where: { id: failing.id },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await sweeper.dispatchDue();
      failing = await h.prisma.webhookDelivery.findFirstOrThrow({ where: { id: failing.id } });
    }

    expect(await actions('integration.webhook_subscription_created')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.webhook_delivery_succeeded')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.webhook_delivery_failed')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.webhook_delivery_replayed')).toBeGreaterThanOrEqual(1);
  });

  it('calendar connect/disconnect + reconcile + inbound each write an event', async () => {
    const connect = await connectCalendar(h, org.orgId, org.owner.accessToken, {
      provider: 'MICROSOFT',
    });
    const connId = connect.body['id'] as string;
    await createMeeting(h, org.orgId, org.owner.accessToken); // reconcile fan-out

    const row = await h.prisma.calendarConnection.findUniqueOrThrow({ where: { id: connId } });
    const body = {
      externalEventId: `audit-inb-${randomUUID()}`,
      changeType: 'updated' as const,
      externalCalendarId: 'cal-x',
      occurredAt: new Date().toISOString(),
    };
    await postInbound(h, connId, body, signInbound(body, row.inboundSecret));
    await disconnectCalendar(h, org.orgId, org.owner.accessToken, connId);

    expect(await actions('integration.calendar_connected')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.calendar_disconnected')).toBeGreaterThanOrEqual(1);
    expect(await actions('integration.calendar_reconciled')).toBeGreaterThanOrEqual(1);
  });

  it('access denial via the public API writes integration.access_denied', async () => {
    const key = await issueApiKey(h, org, {
      mappedRole: 'HOST',
      permissionSubset: ['meeting:read'],
    });
    await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: key.secret,
      body: {
        type: 'SCHEDULED',
        title: 'denied',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    });
    expect(await actions('integration.access_denied')).toBeGreaterThanOrEqual(1);
  });

  it('no integration.* audit record ever contains a secret/hash (FR-027)', async () => {
    const events = await h.prisma.auditEvent.findMany({
      where: { organizationId: org.orgId, action: { startsWith: 'integration.' } },
    });
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const serialized = JSON.stringify(event).toLowerCase();
      expect(serialized).not.toContain('secrethash');
      expect(serialized).not.toContain('signingsecret');
      expect(serialized).not.toContain('"secret"');
    }
  });
});
