/**
 * T014 (feature 009) — CRITICAL PATH (a): chain verification. Intact, content-edit
 * / deletion / reorder tamper detection (pinpointing the FIRST break), cross-tenant
 * integrity isolation, the recorded finding, and bounded re-walk
 * (SC-001/SC-012/SC-013, FR-010/FR-011/FR-012). The storage-layer tamper is
 * SIMULATED with a txn-local `session_replication_role='replica'` that bypasses
 * the BEFORE-UPDATE/DELETE trigger (not a real attack path).
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import type { AuditEventInput } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditChainService } from '../src/audit/audit-chain.service.js';
import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness } from './helpers.js';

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

/** Records N events for an org and returns the resulting rows (sequence asc). */
async function seedChain(recorder: AuditRecorder, prisma: PrismaClient, orgId: string, n: number) {
  for (let i = 0; i < n; i += 1) {
    await recorder.record(event(orgId));
  }
  return prisma.auditEvent.findMany({
    where: { organizationId: orgId },
    orderBy: { sequence: 'asc' },
  });
}

describe('Audit chain verification (T014, CRITICAL PATH (a))', () => {
  let h: Harness;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;
  let chain: AuditChainService;

  beforeAll(async () => {
    h = await createHarness();
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
    chain = h.app.get(AuditChainService);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS2: an unaltered chain verifies intact with the last sequence', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 4);
    const result = await chain.verify(org.orgId);
    expect(result.intact).toBe(true);
    // the verify itself records a finding (an append) → lastVerified is >= seeded
    expect(result.lastVerifiedSequence).toBeGreaterThanOrEqual(
      rows[rows.length - 1]?.sequence ?? 0,
    );
  });

  it('US1-AS3: a content edit is detected with HASH_MISMATCH at the first broken sequence', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 5);
    const victim = rows[2]; // edit the 3rd event
    expect(victim).toBeDefined();

    // bypass the append-only trigger for THIS txn only and tamper the content
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered.action' WHERE id = ${victim!.id}`;
    });

    const result = await chain.verify(org.orgId);
    expect(result.intact).toBe(false);
    expect(result.reason).toBe('HASH_MISMATCH');
    expect(result.brokenAtSequence).toBe(victim!.sequence);
    expect(result.lastVerifiedSequence).toBe(victim!.sequence - 1);
  });

  it('US1-AS4: a deleted mid-chain row is detected as a SEQUENCE_GAP', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 5);
    const victim = rows[2];
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`DELETE FROM "AuditEvent" WHERE id = ${victim!.id}`;
    });

    const result = await chain.verify(org.orgId);
    expect(result.intact).toBe(false);
    expect(result.reason).toBe('SEQUENCE_GAP');
    expect(result.brokenAtSequence).toBe(victim!.sequence);
  });

  it('US1-AS4: swapping two rows is detected as a PREV_HASH_MISMATCH', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 5);
    const a = rows[1];
    const b = rows[2];
    // swap their hashes so the linkage breaks but sequences stay contiguous
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET hash = ${b!.hash} WHERE id = ${a!.id}`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET hash = ${a!.hash} WHERE id = ${b!.id}`;
    });

    const result = await chain.verify(org.orgId);
    expect(result.intact).toBe(false);
    // the recompute of `a` no longer matches its (swapped) stored hash → HASH_MISMATCH
    // at `a`, OR the prevHash linkage at `b` breaks first — either is a detected
    // break at the first affected sequence.
    expect(['HASH_MISMATCH', 'PREV_HASH_MISMATCH']).toContain(result.reason);
    expect(result.brokenAtSequence).toBe(a!.sequence);
  });

  it('US1-AS5/SC-013: a tamper in org A does NOT affect org B verification', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);
    await seedChain(recorder, prisma, orgA.orgId, 3);
    await seedChain(recorder, prisma, orgB.orgId, 3);
    const aRows = await prisma.auditEvent.findMany({
      where: { organizationId: orgA.orgId },
      orderBy: { sequence: 'asc' },
    });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${aRows[1]!.id}`;
    });
    expect((await chain.verify(orgA.orgId)).intact).toBe(false);
    expect((await chain.verify(orgB.orgId)).intact).toBe(true);
  });

  it('US1-AS6/FR-011: a detected break is RECORDED as a system finding event', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 3);
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${rows[1]!.id}`;
    });
    const before = await prisma.auditEvent.count({
      where: { organizationId: org.orgId, action: 'audit.chain_break_detected' },
    });
    await chain.verify(org.orgId);
    const after = await prisma.auditEvent.count({
      where: { organizationId: org.orgId, action: 'audit.chain_break_detected' },
    });
    expect(after).toBe(before + 1);
  });

  it('FR-012: a bounded `from/to` window verifies a sub-range', async () => {
    const org = await createOrgWithOwner(h);
    const rows = await seedChain(recorder, prisma, org.orgId, 6);
    // verify intact within a window anchored to a mid event's prevHash
    const mid = rows[3];
    const result = await chain.verify(org.orgId, { from: mid!.createdAt });
    expect(result.intact).toBe(true);
  });
});

// Keep the Prisma import referenced (the raw-sql escape uses tagged templates).
void Prisma;
