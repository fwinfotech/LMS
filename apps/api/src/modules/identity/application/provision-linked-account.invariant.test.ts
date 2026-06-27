import { randomUUID } from 'node:crypto';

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
import { ProductAccountLinkService } from './product-account-link.service';
import { ProviderResolverRegistry } from './provider-resolver.registry';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * 090 safety invariants for the cross-product provisioning seam (`ensureLinkedProductAccount`). A product
 * account being created always gets a same-tenant canonical LMS account + link — find-or-create, so it is
 * idempotent + tenant-scoped, and the provisioned LMS account is passwordless (auth only via the LMS token).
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

describe.skipIf(!hasTestDb)('INVARIANT provision-linked-account (090 conferencing)', () => {
  const db = createTestClient();
  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const makeSvc = () => {
    const s = new ProductAccountLinkService(new ProviderResolverRegistry(), makeAuth());
    s.registerBuiltins();
    return s;
  };
  const vmAccount = (email: string) => db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });

  it('PROVISION-AND-LINK: creates a tenant-scoped, email-verified LMS account + a conferencing link', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    const { lmsAccountId } = await svc.ensureLinkedProductAccount({ tenantId, email, provider: 'conferencing', providerAccountId: vm.id });
    const acct = await db.account.findFirst({ where: { id: lmsAccountId } });
    expect(acct?.tenantId).toBe(tenantId);
    expect(acct?.email).toBe(email);
    expect(acct?.emailVerified).toBe(true);
    const link = await db.productAccountLink.findFirst({ where: { accountId: lmsAccountId, provider: 'conferencing', providerAccountId: vm.id } });
    expect(link).not.toBeNull();
  });

  it('IDEMPOTENT: re-provisioning reuses the same LMS account and never duplicates the link', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    const a = await svc.ensureLinkedProductAccount({ tenantId, email, provider: 'conferencing', providerAccountId: vm.id });
    const b = await svc.ensureLinkedProductAccount({ tenantId, email, provider: 'conferencing', providerAccountId: vm.id });
    expect(b.lmsAccountId).toBe(a.lmsAccountId);
    expect(await db.productAccountLink.count({ where: { accountId: a.lmsAccountId, provider: 'conferencing' } })).toBe(1);
    expect(await db.account.count({ where: { tenantId, email } })).toBe(1);
  });

  it('PASSWORDLESS: the provisioned LMS account cannot be password-logged-in', async () => {
    const svc = makeSvc();
    const tenantId = randomUUID();
    const email = `${randomUUID()}@x.io`;
    const vm = await vmAccount(email);
    await svc.ensureLinkedProductAccount({ tenantId, email, provider: 'conferencing', providerAccountId: vm.id });
    await expect(makeAuth().login(tenantId, email, 'any-guess-9password', null, null)).rejects.toThrow();
  });

  it('TENANT-SCOPED: provisioning the same email in two tenants yields two distinct LMS accounts', async () => {
    const auth = makeAuth();
    const email = `${randomUUID()}@x.io`;
    const id1 = await auth.provisionAccount(randomUUID(), email);
    const id2 = await auth.provisionAccount(randomUUID(), email);
    expect(id1).not.toBe(id2);
  });
});
