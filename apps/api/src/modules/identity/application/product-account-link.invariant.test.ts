import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { ConflictError, ForbiddenError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { ProductAccountLinkService } from './product-account-link.service';
import { ProviderResolverRegistry } from './provider-resolver.registry';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

/**
 * Safety invariants for cross-product identity linking (integration workstream A). These are the
 * morning-review trust anchors: a link can never grab a product account that isn't yours (EMAIL-MATCH),
 * never steal one already linked elsewhere (NO-HIJACK), never duplicate (EXACTLY-ONCE), and never leak
 * across tenants (TENANT-ISOLATED).
 */
describe.skipIf(!hasTestDb)('INVARIANT product-account-link', () => {
  const db = createTestClient();
  const svc = (() => {
    const s = new ProductAccountLinkService(new ProviderResolverRegistry());
    s.registerBuiltins();
    return s;
  })();

  beforeEach(() => resetDatabase(db));
  afterAll(() => db.$disconnect());

  const seedTenant = (slug: string) => db.tenant.create({ data: { slug, name: slug } });
  const seedAccount = (tenantId: string, email: string) => db.account.create({ data: { tenantId, email, passwordHash: 'x' } });
  const seedVm = (email: string) => db.vmAccount.create({ data: { email, displayName: email, passwordHash: 'x' } });
  const principal = (accountId: string, tenantId: string): Principal => ({ accountId, tenantId, role: 'learner' });
  // Unique emails/slugs: vm_account isn't in the LMS truncate set, so fixed emails could collide with leaked rows.
  const email = () => `${randomUUID()}@x.io`;
  const slug = (p: string) => `${p}-${randomUUID()}`;

  it('EMAIL-MATCH: cannot link a product account whose email differs from your account (403, no row)', async () => {
    const t = await seedTenant(slug('m1'));
    const acct = await seedAccount(t.id, email());
    const vm = await seedVm(email()); // a different email
    await expect(svc.link(principal(acct.id, t.id), 'conferencing', vm.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.productAccountLink.count()).toBe(0);
  });

  it('EXACTLY-ONCE: linking the same pair twice yields exactly one row (idempotent)', async () => {
    const t = await seedTenant(slug('m2'));
    const e = email();
    const acct = await seedAccount(t.id, e);
    const vm = await seedVm(e);
    const p = principal(acct.id, t.id);
    const first = await svc.link(p, 'conferencing', vm.id);
    const second = await svc.link(p, 'conferencing', vm.id);
    expect(second.id).toBe(first.id);
    expect(await db.productAccountLink.count()).toBe(1);
  });

  it('NO-HIJACK: a product account linked to one account cannot be relinked by another (same email, different tenant)', async () => {
    const dup = email();
    const t1 = await seedTenant(slug('o1'));
    const a1 = await seedAccount(t1.id, dup);
    const t2 = await seedTenant(slug('o2'));
    const a2 = await seedAccount(t2.id, dup); // same email is legal across tenants
    const vm = await seedVm(dup);

    await svc.link(principal(a1.id, t1.id), 'conferencing', vm.id);
    await expect(svc.link(principal(a2.id, t2.id), 'conferencing', vm.id)).rejects.toBeInstanceOf(ConflictError);

    const all = await db.productAccountLink.findMany();
    expect(all).toHaveLength(1);
    expect(all[0]!.accountId).toBe(a1.id); // the original owner keeps it
  });

  it('TENANT-ISOLATED: list returns only the calling account\'s links, never another tenant\'s', async () => {
    const e1 = email();
    const e2 = email();
    const t1 = await seedTenant(slug('iso1'));
    const a1 = await seedAccount(t1.id, e1);
    const vm1 = await seedVm(e1);
    const t2 = await seedTenant(slug('iso2'));
    const a2 = await seedAccount(t2.id, e2);
    const vm2 = await seedVm(e2);

    await svc.link(principal(a1.id, t1.id), 'conferencing', vm1.id);
    await svc.link(principal(a2.id, t2.id), 'conferencing', vm2.id);

    const mine = await svc.list(principal(a1.id, t1.id));
    expect(mine).toHaveLength(1);
    expect(mine[0]!.accountId).toBe(a1.id);
    expect(mine[0]!.providerAccountId).toBe(vm1.id);
  });

  it('AUTO-LINK IDEMPOTENT: running auto-link twice produces exactly one link', async () => {
    const e = email();
    const t = await seedTenant(slug('ai'));
    const acct = await seedAccount(t.id, e);
    await seedVm(e);
    const p = principal(acct.id, t.id);
    await svc.autoLinkForCaller(p);
    await svc.autoLinkForCaller(p);
    expect(await db.productAccountLink.count()).toBe(1);
  });

  it('ACCESS-PER-ACCOUNT: another account\'s product link (even same email, other tenant) grants the caller no access', async () => {
    const dup = email();
    const t1 = await seedTenant(slug('acc1'));
    const a1 = await seedAccount(t1.id, dup);
    const vm = await seedVm(dup);
    await svc.link(principal(a1.id, t1.id), 'conferencing', vm.id); // a1 is linked

    const t2 = await seedTenant(slug('acc2'));
    const a2 = await seedAccount(t2.id, dup); // same email, different tenant, NOT linked
    const p2 = principal(a2.id, t2.id);
    expect(await svc.accessibleProducts(p2)).toEqual({ conferencing: false, workspace: false });
    expect(await svc.resolveLinkedAccount(p2, 'conferencing')).toBeNull();
  });

  it('AUTO-LINK NO-HIJACK: a product account already linked to one Lumen account is skipped for another (same email)', async () => {
    const dup = email();
    const t1 = await seedTenant(slug('ah1'));
    const a1 = await seedAccount(t1.id, dup);
    const t2 = await seedTenant(slug('ah2'));
    const a2 = await seedAccount(t2.id, dup);
    const vm = await seedVm(dup);

    await svc.link(principal(a1.id, t1.id), 'conferencing', vm.id); // a1 owns it
    const res = await svc.autoLinkForCaller(principal(a2.id, t2.id)); // a2 auto-links — must not steal it
    expect(res.skipped).toContain('conferencing');

    const all = await db.productAccountLink.findMany();
    expect(all).toHaveLength(1);
    expect(all[0]!.accountId).toBe(a1.id);
  });
});
