import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { IdentityProviderConfig } from './domain/identity-provider-config';
import { PrismaFederationRepository } from './infrastructure/prisma-federation.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const now = new Date('2026-06-20T12:00:00Z');

const makeProvider = (tenantId: string, id = randomUUID()) => {
  const p = IdentityProviderConfig.configure({
    id,
    tenantId,
    kind: 'oidc',
    displayName: 'Acme SSO',
    configCiphertext: Buffer.from('sealed-blob'),
    occurredAt: now,
  });
  p.enable(now);
  return p;
};

describe.skipIf(!hasTestDb)('PrismaFederationRepository (integration)', () => {
  const db = createTestClient();
  const repo = new PrismaFederationRepository();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('creates and finds a provider; soft-delete hides it; secrets are not in the list shape', async () => {
    const tenantId = randomUUID();
    const p = makeProvider(tenantId);
    await repo.createProvider(p);
    const found = await repo.findProvider(tenantId, p.id);
    expect(found).not.toBeNull();
    const list = await repo.listProviders(tenantId);
    expect(list).toHaveLength(1);
    expect(Object.keys(list[0]!)).not.toContain('configCiphertext'); // FR-017

    found!.softDelete(now);
    await repo.saveProvider(found!);
    expect(await repo.findProvider(tenantId, p.id)).toBeNull();
    expect(await repo.listProviders(tenantId)).toHaveLength(0);
  });

  it('a provider is never visible cross-tenant (Art. IV / SC-006)', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    const p = makeProvider(t1);
    await repo.createProvider(p);
    expect(await repo.findProvider(t2, p.id)).toBeNull();
    expect(await repo.listProviders(t2)).toHaveLength(0);
  });

  it('a single-use flow is claimed once; a replayed claim finds it consumed', async () => {
    const tenantId = randomUUID();
    const providerId = randomUUID();
    const flowId = randomUUID();
    const state = randomUUID();
    await repo.createFlow({
      id: flowId,
      tenantId,
      providerId,
      state,
      nonce: 'n',
      pkceVerifier: 'v',
      expiresAt: new Date(now.getTime() + 60_000),
    });
    const first = await repo.claimFlow(tenantId, state, now);
    expect(first).not.toBeNull();
    const second = await repo.claimFlow(tenantId, state, now);
    expect(second).toBeNull(); // replay finds it consumed
  });

  it('an expired flow is not claimable and is swept', async () => {
    const tenantId = randomUUID();
    const state = randomUUID();
    await repo.createFlow({
      id: randomUUID(),
      tenantId,
      providerId: randomUUID(),
      state,
      nonce: null,
      pkceVerifier: null,
      expiresAt: new Date(now.getTime() - 1000),
    });
    expect(await repo.claimFlow(tenantId, state, now)).toBeNull();
    const swept = await repo.deleteExpiredFlows(now);
    expect(swept).toBeGreaterThanOrEqual(1);
  });

  it('links are no-duplicate per (tenant, provider, subject) and emit IdentityLinked in-tx', async () => {
    const tenantId = randomUUID();
    const providerId = randomUUID();
    const accountId = randomUUID();
    const subject = 'sub-1';
    const ev = {
      name: 'IdentityLinked',
      tenantId,
      payload: { accountId, providerId },
      occurredAt: now,
    };
    await repo.createLink({
      id: randomUUID(),
      tenantId,
      accountId,
      providerId,
      externalSubject: subject,
      linkedAt: now,
      event: ev,
    });
    // A second create with the same subject is a no-op (no duplicate, no throw).
    await repo.createLink({
      id: randomUUID(),
      tenantId,
      accountId,
      providerId,
      externalSubject: subject,
      linkedAt: now,
      event: ev,
    });
    const found = await repo.findLink(tenantId, providerId, subject);
    expect(found?.accountId).toBe(accountId);
    const outbox = await db.outboxEvent.findMany({ where: { eventType: 'IdentityLinked' } });
    expect(outbox.length).toBeGreaterThanOrEqual(1);
    // cross-tenant lookup resolves nothing
    expect(await repo.findLink(randomUUID(), providerId, subject)).toBeNull();
  });

  it('accountHasPassword reflects whether the account has a usable local password', async () => {
    const tenantId = randomUUID();
    const withPw = randomUUID();
    const noPw = randomUUID();
    await db.account.createMany({
      data: [
        {
          id: withPw,
          tenantId,
          email: `a-${withPw}@x.io`,
          passwordHash: 'argon$hash',
          role: 'learner',
          status: 'active',
          emailVerified: true,
        },
        {
          id: noPw,
          tenantId,
          email: `b-${noPw}@x.io`,
          passwordHash: '',
          role: 'learner',
          status: 'active',
          emailVerified: true,
        },
      ],
    });
    expect(await repo.accountHasPassword(tenantId, withPw)).toBe(true);
    expect(await repo.accountHasPassword(tenantId, noPw)).toBe(false);
  });
});
