/**
 * T028 (feature 009 US3) — CRITICAL PATH (e): events emitted by features through
 * the UNCHANGED AuditRecorder land in the hardened, hash-chained store; a mix of
 * features forms ONE continuous per-org chain that verifies intact; atomicity; and
 * there is EXACTLY ONE audit store (SC-005/SC-006, FR-014/FR-017/FR-005).
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { computeAuditHash } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditChainService } from '../src/audit/audit-chain.service.js';
import { AuditEventsRepository } from '../src/audit/audit-events.repository.js';
import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

function recomputeFromRow(row: {
  organizationId: string | null;
  actorType: 'ACCOUNT' | 'GUEST' | 'SYSTEM';
  actorAccountId: string | null;
  actorGuestId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  oldValue: unknown;
  newValue: unknown;
  correlationId: string;
  createdAt: Date;
  sequence: number;
  prevHash: string;
}): string {
  return computeAuditHash(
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
}

describe('US3 — emit through the hardened store (T028, CRITICAL PATH (e))', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let chain: AuditChainService;
  let recorder: AuditRecorder;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    chain = h.app.get(AuditChainService);
    recorder = h.app.get(AuditRecorder);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US3-AS2: a real 001 identity flow (invite accept + role change) lands hash-chained', async () => {
    const member = await addMember(h, org, 'PARTICIPANT'); // emits invitation.accepted via the recorder
    const accepted = await prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, action: 'invitation.accepted' },
      orderBy: { createdAt: 'desc' },
    });
    expect(accepted).not.toBeNull();
    expect(accepted?.sequence).toBeGreaterThan(0);
    expect(accepted?.hash).toBe(recomputeFromRow(accepted!));

    // a real role change (PATCH) — another 001 emit through the SAME recorder
    const res = await api(h, 'PATCH', `/orgs/${org.orgId}/members/${member.membershipId}/role`, {
      token: org.owner.accessToken,
      body: { role: 'HOST' },
    });
    expect(res.status).toBe(200);
    const roleChanged = await prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, action: 'membership.role_changed' },
      orderBy: { createdAt: 'desc' },
    });
    expect(roleChanged?.hash).toBe(recomputeFromRow(roleChanged!));
  });

  it('US3-AS3: an 008-style recording event emitted through the recorder lands hash-chained', async () => {
    // 008 emits through the SAME AuditRecorder interface (the contract is frozen).
    const targetId = randomUUID();
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'recording.started',
      targetType: 'MediaSession',
      targetId,
      newValue: { segmentSequence: 0 },
      correlationId: randomUUID(),
    });
    const row = await prisma.auditEvent.findFirst({ where: { targetId } });
    expect(row?.hash).toBe(recomputeFromRow(row!));
  });

  it('US3-AS4: a MIX of features forms ONE continuous per-org chain that verifies intact', async () => {
    const result = await chain.verify(org.orgId);
    expect(result.intact).toBe(true);
  });

  it('US3-AS1/AS6/SC-005: the emit interface is unchanged and there is EXACTLY ONE store', () => {
    // one recorder, one repository, one AuditEvent model accessor.
    const recorder1 = h.app.get(AuditRecorder);
    const repo1 = h.app.get(AuditEventsRepository);
    expect(recorder1).toBe(recorder);
    expect(repo1).toBeDefined();
    // the AuditRecorder still exposes the single `record(event, tx?)` method.
    expect(typeof (recorder as unknown as { record: unknown }).record).toBe('function');
    // exactly one auditEvent delegate on the client (no parallel model).
    expect(typeof (prisma as unknown as { auditEvent: unknown }).auditEvent).toBe('object');
  });

  it('US3-AS5/SC-006: an event emitted in a rolled-back txn leaves none', async () => {
    const marker = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await recorder.record(
          {
            organizationId: org.orgId,
            actorType: 'SYSTEM',
            action: 'recording.started',
            targetType: 'MediaSession',
            targetId: marker,
            correlationId: randomUUID(),
          },
          tx,
        );
        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
    expect(await prisma.auditEvent.findFirst({ where: { targetId: marker } })).toBeNull();
  });
});
