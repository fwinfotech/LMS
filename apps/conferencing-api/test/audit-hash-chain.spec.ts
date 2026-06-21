/**
 * T011 (feature 009) — CRITICAL PATH (a): the per-organization append-only hash
 * chain. Append + verify-intact, genesis, concurrency (no fork/gap), atomicity,
 * and the org-less __account__ chain (SC-001/SC-004/SC-006, FR-001..FR-005).
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import {
  ACCOUNT_CHAIN_KEY,
  AUDIT_CHAIN_GENESIS,
  type AuditEventInput,
  computeAuditHash,
} from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

function event(orgId: string | null, action: AuditEventInput['action']): AuditEventInput {
  return {
    organizationId: orgId,
    actorType: 'SYSTEM',
    action,
    targetType: 'Test',
    targetId: randomUUID(),
    correlationId: randomUUID(),
  };
}

describe('Audit hash chain (T011, CRITICAL PATH (a))', () => {
  let h: Harness;
  let org: TestOrg;
  let recorder: AuditRecorder;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    recorder = h.app.get(AuditRecorder);
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS1: each append carries a monotonic sequence, a linking prevHash, and hash = sha256(canonical||prevHash)', async () => {
    // record a fresh batch and read just this org's chain back in order
    const before = await prisma.auditEvent.count({ where: { organizationId: org.orgId } });
    for (let i = 0; i < 5; i += 1) {
      await recorder.record(event(org.orgId, 'membership.role_changed'));
    }
    const rows = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'asc' },
    });
    expect(rows.length).toBe(before + 5);

    let priorHash = AUDIT_CHAIN_GENESIS;
    let priorSeq = 0;
    for (const row of rows) {
      // strictly monotonic, contiguous sequence
      expect(row.sequence).toBe(priorSeq + 1);
      // prevHash links to the prior event's hash
      expect(row.prevHash).toBe(priorHash);
      // the stored hash equals a recompute from the row
      const recomputed = computeAuditHash(
        {
          organizationId: row.organizationId,
          actorType: row.actorType,
          actorAccountId: row.actorAccountId,
          actorGuestId: row.actorGuestId,
          action: row.action,
          targetType: row.targetType,
          targetId: row.targetId,
          oldValue: row.oldValue as Record<string, unknown> | null,
          newValue: row.newValue as Record<string, unknown> | null,
          correlationId: row.correlationId,
          createdAt: row.createdAt.toISOString(),
          sequence: row.sequence,
          prevHash: row.prevHash,
        },
        row.prevHash,
      );
      expect(recomputed).toBe(row.hash);
      priorHash = row.hash;
      priorSeq = row.sequence;
    }
  });

  it('Genesis: the first event of a chain links to AUDIT_CHAIN_GENESIS', async () => {
    const first = await prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, sequence: 1 },
    });
    expect(first).not.toBeNull();
    expect(first?.prevHash).toBe(AUDIT_CHAIN_GENESIS);
  });

  it('SC-004/FR-003: N concurrent appends produce ONE fork-free, gap-free chain', async () => {
    const concurrentOrg = await createOrgWithOwner(h);
    const N = 20;
    await Promise.all(
      Array.from({ length: N }, () =>
        recorder.record(event(concurrentOrg.orgId, 'membership.role_changed')),
      ),
    );
    const rows = await prisma.auditEvent.findMany({
      where: { organizationId: concurrentOrg.orgId },
      orderBy: { sequence: 'asc' },
    });
    // unique, contiguous sequences 1..count (no duplicate, no gap)
    const seqs = rows.map((r) => r.sequence);
    expect(new Set(seqs).size).toBe(seqs.length);
    for (let i = 0; i < rows.length; i += 1) {
      expect(rows[i]?.sequence).toBe(i + 1);
      const expectedPrev = i === 0 ? AUDIT_CHAIN_GENESIS : rows[i - 1]?.hash;
      expect(rows[i]?.prevHash).toBe(expectedPrev);
    }
  });

  it('SC-006/FR-005: a rolled-back caller txn leaves no event, no head advance, no gap', async () => {
    const before = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'desc' },
      take: 1,
    });
    const headBefore = await prisma.auditChainHead.findUnique({ where: { chainKey: org.orgId } });

    const marker = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await recorder.record(
          { ...event(org.orgId, 'membership.role_changed'), targetId: marker },
          tx,
        );
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');

    // no event with the marker exists
    const orphan = await prisma.auditEvent.findFirst({ where: { targetId: marker } });
    expect(orphan).toBeNull();
    // the head did not advance
    const headAfter = await prisma.auditChainHead.findUnique({ where: { chainKey: org.orgId } });
    expect(headAfter?.lastSequence).toBe(headBefore?.lastSequence);
    // a committed sibling still gets the NEXT sequence (no gap was burned)
    await recorder.record(event(org.orgId, 'membership.role_changed'));
    const after = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'desc' },
      take: 1,
    });
    const prevMax = before[0]?.sequence ?? 0;
    expect(after[0]?.sequence).toBe(prevMax + 1);
  });

  it('R-C: an org-less account event lands on the __account__ chain, never an org chain', async () => {
    const marker = randomUUID();
    await recorder.record({
      organizationId: null,
      actorType: 'SYSTEM',
      action: 'account.signin_failed',
      targetType: 'Test',
      targetId: marker,
      correlationId: randomUUID(),
    });
    const row = await prisma.auditEvent.findFirst({ where: { targetId: marker } });
    expect(row).not.toBeNull();
    expect(row?.organizationId).toBeNull();
    expect(row?.sequence).toBeGreaterThan(0);
    // the __account__ head exists and is monotonic
    const head = await prisma.auditChainHead.findUnique({ where: { chainKey: ACCOUNT_CHAIN_KEY } });
    expect(head).not.toBeNull();
    expect(head?.lastSequence).toBeGreaterThanOrEqual(row?.sequence ?? 0);
  });
});
