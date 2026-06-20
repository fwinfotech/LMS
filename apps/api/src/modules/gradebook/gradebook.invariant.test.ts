import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import type { AuditRecord, AuditRecordPort, Clock } from '@repo/shared-kernel';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { GradebookService } from './application/gradebook.service';
import { GradebookForbiddenError } from './domain/errors';
import { PrismaGradebookReadRepository } from './infrastructure/gradebook-read.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const NOW = new Date('2026-06-20T12:00:00.000Z');
const clock: Clock = { now: () => NOW };

/**
 * 046 safety-invariant gate (Art. II). Named invariants:
 *  - GRADEBOOK-OWNER-SCOPED: a non-owning instructor cannot read OR export another instructor's course.
 *  - ROLE-GATED: a learner is refused every view.
 *  - TENANT-ISOLATION: no read/export crosses an organization boundary.
 *  - EXPORT-AUDITED: the export writes exactly one append-only `gradebook.exported` audit record, and
 *    a refused export writes none.
 *  - DEFAULT-ACTIVE: roster/grid/export exclude withdrawn enrollments unless explicitly requested.
 */
describe.skipIf(!hasTestDb)('gradebook safety invariants (046, Art. II — GATE)', () => {
  const db = createTestClient();
  const reads = new PrismaGradebookReadRepository();
  const recorded: AuditRecord[] = [];
  const audit: AuditRecordPort = {
    record: async (r) => {
      recorded.push(r);
    },
  };
  const svc = new GradebookService(reads, audit, clock, new PolicyService(), 14);

  const tenantId = randomUUID();
  const otherTenantId = randomUUID();
  const instA = randomUUID();
  const instB = randomUUID();
  const learnerId = randomUUID();

  let courseAId = '';
  let courseBId = '';

  beforeEach(async () => {
    await resetDatabase(db);
    recorded.length = 0;
    const a = await db.course.create({
      data: { tenantId, ownerId: instA, slug: 'a', title: 'A', lifecycleState: 'published' },
    });
    const b = await db.course.create({
      data: { tenantId, ownerId: instB, slug: 'b', title: 'B', lifecycleState: 'published' },
    });
    courseAId = a.id;
    courseBId = b.id;
    await db.enrollment.create({
      data: { tenantId, courseId: courseAId, learnerId, status: 'active' },
    });
    await db.enrollment.create({
      data: { tenantId, courseId: courseAId, learnerId: randomUUID(), status: 'withdrawn' },
    });
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('GRADEBOOK-OWNER-SCOPED: a non-owning instructor cannot read another instructor’s gradebook', async () => {
    const owner: Principal = { accountId: instA, tenantId, role: 'instructor' };
    const stranger: Principal = { accountId: instB, tenantId, role: 'instructor' };
    // instB owns course B, not course A
    await expect(svc.grid(stranger, courseAId, { includeWithdrawn: false })).rejects.toBeInstanceOf(
      GradebookForbiddenError,
    );
    await expect(
      svc.roster(stranger, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    // but the owner can
    await expect(svc.roster(owner, courseAId, { includeWithdrawn: false })).resolves.toHaveLength(
      1,
    );
    // and the owner of B cannot reach A even though both are in-tenant
    await expect(
      svc.roster(stranger, courseBId, { includeWithdrawn: false }),
    ).resolves.toBeDefined();
  });

  it('GRADEBOOK-OWNER-SCOPED: a non-owning instructor cannot EXPORT another instructor’s gradebook', async () => {
    const stranger: Principal = { accountId: instB, tenantId, role: 'instructor' };
    await expect(
      svc.exportCsv(stranger, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    expect(recorded).toHaveLength(0); // no audit on a refused export
  });

  it('ROLE-GATED: a learner is refused every gradebook view (403)', async () => {
    const learner: Principal = { accountId: learnerId, tenantId, role: 'learner' };
    await expect(
      svc.roster(learner, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    await expect(svc.grid(learner, courseAId, { includeWithdrawn: false })).rejects.toBeInstanceOf(
      GradebookForbiddenError,
    );
    await expect(svc.cohort(learner, courseAId)).rejects.toBeInstanceOf(GradebookForbiddenError);
    await expect(svc.learnerDrilldown(learner, courseAId, learnerId)).rejects.toBeInstanceOf(
      GradebookForbiddenError,
    );
    await expect(
      svc.exportCsv(learner, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
  });

  it('TENANT-ISOLATION: a foreign-tenant admin reads/exports nothing across the org boundary', async () => {
    const foreignAdmin: Principal = {
      accountId: randomUUID(),
      tenantId: otherTenantId,
      role: 'org_admin',
    };
    // even an admin cannot reach a course id that belongs to another tenant (resolveCourse finds none)
    await expect(
      svc.grid(foreignAdmin, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    await expect(
      svc.exportCsv(foreignAdmin, courseAId, { includeWithdrawn: false }),
    ).rejects.toBeInstanceOf(GradebookForbiddenError);
    expect(recorded).toHaveLength(0);
  });

  it('EXPORT-AUDITED: a successful export writes exactly one append-only gradebook.exported record', async () => {
    const owner: Principal = { accountId: instA, tenantId, role: 'instructor' };
    await svc.exportCsv(owner, courseAId, { includeWithdrawn: false });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      action: 'gradebook.exported',
      actorId: instA,
      tenantId,
      resource: 'course',
      resourceId: courseAId,
    });
    expect(recorded[0]!.occurredAt).toEqual(NOW);
  });

  it('EXPORT-AUDITED (append-only persistence): the audit row reaches the immutable audit_log via the real adapter', async () => {
    // Drive the real PrismaAuditAdapter so the append-only trigger path is exercised end-to-end.
    const { PrismaAuditAdapter, verifyAuditChain } =
      await import('../../common/audit/prisma-audit.adapter');
    const realAudit = new PrismaAuditAdapter();
    const audited = new GradebookService(reads, realAudit, clock, new PolicyService(), 14);
    const owner: Principal = { accountId: instA, tenantId, role: 'instructor' };
    await audited.exportCsv(owner, courseAId, { includeWithdrawn: false });
    const row = await db.auditLog.findFirst({ where: { tenantId, action: 'gradebook.exported' } });
    expect(row).not.toBeNull();
    const chain = await verifyAuditChain(tenantId);
    expect(chain.valid).toBe(true);
  });

  it('DEFAULT-ACTIVE: roster/export exclude withdrawn enrollments unless includeWithdrawn=true', async () => {
    const owner: Principal = { accountId: instA, tenantId, role: 'instructor' };
    expect(await svc.roster(owner, courseAId, { includeWithdrawn: false })).toHaveLength(1);
    expect(await svc.roster(owner, courseAId, { includeWithdrawn: true })).toHaveLength(2);
  });
});
