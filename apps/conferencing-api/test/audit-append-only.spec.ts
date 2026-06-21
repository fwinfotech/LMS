/**
 * T024 (feature 009 US2) — CRITICAL PATH (b): DB-enforced append-only on
 * AuditEvent (SC-002/SC-003, FR-006/FR-007/FR-009). UPDATE/DELETE refused by the
 * trigger; a normal append still succeeds + is hash-chained; the triggers are
 * present (migration-sourced, Article XVI).
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import type { AuditEventInput } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

function event(orgId: string): AuditEventInput {
  return {
    organizationId: orgId,
    actorType: 'SYSTEM',
    action: 'membership.role_changed',
    targetType: 'Test',
    targetId: randomUUID(),
    correlationId: randomUUID(),
  };
}

describe('Audit append-only (T024, CRITICAL PATH (b))', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US2-AS1: a raw UPDATE of an audit row is refused by the database; the row is unchanged', async () => {
    await recorder.record(event(org.orgId));
    const row = await prisma.auditEvent.findFirstOrThrow({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'desc' },
    });

    await expect(
      prisma.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${row.id}`,
    ).rejects.toThrow(/append-only/i);

    // also via the Prisma model API
    await expect(
      prisma.auditEvent.update({ where: { id: row.id }, data: { action: 'tampered' } }),
    ).rejects.toThrow(/append-only/i);

    const after = await prisma.auditEvent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.action).toBe(row.action);
  });

  it('US2-AS2: a DELETE of an audit row is refused; the row remains', async () => {
    const row = await prisma.auditEvent.findFirstOrThrow({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'desc' },
    });
    await expect(prisma.$executeRaw`DELETE FROM "AuditEvent" WHERE id = ${row.id}`).rejects.toThrow(
      /append-only/i,
    );
    await expect(prisma.auditEvent.delete({ where: { id: row.id } })).rejects.toThrow(
      /append-only/i,
    );
    const still = await prisma.auditEvent.findUnique({ where: { id: row.id } });
    expect(still).not.toBeNull();
  });

  it('US2-AS6: a normal append still succeeds and is hash-chained (append-only refuses MUTATION, not INSERT)', async () => {
    const before = await prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    await recorder.record(event(org.orgId));
    const after = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'desc' },
      take: 1,
    });
    expect(await prisma.auditEvent.count({ where: { organizationId: org.orgId } })).toBe(
      before + 1,
    );
    expect(after[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(after[0]?.sequence).toBeGreaterThan(0);
  });

  it('US2-AS5: the append-only triggers exist on the live table (migration-sourced)', async () => {
    const triggers = await prisma.$queryRaw<{ tgname: string }[]>`
      SELECT tgname FROM pg_trigger
      WHERE tgname IN ('audit_event_no_update', 'audit_event_no_delete')
      ORDER BY tgname`;
    const names = triggers.map((t) => t.tgname);
    expect(names).toContain('audit_event_no_update');
    expect(names).toContain('audit_event_no_delete');
  });
});
