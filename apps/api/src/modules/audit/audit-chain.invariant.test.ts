import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaAuditAdapter, verifyAuditChain } from '../../common/audit/prisma-audit.adapter';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const audit = new PrismaAuditAdapter();

describe.skipIf(!hasTestDb)('audit safety invariants (Art. II/IX)', () => {
  const db = createTestClient();
  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('records a hash-chained, append-only trail that verifies', async () => {
    const tenantId = randomUUID();
    const now = new Date();
    await audit.record({ action: 'a.one', tenantId, actorId: randomUUID(), occurredAt: now });
    await audit.record({ action: 'a.two', tenantId, actorId: randomUUID(), occurredAt: now });
    await audit.record({ action: 'a.three', tenantId, actorId: randomUUID(), occurredAt: now });

    const rows = await db.auditLog.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(3);
    expect(rows[0]!.prevHash).toBeNull();
    expect(rows[1]!.prevHash).toBe(rows[0]!.hash); // chained
    expect(rows[2]!.prevHash).toBe(rows[1]!.hash);

    expect(await verifyAuditChain(tenantId)).toEqual({ valid: true, count: 3 });
  });

  it('APPEND-ONLY: the trail cannot be updated or deleted (DB trigger)', async () => {
    const tenantId = randomUUID();
    await audit.record({ action: 'sensitive', tenantId, occurredAt: new Date() });
    const row = await db.auditLog.findFirst({ where: { tenantId } });
    await expect(
      db.$executeRawUnsafe(`UPDATE "audit_log" SET action = 'tampered' WHERE id = '${row!.id}'`),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.$executeRawUnsafe(`DELETE FROM "audit_log" WHERE id = '${row!.id}'`),
    ).rejects.toThrow(/append-only/);
  });
});
