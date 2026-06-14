import type { PrismaClient } from '../generated/client';

/** Tenant-scoped fixture builders reused by every feature's integration tests (Art. XX). */
export const DEMO_TENANT_ID = '00000000-0000-7000-8000-000000000001';

export const makeTenant = async (
  client: PrismaClient,
  overrides: { slug?: string; name?: string } = {},
): Promise<{ id: string; slug: string }> => {
  const slug = overrides.slug ?? `t-${Math.floor(Date.now()).toString(36)}`;
  const tenant = await client.tenant.create({
    data: { slug, name: overrides.name ?? 'Test Tenant' },
  });
  return { id: tenant.id, slug: tenant.slug };
};

export const insertAuditLog = async (
  client: PrismaClient,
  action: string,
  tenantId?: string,
): Promise<string> => {
  const row = await client.auditLog.create({
    data: tenantId === undefined ? { action } : { action, tenantId },
  });
  return row.id;
};
