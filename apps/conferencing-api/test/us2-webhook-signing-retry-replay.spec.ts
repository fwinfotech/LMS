import { createHmac } from 'node:crypto';

import { stableStringify } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { IntegrationEventBus } from '../src/integrations/integration-event-bus.js';
import { WebhookDispatchSweeper } from '../src/integrations/webhooks/webhook-dispatch.sweeper.js';
import { MockWebhookSenderAdapter } from '../src/integrations/webhooks/webhook-sender.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createSubscription,
  getDelivery,
  listDeliveries,
  replayDelivery,
} from './integration-helpers.js';

/**
 * T030 — CRITICAL PATH (b): the delivery pipeline (feature 019, US2, SC-005/SC-006/
 * SC-007/SC-011, FR-013/FR-015/FR-016/FR-017). Fires events via the bus + invokes
 * the sweeper directly against the MockWebhookSenderAdapter (no live POST).
 */
describe('US2 — webhook signing, retry, replay (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;
  let bus: IntegrationEventBus;
  let sweeper: WebhookDispatchSweeper;
  let mock: MockWebhookSenderAdapter;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    bus = h.app.get(IntegrationEventBus);
    sweeper = h.app.get(WebhookDispatchSweeper);
    mock = h.app.get(MockWebhookSenderAdapter);
  });

  afterAll(async () => {
    await h.close();
  });

  it('AS2/SC-005: a delivered payload carries a recomputable HMAC; a mutation breaks it', async () => {
    mock.reset();
    mock.setNextResult({ statusCode: 200 });
    const sub = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/signed',
      eventTypes: ['session.started'],
    });
    const signingSecret = sub.body['signingSecret'] as string;

    await bus.emit({
      kind: 'webhook',
      type: 'session.started',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'sess_1', sessionId: 'sess_1' },
    });
    await sweeper.dispatchDue();

    const sent = mock.requests.filter((r) => r.url === 'https://example.test/signed');
    expect(sent.length).toBe(1);
    const request = sent[0]!;
    const signature = request.headers['X-VideoMeet-Signature'];
    const eventId = request.headers['X-VideoMeet-Event-Id'];
    expect(typeof signature).toBe('string');
    expect(typeof eventId).toBe('string');

    // Recompute over the canonical bytes of the body — must match.
    const canonical = stableStringify(JSON.parse(request.body));
    const expected =
      'sha256=' + createHmac('sha256', signingSecret).update(canonical).digest('hex');
    expect(signature).toBe(expected);

    // Mutate one byte of the body → the recomputed signature fails.
    const mutated = stableStringify({ ...JSON.parse(request.body), tampered: true });
    const mutatedSig =
      'sha256=' + createHmac('sha256', signingSecret).update(mutated).digest('hex');
    expect(mutatedSig).not.toBe(signature);
  });

  it('SC-006: an unsubscribed type enqueues nothing; payloads carry ids ONLY', async () => {
    mock.reset();
    const sub = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/recording',
      eventTypes: ['recording.ready'],
    });
    const subId = sub.body['id'] as string;

    // An UNSUBSCRIBED type → no delivery for this subscription.
    await bus.emit({
      kind: 'webhook',
      type: 'consent.accepted',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'consent_1' },
    });
    const noDelivery = await h.prisma.vmWebhookDelivery.findMany({
      where: { subscriptionId: subId },
    });
    expect(noDelivery.length).toBe(0);

    // The SUBSCRIBED type delivers a minimum-metadata payload (ids only).
    await bus.emit({
      kind: 'webhook',
      type: 'recording.ready',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'rec_1', recordingId: 'rec_1', meetingId: 'mtg_1' },
    });
    const delivery = await h.prisma.vmWebhookDelivery.findFirstOrThrow({
      where: { subscriptionId: subId },
    });
    const payload = delivery.payload as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(
      ['data', 'id', 'occurredAt', 'organizationId', 'type'].sort(),
    );
    const serialized = JSON.stringify(payload).toLowerCase();
    expect(serialized).not.toContain('secret');
    expect(serialized).not.toContain('token');
    expect(serialized).not.toContain('http'); // no media url
  });

  it('AS4/SC-007: a 500 retries with backoff then FAILS (bounded, each attempt logged)', async () => {
    mock.reset();
    mock.setNextResult({ statusCode: 500 });
    const sub = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/flaky',
      eventTypes: ['session.ended'],
    });
    const subId = sub.body['id'] as string;

    await bus.emit({
      kind: 'webhook',
      type: 'session.ended',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'sess_end_1', sessionId: 'sess_end_1' },
    });

    // First sweep → RETRYING + nextAttemptAt backed off + one attempt logged.
    await sweeper.dispatchDue();
    let delivery = await h.prisma.vmWebhookDelivery.findFirstOrThrow({
      where: { subscriptionId: subId },
      include: { attempts: true },
    });
    expect(delivery.status).toBe('RETRYING');
    expect(delivery.attempt).toBe(1);
    expect(delivery.attempts.length).toBe(1);
    expect(delivery.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());

    // Drive past the bound: force each attempt's nextAttemptAt due, sweep until FAILED.
    for (let i = 0; i < 10 && delivery.status !== 'FAILED'; i += 1) {
      await h.prisma.vmWebhookDelivery.update({
        where: { id: delivery.id },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await sweeper.dispatchDue();
      delivery = await h.prisma.vmWebhookDelivery.findFirstOrThrow({
        where: { id: delivery.id },
        include: { attempts: true },
      });
    }
    expect(delivery.status).toBe('FAILED');
    expect(delivery.failedAt).not.toBeNull();
    expect(delivery.attempt).toBe(delivery.maxAttempts);
    expect(delivery.attempts.length).toBe(delivery.maxAttempts);

    const failedEvents = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_delivery_failed',
      targetId: delivery.id,
    });
    expect(failedEvents.length).toBe(1);
  });

  it('AS5/AS6: a 2xx → DELIVERED + audited; replay reuses the same idempotency key', async () => {
    mock.reset();
    mock.setNextResult({ statusCode: 200 });
    const sub = await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/ok',
      eventTypes: ['meeting.created'],
    });
    const subId = sub.body['id'] as string;

    await bus.emit({
      kind: 'webhook',
      type: 'meeting.created',
      organizationId: org.orgId,
      occurredAt: new Date(),
      data: { id: 'mtg_ok_1', meetingId: 'mtg_ok_1' },
    });
    await sweeper.dispatchDue();
    const delivery = await h.prisma.vmWebhookDelivery.findFirstOrThrow({
      where: { subscriptionId: subId, replayOfDeliveryId: null },
    });
    expect(delivery.status).toBe('DELIVERED');
    const succeeded = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_delivery_succeeded',
      targetId: delivery.id,
    });
    expect(succeeded.length).toBe(1);

    // Replay → 202, a NEW delivery with replayOfDeliveryId set + the SAME idempotency key.
    const replay = await replayDelivery(h, org.orgId, org.owner.accessToken, delivery.id);
    expect(replay.status).toBe(202);
    const replayId = replay.body['deliveryId'] as string;
    const replayRow = await h.prisma.vmWebhookDelivery.findUniqueOrThrow({
      where: { id: replayId },
    });
    expect(replayRow.replayOfDeliveryId).toBe(delivery.id);
    expect(replayRow.idempotencyKey).toBe(delivery.idempotencyKey);
    const replayed = await findAuditEvents(h, {
      organizationId: org.orgId,
      action: 'integration.webhook_delivery_replayed',
      targetId: replayId,
    });
    expect(replayed.length).toBe(1);
  });

  it('replay of a nonexistent → 404; the delivery-log read is org-scoped', async () => {
    const missing = await replayDelivery(
      h,
      org.orgId,
      org.owner.accessToken,
      '00000000-0000-0000-0000-000000000000',
    );
    expect(missing.status).toBe(404);

    const log = await listDeliveries(h, org.orgId, org.owner.accessToken);
    expect(log.status).toBe(200);
    expect(Array.isArray(log.body['items'])).toBe(true);

    // A cross-org delivery id is 404 (the detail read is tenant-scoped).
    const orgB = await createOrgWithOwner(h);
    const anyDelivery = await h.prisma.vmWebhookDelivery.findFirst({
      where: { organizationId: org.orgId },
    });
    if (anyDelivery !== null) {
      const cross = await getDelivery(h, orgB.orgId, orgB.owner.accessToken, anyDelivery.id);
      expect(cross.status).toBe(404);
    }
  });
});
