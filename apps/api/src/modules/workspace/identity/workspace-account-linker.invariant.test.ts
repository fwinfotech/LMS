import { randomUUID } from 'node:crypto';

import { createTestClient, resetDatabase } from '@repo/database/testing';
import { createPool, type Pool } from '@repo/novaflow-database';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { AppConfigService } from '../../../config/app-config.service';
import { AuthService } from '../../auth/application/auth.service';
import { PolicyService } from '../../auth/application/policy.service';
import { ArgonHasher } from '../../auth/infrastructure/argon-hasher';
import { JwtTokenService } from '../../auth/infrastructure/jwt-token.service';
import {
  PrismaAccountRepository,
  PrismaChallengeRepository,
  PrismaSessionRepository,
} from '../../auth/infrastructure/prisma-auth.repository';
import { ProductAccountLinkService } from '../../identity/application/product-account-link.service';
import { ProviderResolverRegistry } from '../../identity/application/provider-resolver.registry';
import { BOOTSTRAP_TENANT_ID, type ProductProvisioner, ProductProvisionerRegistry } from '../../identity/product-provisioner.registry';
import { WorkspaceAccountLinker } from './workspace-account-linker';
import { createWorkspaceAccountResolver } from './workspace-account-resolver';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 092 safety invariants for the workspace→identity provisioning linker (symmetric to 091). A NovaFlow
 * account gets a same-tenant canonical LMS account + link (tenant from the workspace, or bootstrap), and the
 * linker is BEST-EFFORT (no provisioner registered → silent no-op).
 */
const noAudit: AuditRecordPort = { record: async () => {} };
const hasDb = !!process.env.TEST_DATABASE_URL;

describe.skipIf(!hasDb)('INVARIANT workspace-account-linker (092)', () => {
  let pool: Pool;
  const db = createTestClient();

  beforeAll(() => {
    pool = createPool(process.env.TEST_DATABASE_URL!);
  });
  beforeEach(() => resetDatabase(db));
  afterAll(async () => {
    await pool.end();
    await db.$disconnect();
  });

  const makeAuth = () =>
    new AuthService(
      new PrismaAccountRepository(),
      new PrismaSessionRepository(),
      new PrismaChallengeRepository(),
      new ArgonHasher(),
      new JwtTokenService({
        jwtAccessSecret: 'test-access-secret-0123456789',
        jwtRefreshSecret: 'test-refresh-secret-0123456789',
      } as unknown as AppConfigService),
      { uuid: () => randomUUID() },
      { now: () => new Date() },
      noAudit,
      new PolicyService(),
    );

  const makeLinks = () => {
    const registry = new ProviderResolverRegistry();
    registry.register('workspace', createWorkspaceAccountResolver(pool));
    return new ProductAccountLinkService(registry, makeAuth());
  };

  const makeFilledRegistry = (links: ProductAccountLinkService) => {
    const r = new ProductProvisionerRegistry();
    const impl: ProductProvisioner = {
      ensureLinkedProductAccount: async (p) => {
        const tenantId = p.tenantId ?? (await links.ensureBootstrapTenant());
        return links.ensureLinkedProductAccount({ tenantId, email: p.email, provider: p.provider, providerAccountId: p.providerAccountId });
      },
    };
    r.register(impl);
    return r;
  };

  const novaAccount = async (email: string) =>
    (await pool.query<{ id: string }>(`INSERT INTO novaflow.accounts (email, display_name) VALUES ($1, $2) RETURNING id`, [email, email])).rows[0]!.id;
  const workspace = async (tenantId?: string) =>
    (
      await pool.query<{ id: string }>(
        tenantId ? `INSERT INTO novaflow.workspaces (name, tenant_id) VALUES ('W', $1) RETURNING id` : `INSERT INTO novaflow.workspaces (name) VALUES ('W') RETURNING id`,
        tenantId ? [tenantId] : [],
      )
    ).rows[0]!.id;

  it('LINKED: a novaflow account gets a same-tenant LMS account + link (workspace tenant)', async () => {
    const linker = new WorkspaceAccountLinker(makeFilledRegistry(makeLinks()), pool);
    const tenant = await db.tenant.create({ data: { slug: randomUUID(), name: 'T' } });
    const wsId = await workspace(tenant.id);
    const email = `${randomUUID()}@x.io`;
    const accId = await novaAccount(email);
    await linker.link({ email, accountId: accId, workspaceId: wsId });
    const link = await db.productAccountLink.findFirst({ where: { provider: 'workspace', providerAccountId: accId } });
    expect(link?.tenantId).toBe(tenant.id);
    const acct = await db.account.findFirst({ where: { id: link!.accountId } });
    expect(acct?.tenantId).toBe(tenant.id);
    expect(acct?.email).toBe(email);
  });

  it('BOOTSTRAP: a null workspace tenant falls back to the bootstrap tenant', async () => {
    const linker = new WorkspaceAccountLinker(makeFilledRegistry(makeLinks()), pool);
    const wsId = await workspace();
    const email = `${randomUUID()}@x.io`;
    const accId = await novaAccount(email);
    await linker.link({ email, accountId: accId, workspaceId: wsId });
    const link = await db.productAccountLink.findFirst({ where: { provider: 'workspace', providerAccountId: accId } });
    expect(link?.tenantId).toBe(BOOTSTRAP_TENANT_ID);
  });

  it('BEST-EFFORT: with no provisioner registered, link() is a silent no-op (never throws)', async () => {
    const linker = new WorkspaceAccountLinker(new ProductProvisionerRegistry(), pool);
    const email = `${randomUUID()}@x.io`;
    const accId = await novaAccount(email);
    await expect(linker.link({ email, accountId: accId })).resolves.toBeUndefined();
    expect(await db.productAccountLink.count({ where: { providerAccountId: accId } })).toBe(0);
  });
});
