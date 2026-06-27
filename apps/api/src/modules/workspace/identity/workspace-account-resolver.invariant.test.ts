import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import { ConflictError, ForbiddenError } from '@repo/shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { ProductAccountLinkService } from '../../identity/application/product-account-link.service';
import { ProviderResolverRegistry } from '../../identity/application/provider-resolver.registry';
import { createWorkspaceAccountResolver } from './workspace-account-resolver';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * The cross-product safety invariants hold for the NovaFlow (`workspace`) provider too — proving the
 * email-match gate and no-hijack constraint apply uniformly regardless of which product the linked
 * account lives in (integration workstream A).
 */
describe.skipIf(!hasTestDb)('INVARIANT workspace-account-link (NovaFlow)', () => {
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

  const seedNova = async (email: string): Promise<string> => {
    const id = randomUUID();
    await pool.query(`INSERT INTO novaflow.accounts(id, email, display_name) VALUES ($1, $2, $3)`, [id, email, email]);
    return id;
  };
  const seedTenant = (slug: string) => db.tenant.create({ data: { slug, name: slug } });
  const seedAccount = (tenantId: string, email: string) => db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
  const principal = (accountId: string, tenantId: string): Principal => ({ accountId, tenantId, role: 'learner' });
  const email = () => `${randomUUID()}@x.io`;

  it('EMAIL-MATCH: cannot link a NovaFlow account whose email differs from your account (403, no row)', async () => {
    const t = await seedTenant(`wsm-${randomUUID()}`);
    const acct = await seedAccount(t.id, email());
    const novaId = await seedNova(email()); // different email
    await expect(svc.link(principal(acct.id, t.id), 'workspace', novaId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.productAccountLink.count()).toBe(0);
  });

  it('NO-HIJACK: a NovaFlow account linked to one Lumen account cannot be relinked by another', async () => {
    const dup = email();
    const t1 = await seedTenant(`wso1-${randomUUID()}`);
    const a1 = await seedAccount(t1.id, dup);
    const t2 = await seedTenant(`wso2-${randomUUID()}`);
    const a2 = await seedAccount(t2.id, dup);
    const novaId = await seedNova(dup);

    await svc.link(principal(a1.id, t1.id), 'workspace', novaId);
    await expect(svc.link(principal(a2.id, t2.id), 'workspace', novaId)).rejects.toBeInstanceOf(ConflictError);
    const all = await db.productAccountLink.findMany();
    expect(all).toHaveLength(1);
    expect(all[0]!.accountId).toBe(a1.id);
  });
});
