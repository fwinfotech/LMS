import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { type AuditRecordPort, ForbiddenError } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PrismaAuditAdapter } from '../../common/audit/prisma-audit.adapter';
import { PolicyService, type Principal } from '../auth/application/policy.service';
import { APPEND_ONLY_TABLES } from './domain/retention-policy';
import { RetentionService } from './retention.module';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-14T00:00:00.000Z');
const daysAgo = (n: number): Date => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
const noopAudit: AuditRecordPort = { record: async () => {} };

const superAdmin: Principal = {
  accountId: randomUUID(),
  tenantId: randomUUID(),
  role: 'super_admin',
};
const learner: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'learner' };

const makeAsset = (
  db: ReturnType<typeof createTestClient>,
  tenantId: string,
  deletedAt: Date | null,
) =>
  db.mediaAsset.create({
    data: {
      tenantId,
      ownerId: randomUUID(),
      filename: 'f.bin',
      declaredType: 'application/octet-stream',
      sizeBytes: 1,
      storageKey: `k/${randomUUID()}`,
      state: 'deleted',
      deletedAt,
    },
  });

describe.skipIf(!hasTestDb)('retention safety invariants (Art. VI/IX)', () => {
  const db = createTestClient();
  const svc = new RetentionService(new PolicyService(), { now: () => NOW }, noopAudit);

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('RETENTION WINDOW: purges only tombstones older than the class window', async () => {
    const tenantId = randomUUID();
    const stale = await makeAsset(db, tenantId, daysAgo(31)); // media window = 30d → eligible
    const fresh = await makeAsset(db, tenantId, daysAgo(1)); // inside window → kept
    const live = await makeAsset(db, tenantId, null); // not soft-deleted → kept

    const { total } = await svc.runPurge(superAdmin);
    expect(total).toBe(1);

    const remaining = await db.mediaAsset.findMany({ where: { tenantId }, select: { id: true } });
    const ids = remaining.map((r) => r.id);
    expect(ids).toContain(fresh.id);
    expect(ids).toContain(live.id);
    expect(ids).not.toContain(stale.id);
  });

  it('APPEND-ONLY NEVER PURGED: the audit trail is excluded from every purge plan and survives', async () => {
    const tenantId = randomUUID();
    await new PrismaAuditAdapter().record({
      action: 'sensitive',
      tenantId,
      occurredAt: daysAgo(999),
    });

    const { results } = await svc.runPurge(superAdmin);
    expect(results.some((r) => APPEND_ONLY_TABLES.includes(r.table))).toBe(false);

    const trail = await db.auditLog.count({ where: { tenantId } });
    expect(trail).toBe(1); // retained despite being far past any window
  });

  it('AUTHZ: only a platform administrator may run a purge', async () => {
    await expect(svc.runPurge(learner)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
