import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { ProductAccountLinkService } from '../../identity/application/product-account-link.service';
import { ProviderResolverRegistry } from '../../identity/application/provider-resolver.registry';
import { createWorkspaceAccountResolver } from './workspace-account-resolver';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('workspace (NovaFlow) account resolver + linking (workstream A)', () => {
  const db = createTestClient();
  let pool: Pool;
  let svc: ProductAccountLinkService;

  beforeAll(() => {
    pool = createPool(process.env.TEST_DATABASE_URL!);
    const registry = new ProviderResolverRegistry();
    registry.register('workspace', createWorkspaceAccountResolver(pool));
    svc = new ProductAccountLinkService(registry);
  });
  beforeEach(() => resetDatabase(db));
  afterAll(async () => {
    await db.$disconnect();
    await pool.end();
  });

  // novaflow.accounts isn't in the LMS truncate set; seed with unique id+email so rows never collide.
  const seedNova = async (email: string): Promise<string> => {
    const id = randomUUID();
    await pool.query(`INSERT INTO novaflow.accounts(id, email, display_name) VALUES ($1, $2, $3)`, [id, email, email]);
    return id;
  };
  const seedTenant = (slug: string) => db.tenant.create({ data: { slug, name: slug } });
  const seedAccount = (tenantId: string, email: string) => db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
  const principal = (accountId: string, tenantId: string): Principal => ({ accountId, tenantId, role: 'learner' });
  const email = () => `${randomUUID()}@x.io`;

  it('resolves a NovaFlow account by id and by email; null for missing or non-uuid ids (never a 500)', async () => {
    const resolve = createWorkspaceAccountResolver(pool);
    const e = email();
    const id = await seedNova(e);
    expect(await resolve.byId(id)).toEqual({ email: e });
    expect(await resolve.byId(randomUUID())).toBeNull(); // valid uuid, no such account
    expect(await resolve.byId('not-a-uuid')).toBeNull(); // malformed — guarded, no cast error
    expect(await resolve.byEmail(e.toUpperCase())).toEqual({ id }); // case-insensitive
    expect(await resolve.byEmail(`${randomUUID()}@x.io`)).toBeNull();
  });

  it('links a NovaFlow account to a Lumen account by matching email', async () => {
    const e = email();
    const t = await seedTenant(`ws-${randomUUID()}`);
    const acct = await seedAccount(t.id, e);
    const novaId = await seedNova(e);
    const link = await svc.link(principal(acct.id, t.id), 'workspace', novaId);
    expect(link.provider).toBe('workspace');
    expect(link.providerAccountId).toBe(novaId);
  });
});
