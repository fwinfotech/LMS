import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';
import { ConflictError, ForbiddenError, NotFoundError, ValidationFailedError } from '@repo/shared-kernel';

import { AuthService } from '../../auth/application/auth.service';
import type { Principal } from '../../auth/application/policy.service';
import { BOOTSTRAP_TENANT_ID, BOOTSTRAP_TENANT_SLUG } from '../product-provisioner.registry';
import { ProviderResolverRegistry } from './provider-resolver.registry';

/** The merged products a Lumen account can be linked to. `conferencing` = VideoMeet, `workspace` = NovaFlow. */
export const LINKABLE_PRODUCTS = ['conferencing', 'workspace'] as const;
export type LinkableProduct = (typeof LINKABLE_PRODUCTS)[number];

const isLinkableProduct = (p: string): p is LinkableProduct => (LINKABLE_PRODUCTS as readonly string[]).includes(p);

/**
 * Cross-product identity linking (integration workstream A). Records that the caller's canonical Lumen
 * `Account` is the same human as a per-product account, WITHOUT migrating or destroying the per-product
 * account (additive federation). Safety properties, all enforced here + by the `product_account_link`
 * unique constraints:
 *  - EMAIL-MATCH: you can only link a product account whose verified email equals your account's email.
 *  - NO-HIJACK: a product account already linked to a different Lumen account cannot be relinked.
 *  - EXACTLY-ONCE: re-linking the same pair is an idempotent no-op (returns the existing link).
 *  - TENANT-ISOLATED: a link belongs to the caller's tenant+account; reads never cross that boundary.
 */
@Injectable()
export class ProductAccountLinkService {
  // `auth` is optional only so the linking-focused unit tests can construct the service without the full
  // auth graph; production DI always injects it (AuthModule exports AuthService, IdentityModule imports it).
  constructor(
    private readonly registry: ProviderResolverRegistry,
    private readonly auth?: AuthService,
  ) {}

  private db() {
    return getClient('primary');
  }

  /**
   * 090 (identity unification): the cross-product provisioning seam. Given a product account being created
   * (provider + providerAccountId) with a verified email in a tenant, ensure a canonical LMS `Account`
   * exists (find-or-create, tenant-scoped) and LINK the product account to it — so a product account can
   * never exist WITHOUT a same-tenant LMS link (the drift-prevention the unified-identity model needs).
   * Idempotent and NO-HIJACK (it reuses `link()`); the LMS account is reused when one already exists for
   * that tenant+email. Provisioning paths (conferencing/workspace signup/SCIM/SSO/invite) call this after
   * creating their product account.
   */
  async ensureLinkedProductAccount(params: {
    tenantId: string;
    email: string;
    provider: LinkableProduct;
    providerAccountId: string;
  }): Promise<{ lmsAccountId: string }> {
    if (!this.auth) throw new Error('ensureLinkedProductAccount requires AuthService');
    const lmsAccountId = await this.auth.provisionAccount(params.tenantId, params.email);
    // role is irrelevant to linking (it's resolved per-product from membership), so a placeholder is fine.
    await this.link({ accountId: lmsAccountId, tenantId: params.tenantId, role: 'learner' }, params.provider, params.providerAccountId);
    return { lmsAccountId };
  }

  /**
   * 091: find-or-create the deterministic bootstrap tenant (the fallback when a product account has no
   * resolved LMS tenant). Idempotent upsert so the binding is a real Tenant row, not a dangling id.
   */
  async ensureBootstrapTenant(): Promise<string> {
    await this.db().tenant.upsert({
      where: { id: BOOTSTRAP_TENANT_ID },
      create: { id: BOOTSTRAP_TENANT_ID, slug: BOOTSTRAP_TENANT_SLUG, name: 'Bootstrap Tenant' },
      update: {},
    });
    return BOOTSTRAP_TENANT_ID;
  }

  /** Link the caller's account to one of their accounts in another product. */
  async link(principal: Principal, provider: string, providerAccountId: string) {
    if (!isLinkableProduct(provider)) {
      throw new ValidationFailedError('Unknown product', [
        { field: 'provider', message: `must be one of: ${LINKABLE_PRODUCTS.join(', ')}` },
      ]);
    }
    const account = await this.db().account.findFirst({
      where: { id: principal.accountId, tenantId: principal.tenantId, deletedAt: null },
    });
    if (!account) throw new NotFoundError('Account not found');

    const resolver = this.registry.get(provider);
    if (!resolver) {
      // Known product, but no resolver wired yet (e.g. workspace until its follow-up). Honest, not a 500.
      throw new ValidationFailedError(`Linking '${provider}' accounts is not available yet`, [
        { field: 'provider', message: 'no resolver registered for this product' },
      ]);
    }
    const productAccount = await resolver.byId(providerAccountId);
    if (!productAccount) throw new NotFoundError('Product account not found');

    if (productAccount.email.toLowerCase() !== account.email.toLowerCase()) {
      // EMAIL-MATCH: never let an account claim a product account with a different email. The email is
      // verified here but NOT stored on the link (it's recoverable via account_id → accounts.email, so
      // duplicating it would just create a second cleartext-PII copy for erasure to chase).
      throw new ForbiddenError('That product account belongs to a different email than your account');
    }

    try {
      return await this.db().productAccountLink.create({
        data: { tenantId: account.tenantId, accountId: account.id, provider, providerAccountId },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const byProductAccount = await this.db().productAccountLink.findUnique({
          where: { provider_providerAccountId: { provider, providerAccountId } },
        });
        if (byProductAccount) {
          if (byProductAccount.accountId === account.id) return byProductAccount; // EXACTLY-ONCE
          throw new ConflictError('That product account is already linked to another Lumen account'); // NO-HIJACK
        }
        // The other unique fired: this account already has a (different) link for this product.
        throw new ConflictError(`Your account is already linked to a different ${provider} account`);
      }
      throw e;
    }
  }

  /** All of the caller's product links (tenant + account scoped). */
  async list(principal: Principal) {
    return this.db().productAccountLink.findMany({
      where: { tenantId: principal.tenantId, accountId: principal.accountId },
      orderBy: { linkedAt: 'desc' },
    });
  }

  /**
   * Which merged products the caller can currently access, derived from their links (the entitlement
   * signal the unified shell uses to gate the Meetings/Workspace pillars — replacing the dev-only feature
   * flags). Tenant + account scoped via list(); a product is accessible iff the caller has a link to it.
   * (When the unified guard cutover lands, this is also where real per-org product entitlement folds in.)
   */
  async accessibleProducts(principal: Principal): Promise<Record<LinkableProduct, boolean>> {
    const linked = new Set((await this.list(principal)).map((l) => l.provider));
    return { conferencing: linked.has('conferencing'), workspace: linked.has('workspace') };
  }

  /**
   * Resolve the caller's linked product account id for one product (or null if unlinked). The core the
   * cross-product guard cutover (075) will use to map an LMS principal to a product principal.
   */
  async resolveLinkedAccount(principal: Principal, provider: LinkableProduct): Promise<string | null> {
    const link = await this.db().productAccountLink.findFirst({
      where: { tenantId: principal.tenantId, accountId: principal.accountId, provider },
      select: { providerAccountId: true },
    });
    return link?.providerAccountId ?? null;
  }

  /**
   * Auto-link the caller to every product where an account with their verified email exists (the chosen
   * UX — best-effort, low-friction). A product with no same-email account, or one already linked to a
   * DIFFERENT Lumen account, is skipped (never hijacked). Idempotent: a link the caller already has is
   * counted as linked, not duplicated. Returns the per-product outcome so the frontend can show its
   * one-time "we linked your X account" confirmation.
   */
  async autoLinkForCaller(principal: Principal): Promise<{ linked: string[]; skipped: string[] }> {
    const account = await this.db().account.findFirst({
      where: { id: principal.accountId, tenantId: principal.tenantId, deletedAt: null },
    });
    if (!account) throw new NotFoundError('Account not found');

    const linked: string[] = [];
    const skipped: string[] = [];
    for (const provider of this.registry.available()) {
      const resolver = this.registry.get(provider);
      if (!resolver) {
        skipped.push(provider);
        continue;
      }
      const found = await resolver.byEmail(account.email);
      if (!found) {
        skipped.push(provider); // no account with this email in that product
        continue;
      }
      try {
        await this.link(principal, provider, found.id);
        linked.push(provider);
      } catch (e) {
        if (e instanceof ConflictError) {
          skipped.push(provider); // already linked to another Lumen account — never hijack
          continue;
        }
        throw e;
      }
    }
    return { linked, skipped };
  }

  /** Remove the caller's link to a product (account-owned). */
  async unlink(principal: Principal, provider: string) {
    if (!isLinkableProduct(provider)) {
      throw new ValidationFailedError('Unknown product', [
        { field: 'provider', message: `must be one of: ${LINKABLE_PRODUCTS.join(', ')}` },
      ]);
    }
    const { count } = await this.db().productAccountLink.deleteMany({
      where: { tenantId: principal.tenantId, accountId: principal.accountId, provider },
    });
    if (count === 0) throw new NotFoundError('No link for that product');
  }

  /**
   * Register the built-in `conferencing` resolver (VideoMeet `VmAccount`, same Prisma client). Called from
   * the module's onModuleInit. An erased VmAccount (erasedAt set) is treated as not linkable.
   */
  registerBuiltins(): void {
    this.registry.register('conferencing', {
      byId: async (id) => {
        const vm = await getClient('primary').vmAccount.findFirst({ where: { id, erasedAt: null }, select: { email: true } });
        return vm ? { email: vm.email } : null;
      },
      byEmail: async (email) => {
        const vm = await getClient('primary').vmAccount.findFirst({ where: { email: email.toLowerCase(), erasedAt: null }, select: { id: true } });
        return vm ? { id: vm.id } : null;
      },
    });
  }
}
