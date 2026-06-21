/**
 * T019 (feature 009 US1) — the HTTP verify surface (CRITICAL PATH (a),
 * SC-001/SC-012/SC-013, FR-010/FR-011/FR-024/FR-030). Intact, broken (200 with
 * the break point — NOT an error), cross-tenant integrity isolation, recorded
 * finding, auditor read-only, bounded window, 403/404.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import type { AuditEventInput } from '@repo/conferencing-domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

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

describe('US1 — HTTP chain verify (T019)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;
  let auditor: SeededMember;
  let participant: SeededMember;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    participant = await seedMemberWithSession(h, org.orgId, 'PARTICIPANT');
    for (let i = 0; i < 3; i += 1) await recorder.record(event(org.orgId));
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS2: an Owner GET verify on an unaltered chain → 200 intact', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    expect(res.body['chainScope']).toBe('ORGANIZATION');
    expect(res.body['intact']).toBe(true);
    expect(typeof res.body['lastVerifiedSequence']).toBe('number');
    expect(typeof res.body['checkedAt']).toBe('string');
  });

  it('FR-024: an Auditor may call verify (a read; no write route exists)', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: auditor.accessToken,
    });
    expect(res.status).toBe(200);
    expect(res.body['intact']).toBe(true);
  });

  it('US1-AS3/AS4/AS6: a storage-layer tamper → 200 intact:false + break point, and is recorded', async () => {
    const tamperOrg = await createOrgWithOwner(h);
    for (let i = 0; i < 4; i += 1) await recorder.record(event(tamperOrg.orgId));
    const rows = await prisma.auditEvent.findMany({
      where: { organizationId: tamperOrg.orgId },
      orderBy: { sequence: 'asc' },
    });
    const victim = rows[2];
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${victim!.id}`;
    });

    const res = await api(h, 'GET', `/orgs/${tamperOrg.orgId}/audit/verify`, {
      token: tamperOrg.owner.accessToken,
    });
    expect(res.status).toBe(200); // NOT an error — the integrity status is the evidence
    expect(res.body['intact']).toBe(false);
    expect(res.body['brokenAtSequence']).toBe(victim!.sequence);
    expect(res.body['reason']).toBe('HASH_MISMATCH');

    const findings = await prisma.auditEvent.count({
      where: { organizationId: tamperOrg.orgId, action: 'audit.chain_break_detected' },
    });
    expect(findings).toBeGreaterThanOrEqual(1);
  });

  it('US1-AS5: org B verify is unaffected by org A tamper', async () => {
    // org (this suite's) chain is intact; the tamperOrg above is broken
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: org.owner.accessToken,
    });
    expect(res.body['intact']).toBe(true);
  });

  it('403: a Participant (no audit:read) → 403 PERMISSION_DENIED', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/audit/verify`, {
      token: participant.accessToken,
    });
    expect(res.status).toBe(403);
    expect(res.body['code']).toBe('PERMISSION_DENIED');
  });

  it('404: another org id is NOT_FOUND by tenant scoping', async () => {
    const other = await createOrgWithOwner(h);
    const res = await api(h, 'GET', `/orgs/${other.orgId}/audit/verify`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(404);
  });
});
