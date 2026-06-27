import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { ProductAccountLinkService } from './product-account-link.service';
import { ProviderResolverRegistry } from './provider-resolver.registry';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

describe.skipIf(!hasTestDb)('ProductAccountLinkService (integration, workstream A)', () => {
  const db = createTestClient();
  const svc = (() => {
    const s = new ProductAccountLinkService(new ProviderResolverRegistry());
    s.registerBuiltins(); // wires the conferencing (VmAccount) resolver
    return s;
  })();

  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const seedTenant = (slug: string) => db.tenant.create({ data: { slug, name: slug } });
  const seedAccount = (tenantId: string, email: string) =>
    db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
  const seedVm = (email: string) => db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });
  const principal = (accountId: string, tenantId: string): Principal => ({ accountId, tenantId, role: 'learner' });
  // Unique emails so leaked vm_account rows from other suites (vm_account isn't in the LMS truncate set) never collide.
  const email = () => `${randomUUID()}@x.io`;

  it('links a VideoMeet account by matching email, lists it, then unlinks', async () => {
    const t = await seedTenant(`acme-${randomUUID()}`);
    const e = email();
    const acct = await seedAccount(t.id, e);
    const vm = await seedVm(e);
    const p = principal(acct.id, t.id);

    const link = await svc.link(p, 'conferencing', vm.id);
    expect(link.provider).toBe('conferencing');
    expect(link.providerAccountId).toBe(vm.id);

    expect(await svc.list(p)).toHaveLength(1);
    await svc.unlink(p, 'conferencing');
    expect(await svc.list(p)).toHaveLength(0);
  });

  it('auto-link connects a same-email VideoMeet account in one call; reports the per-product outcome', async () => {
    const e = email();
    const t = await seedTenant(`auto-${randomUUID()}`);
    const acct = await seedAccount(t.id, e);
    await seedVm(e); // same email → should auto-link
    const p = principal(acct.id, t.id);

    const res = await svc.autoLinkForCaller(p);
    expect(res.linked).toContain('conferencing');
    expect(await svc.list(p)).toHaveLength(1);
  });

  it('auto-link skips a product with no same-email account (links nothing, no error)', async () => {
    const t = await seedTenant(`auto2-${randomUUID()}`);
    const acct = await seedAccount(t.id, email()); // no VmAccount with this email
    const res = await svc.autoLinkForCaller(principal(acct.id, t.id));
    expect(res.linked).toHaveLength(0);
    expect(res.skipped).toContain('conferencing');
  });

  it('accessibleProducts + resolveLinkedAccount reflect the caller\'s links', async () => {
    const e = email();
    const t = await seedTenant(`acc-${randomUUID()}`);
    const acct = await seedAccount(t.id, e);
    const vm = await seedVm(e);
    const p = principal(acct.id, t.id);

    expect(await svc.accessibleProducts(p)).toEqual({ conferencing: false, workspace: false });
    expect(await svc.resolveLinkedAccount(p, 'conferencing')).toBeNull();

    await svc.link(p, 'conferencing', vm.id);
    expect(await svc.accessibleProducts(p)).toEqual({ conferencing: true, workspace: false });
    expect(await svc.resolveLinkedAccount(p, 'conferencing')).toBe(vm.id);
  });

  it('a known but not-yet-wired product (workspace) is a typed validation error, never a 500', async () => {
    const t = await seedTenant(`beta-${randomUUID()}`);
    const acct = await seedAccount(t.id, email());
    await expect(svc.link(principal(acct.id, t.id), 'workspace', 'whatever')).rejects.toThrow(/not available/i);
  });

  it('a missing product account is a typed not-found, never a 500', async () => {
    const t = await seedTenant(`gamma-${randomUUID()}`);
    const acct = await seedAccount(t.id, email());
    await expect(svc.link(principal(acct.id, t.id), 'conferencing', '00000000-0000-0000-0000-000000000000')).rejects.toThrow();
    expect(await db.productAccountLink.count()).toBe(0);
  });
});
