import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import type { CredentialVerifierPort, OutboundHttpPort } from './domain/ports';
import { IntegrationsService } from './integrations.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const stubVerifier: CredentialVerifierPort = { verify: async () => ({ verified: false }) };

class FakeHttp implements OutboundHttpPort {
  status = 200;
  calls = 0;
  async post(): Promise<{ status: number }> {
    this.calls++;
    return { status: this.status };
  }
}

describe.skipIf(!hasTestDb)('IntegrationsService (028)', () => {
  const db = createTestClient();
  const clock = {
    current: new Date('2026-06-14T00:00:00.000Z'),
    now() {
      return this.current;
    },
  };
  const http = new FakeHttp();
  const svc = new IntegrationsService(new PolicyService(), clock, http, stubVerifier);
  const admin: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };

  beforeEach(async () => {
    await resetDatabase(db);
    http.status = 200;
    http.calls = 0;
    clock.current = new Date('2026-06-14T00:00:00.000Z');
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('publishes a signed delivery to subscribed endpoints and delivers it', async () => {
    const ep = await svc.registerEndpoint(admin, {
      url: 'https://x.test/hook',
      eventTypes: ['course.published'],
    });
    expect(ep.secret).toMatch(/^[0-9a-f]{48}$/);

    const enqueued = await svc.publish(admin.tenantId, 'course.published', { courseId: 'c1' });
    expect(enqueued).toBe(1);

    const out = await svc.deliverDue();
    expect(out).toMatchObject({ delivered: 1, retried: 0, dead: 0 });
    const row = await db.webhookDelivery.findFirst({ where: { tenantId: admin.tenantId } });
    expect(row?.status).toBe('delivered');
  });

  it('does not enqueue for an event no endpoint subscribes to', async () => {
    await svc.registerEndpoint(admin, {
      url: 'https://x.test/hook',
      eventTypes: ['course.published'],
    });
    expect(await svc.publish(admin.tenantId, 'grade.calculated', {})).toBe(0);
  });

  it('retries on failure with backoff, then dead-letters after the max attempts', async () => {
    await svc.registerEndpoint(admin, { url: 'https://x.test/hook', eventTypes: ['e'] });
    await svc.publish(admin.tenantId, 'e', {});
    http.status = 500;

    let dead = false;
    for (let i = 0; i < 6 && !dead; i++) {
      const out = await svc.deliverDue();
      dead = out.dead > 0;
      clock.current = new Date(clock.current.getTime() + 7 * 60 * 60 * 1000); // jump past any backoff
    }
    const row = await db.webhookDelivery.findFirst({ where: { tenantId: admin.tenantId } });
    expect(row?.status).toBe('dead');
    expect(row?.attempts).toBe(5);
    expect(row?.lastError).toContain('500');
  });

  it('inbound: first receipt is accepted, a redelivery is an idempotent duplicate', async () => {
    const body = JSON.stringify({ ok: true });
    const ts = Math.floor(clock.current.getTime() / 1000);
    const { signPayload } = await import('./domain/signature');
    const signature = signPayload('dev-inbound-secret', ts, body);
    const first = await svc.receiveInbound({
      source: 'razorpay',
      externalId: 'evt_1',
      eventType: 'paid',
      timestamp: ts,
      body,
      signature,
    });
    const second = await svc.receiveInbound({
      source: 'razorpay',
      externalId: 'evt_1',
      eventType: 'paid',
      timestamp: ts,
      body,
      signature,
    });
    expect(first).toEqual({ accepted: true, duplicate: false });
    expect(second).toEqual({ accepted: true, duplicate: true });
    expect(await db.inboundWebhookEvent.count()).toBe(1);
  });

  it('api key: create returns plaintext once; verify works; revoke disables it', async () => {
    const created = await svc.createApiKey(admin, { name: 'ci', scopes: ['read'] });
    expect(created.plaintext.startsWith(`${created.prefix}.`)).toBe(true);

    const ok = await svc.verifyApiKey(created.plaintext);
    expect(ok).toMatchObject({ tenantId: admin.tenantId, scopes: ['read'] });

    await svc.revokeApiKey(admin, created.id);
    expect(await svc.verifyApiKey(created.plaintext)).toBeNull();
  });
});
