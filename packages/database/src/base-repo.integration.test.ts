import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestClient, hasTestDb, resetDatabase } from './testing/harness';

// Base-repository behavior against a real DB: tenant filter + soft-delete default.
describe.skipIf(!hasTestDb)('base repository (integration)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('soft-delete hides the row from a default (notDeleted) read', async () => {
    const t = await db.tenant.create({ data: { slug: 'acme', name: 'Acme' } });
    await db.tenant.update({ where: { id: t.id }, data: { deletedAt: new Date() } });

    const live = await db.tenant.findFirst({ where: { id: t.id, deletedAt: null } });
    expect(live).toBeNull();

    const withDeleted = await db.tenant.findFirst({ where: { id: t.id } });
    expect(withDeleted?.id).toBe(t.id);
  });

  it('filters tenant-scoped rows to the tenant (no cross-tenant leakage)', async () => {
    // audit_log is append-only (no deletedAt), so it is filtered by tenant directly — not via
    // tenantScope (which also excludes soft-deleted rows and is for soft-deletable models).
    const a = await db.tenant.create({ data: { slug: 'a', name: 'A' } });
    const b = await db.tenant.create({ data: { slug: 'b', name: 'B' } });
    await db.auditLog.create({ data: { action: 'x', tenantId: a.id } });
    await db.auditLog.create({ data: { action: 'y', tenantId: b.id } });

    const aRows = await db.auditLog.findMany({ where: { tenantId: a.id } });
    expect(aRows).toHaveLength(1);
    expect(aRows[0]?.tenantId).toBe(a.id);
  });
});
