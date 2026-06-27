import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/database';
import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecordPort } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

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
import { ConferencingAccountLinker } from './conferencing-account-linker';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 091 safety invariants for the conferencing→identity provisioning linker. When a VideoMeet account is
 * created, it gets a same-tenant canonical LMS account + link (tenant from the org, or the bootstrap
 * fallback). The linker is BEST-EFFORT: with no provisioner registered it is a silent no-op (never throws).
 */
const noAudit: AuditRecordPort = { record: async () => {} };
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

// Mirror IdentityModule.onModuleInit's provisioner registration (null tenant → bootstrap).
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

describe.skipIf(!hasTestDb)('INVARIANT conferencing-account-linker (091)', () => {
  const db = createTestClient();
  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const links = () => {
    const s = new ProductAccountLinkService(new ProviderResolverRegistry(), makeAuth());
    s.registerBuiltins();
    return s;
  };
  const vmAccount = (email: string) => db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });

  it('LINKED: a conferencing account gets a same-tenant LMS account + link (org tenant)', async () => {
    const linker = new ConferencingAccountLinker(makeFilledRegistry(links()), db as unknown as PrismaClient);
    const tenant = await db.tenant.create({ data: { slug: randomUUID(), name: 'T' } });
    const org = await db.organization.create({ data: { name: 'O', createdByAccountId: randomUUID(), tenantId: tenant.id } });
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    await linker.link({ email, accountId: vm.id, organizationId: org.id });
    const link = await db.productAccountLink.findFirst({ where: { provider: 'conferencing', providerAccountId: vm.id } });
    expect(link?.tenantId).toBe(tenant.id);
    const acct = await db.account.findFirst({ where: { id: link!.accountId } });
    expect(acct?.tenantId).toBe(tenant.id);
    expect(acct?.email).toBe(email);
  });

  it('BOOTSTRAP: a null org tenant falls back to the bootstrap tenant', async () => {
    const linker = new ConferencingAccountLinker(makeFilledRegistry(links()), db as unknown as PrismaClient);
    const org = await db.organization.create({ data: { name: 'O', createdByAccountId: randomUUID() } });
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    await linker.link({ email, accountId: vm.id, organizationId: org.id });
    const link = await db.productAccountLink.findFirst({ where: { provider: 'conferencing', providerAccountId: vm.id } });
    expect(link?.tenantId).toBe(BOOTSTRAP_TENANT_ID);
  });

  it('BEST-EFFORT: with no provisioner registered, link() is a silent no-op (never throws)', async () => {
    const linker = new ConferencingAccountLinker(new ProductProvisionerRegistry(), db as unknown as PrismaClient);
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    await expect(linker.link({ email, accountId: vm.id })).resolves.toBeUndefined();
    expect(await db.productAccountLink.count({ where: { providerAccountId: vm.id } })).toBe(0);
  });
});
