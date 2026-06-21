/**
 * T029 (feature 009 US3) — the taxonomy is authoritative (an unknown action is
 * rejected at emit time) and the forbidden-key scrub runs BEFORE the hash so the
 * immutable log never ingests a secret (SC-010, FR-015/FR-016).
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { CLINICAL_ACTIONS, computeAuditHash } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('Audit taxonomy + scrub (T029)', () => {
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

  it('FR-015: an unknown action is REJECTED at emit time (no unclassified event)', async () => {
    await expect(
      recorder.record({
        organizationId: org.orgId,
        actorType: 'SYSTEM',
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        action: 'totally.unknown.action' as any,
        correlationId: randomUUID(),
      }),
    ).rejects.toThrow(/unknown audit action/i);
  });

  it('Feature 035: every clinical.* action is KNOWN (registered in the recorder allowlist)', async () => {
    // WITHOUT KNOWN_ACTIONS spreading CLINICAL_ACTIONS every clinical.* emission throws
    // "Unknown audit action" — proving the taxonomy registration here, loudly.
    for (const action of CLINICAL_ACTIONS) {
      await expect(
        recorder.record({
          organizationId: org.orgId,
          actorType: 'SYSTEM',
          action,
          targetType: 'ClinicalRecord',
          targetId: randomUUID(),
          correlationId: randomUUID(),
        }),
      ).resolves.toBeUndefined();
    }
  });

  it('FR-015: a known action from a registered catalog is accepted', async () => {
    await expect(
      recorder.record({
        organizationId: org.orgId,
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        action: 'recording.viewed',
        targetType: 'Recording',
        targetId: randomUUID(),
        correlationId: randomUUID(),
      }),
    ).resolves.toBeUndefined();
  });

  it('SC-010/FR-016: a forbidden key is stripped BEFORE the hash (the log never holds the secret)', async () => {
    const targetId = randomUUID();
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'membership.role_changed',
      targetType: 'Test',
      targetId,
      newValue: {
        role: 'HOST',
        password: 'hunter2',
        sessionId: 'sess-abc',
        nested: { token: 'x' },
      },
      correlationId: randomUUID(),
    });
    const row = await prisma.auditEvent.findFirstOrThrow({ where: { targetId } });
    const stored = row.newValue as Record<string, unknown>;
    // forbidden keys stripped
    expect(stored['password']).toBeUndefined();
    expect(stored['sessionId']).toBeUndefined();
    expect((stored['nested'] as Record<string, unknown>)['token']).toBeUndefined();
    // the safe field remains
    expect(stored['role']).toBe('HOST');
    // the stored hash is over the SCRUBBED content (recompute matches)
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
        newValue: stored,
        correlationId: row.correlationId,
        createdAt: row.createdAt.toISOString(),
        sequence: row.sequence,
        prevHash: row.prevHash,
      },
      row.prevHash,
    );
    expect(recomputed).toBe(row.hash);
  });
});
