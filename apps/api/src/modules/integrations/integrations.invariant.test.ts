import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { type Clock, ForbiddenError, UnauthorizedError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import type { CredentialVerifierPort, OutboundHttpPort } from './domain/ports';
import { signPayload } from './domain/signature';
import { IntegrationsService } from './integrations.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-14T00:00:00.000Z');
const clock: Clock = { now: () => NOW };
const noHttp: OutboundHttpPort = { post: async () => ({ status: 200 }) };
const stubVerifier: CredentialVerifierPort = { verify: async () => ({ verified: false }) };

describe.skipIf(!hasTestDb)('integrations security invariants (Art. V/XVIII/IV)', () => {
  const db = createTestClient();
  const svc = new IntegrationsService(new PolicyService(), clock, noHttp, stubVerifier);
  const tsNow = Math.floor(NOW.getTime() / 1000);
  const adminA: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };
  const adminB: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('FORGERY: an inbound webhook with a bad signature is rejected (not recorded)', async () => {
    const body = JSON.stringify({ x: 1 });
    await expect(
      svc.receiveInbound({
        source: 's',
        externalId: 'e1',
        eventType: 't',
        timestamp: tsNow,
        body,
        signature: 'bad',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(await db.inboundWebhookEvent.count()).toBe(0);
  });

  it('REPLAY: a correctly-signed but stale inbound webhook is rejected', async () => {
    const body = JSON.stringify({ x: 1 });
    const staleTs = tsNow - 10_000;
    const signature = signPayload('dev-inbound-secret', staleTs, body);
    await expect(
      svc.receiveInbound({
        source: 's',
        externalId: 'e1',
        eventType: 't',
        timestamp: staleTs,
        body,
        signature,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(await db.inboundWebhookEvent.count()).toBe(0);
  });

  it('NO-PLAINTEXT: an API key is persisted only as a hash, never as its plaintext', async () => {
    const created = await svc.createApiKey(adminA, { name: 'k' });
    const row = await db.apiKey.findUnique({ where: { id: created.id } });
    expect(row?.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.keyHash).not.toBe(created.plaintext);
    // the stored row holds nothing equal to the secret
    expect(JSON.stringify(row)).not.toContain(created.plaintext);
  });

  it('TENANT-ISOLATED: an admin cannot see or delete another org’s webhook endpoint', async () => {
    const ep = await svc.registerEndpoint(adminA, { url: 'https://a.test/h', eventTypes: ['e'] });
    expect(await svc.listEndpoints(adminB)).toEqual([]);

    await svc.deleteEndpoint(adminB, ep.id); // cross-tenant delete must be a no-op
    const still = await db.webhookEndpoint.findUnique({ where: { id: ep.id } });
    expect(still?.active).toBe(true);
    expect(still?.deletedAt).toBeNull();
  });

  it('AUTHZ: a learner cannot manage integrations', async () => {
    const learner: Principal = {
      accountId: randomUUID(),
      tenantId: adminA.tenantId,
      role: 'learner',
    };
    await expect(svc.createApiKey(learner, { name: 'x' })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      svc.registerEndpoint(learner, { url: 'https://x.test', eventTypes: [] }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
