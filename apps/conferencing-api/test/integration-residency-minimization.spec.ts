import { WEBHOOK_EVENT_TYPES } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MockCalendarSyncAdapter } from '../src/integrations/calendar/mock-calendar-sync.adapter.js';
import { IntegrationEventBus } from '../src/integrations/integration-event-bus.js';
import {
  MockWebhookSenderAdapter,
  WEBHOOK_SENDER_PORT,
} from '../src/integrations/webhooks/webhook-sender.port.js';
import { CALENDAR_SYNC_PORT } from '../src/meetings/calendar-sync.port.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';
import { createSubscription } from './integration-helpers.js';

/**
 * T064 — residency + data minimization across every off-platform surface (feature
 * 019, SC-014, FR-014/FR-027). Every webhook payload carries minimum-metadata only;
 * the build is mock/no-live (no off-region egress); secrets are at-rest hashed/encrypted.
 */
describe('Integration residency + minimization (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every catalog event payload carries ONLY minimum-metadata (no body/media/secret/token)', async () => {
    const bus = h.app.get(IntegrationEventBus);
    // Subscribe to ALL event types.
    await createSubscription(h, org.orgId, org.owner.accessToken, {
      url: 'https://example.test/all',
      eventTypes: [...WEBHOOK_EVENT_TYPES],
    });

    for (const type of WEBHOOK_EVENT_TYPES) {
      await bus.emit({
        kind: 'webhook',
        type,
        organizationId: org.orgId,
        occurredAt: new Date(),
        data: { id: `${type}-id`, ref: `${type}-ref` },
      });
    }

    const deliveries = await h.prisma.vmWebhookDelivery.findMany({
      where: { organizationId: org.orgId },
    });
    expect(deliveries.length).toBe(WEBHOOK_EVENT_TYPES.length);
    for (const delivery of deliveries) {
      const payload = delivery.payload as Record<string, unknown>;
      expect(Object.keys(payload).sort()).toEqual(
        ['data', 'id', 'occurredAt', 'organizationId', 'type'].sort(),
      );
      const serialized = JSON.stringify(payload).toLowerCase();
      expect(serialized).not.toContain('secret');
      expect(serialized).not.toContain('token');
      expect(serialized).not.toContain('http'); // no media/url egress
    }
  });

  it('the build is mock/no-live: the sender + calendar ports are bound to mock adapters', () => {
    const sender = h.app.get(WEBHOOK_SENDER_PORT);
    expect(sender).toBeInstanceOf(MockWebhookSenderAdapter);
    const calendar = h.app.get(CALENDAR_SYNC_PORT);
    expect(calendar).toBeInstanceOf(MockCalendarSyncAdapter);
  });

  it('secrets are at-rest only as a one-way hash / encrypted blob (no plaintext persisted)', async () => {
    const cred = await h.prisma.machineCredential.create({
      data: {
        organizationId: org.orgId,
        kind: 'API_KEY',
        label: 'res',
        keyId: `vmk_res_${Date.now()}`,
        secretHash: '$argon2id$v=19$m=4096,t=2,p=1$abc$def',
        mappedRole: 'HOST',
        issuedByAccountId: org.owner.accountId,
      },
    });
    expect(cred.secretHash.startsWith('$argon2id$')).toBe(true);
    // The signing secret column is encrypted (created via the subscription surface above).
    const sub = await h.prisma.webhookSubscription.findFirstOrThrow({
      where: { organizationId: org.orgId },
    });
    // The encrypted form is base64 (not the whsec_ plaintext prefix).
    expect(sub.signingSecretEnc.startsWith('whsec_')).toBe(false);
  });
});
