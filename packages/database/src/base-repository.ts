/**
 * Tenant-scoping + soft-delete where-builders (Art. IV/IX). Pure and unit-tested; the concrete
 * repositories (per feature) compose them with a Prisma model delegate.
 */
export interface TenantContext {
  readonly tenantId: string;
}

/** A `where` filtered to the tenant and to live (not soft-deleted) rows. */
export const tenantScope = <W extends Record<string, unknown>>(
  ctx: TenantContext,
  where?: W,
): W & { tenantId: string; deletedAt: null } => ({
  ...(where ?? ({} as W)),
  tenantId: ctx.tenantId,
  deletedAt: null,
});

/** A `where` filtered to live rows only (no tenant scope — for non-tenant models). */
export const notDeleted = <W extends Record<string, unknown>>(
  where?: W,
): W & { deletedAt: null } => ({
  ...(where ?? ({} as W)),
  deletedAt: null,
});

/** Tenant scope INCLUDING soft-deleted rows (explicit escape hatch). */
export const tenantScopeWithDeleted = <W extends Record<string, unknown>>(
  ctx: TenantContext,
  where?: W,
): W & { tenantId: string } => ({
  ...(where ?? ({} as W)),
  tenantId: ctx.tenantId,
});

/** The patch a soft-delete applies. */
export const softDeletePatch = (now: Date): { deletedAt: Date } => ({ deletedAt: now });
