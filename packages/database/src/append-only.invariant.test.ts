import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createTestClient, hasTestDb, resetDatabase } from './testing/harness';

// Article-II safety invariant: audit_log + consent_record are append-only (DB-enforced).
// Runs only when TEST_DATABASE_URL is set (CI Postgres / local docker); skipped otherwise.
describe.skipIf(!hasTestDb)('append-only invariants (Art. II)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('rejects UPDATE on audit_log', async () => {
    const row = await db.auditLog.create({ data: { action: 'test.created' } });
    await expect(
      db.$executeRawUnsafe('UPDATE audit_log SET action = $1 WHERE id = $2', 'tampered', row.id),
    ).rejects.toThrow();
  });

  it('rejects DELETE on audit_log', async () => {
    const row = await db.auditLog.create({ data: { action: 'test.created' } });
    await expect(
      db.$executeRawUnsafe('DELETE FROM audit_log WHERE id = $1', row.id),
    ).rejects.toThrow();
  });

  it('rejects UPDATE/DELETE on consent_record', async () => {
    const c = await db.consentRecord.create({
      data: {
        tenantId: '00000000-0000-7000-8000-000000000001',
        subjectId: '00000000-0000-7000-8000-0000000000aa',
        purpose: 'marketing',
        basis: 'consent',
        granted: true,
      },
    });
    await expect(
      db.$executeRawUnsafe('UPDATE consent_record SET granted = false WHERE id = $1', c.id),
    ).rejects.toThrow();
    await expect(
      db.$executeRawUnsafe('DELETE FROM consent_record WHERE id = $1', c.id),
    ).rejects.toThrow();
  });

  it('rejects a back-dated purge (safety-delay CHECK)', async () => {
    await expect(
      db.$executeRawUnsafe(
        `INSERT INTO consent_record (id, tenant_id, subject_id, purpose, basis, granted, created_at, purge_after)
         VALUES (gen_random_uuid(), $1, $2, 'm', 'consent', true, now(), now())`,
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-0000000000bb',
      ),
    ).rejects.toThrow();
  });
});
