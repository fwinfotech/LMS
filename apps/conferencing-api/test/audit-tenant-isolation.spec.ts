/**
 * T062 (feature 009 polish) — consolidated tenant isolation across EVERY audit
 * surface (SC-013, FR-030). A viewer of org B never receives org A's events /
 * session / chain / pack; org A's tamper never affects org B's verification.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { seedRecordedSession } from './audit-helpers.js';
import { api, createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

describe('Audit tenant isolation (T062)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;
  let aSessionRef: string;
  let aEventId: string;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
    const seeded = await seedRecordedSession(prisma, orgA);
    aSessionRef = seeded.sessionRef;
    const tid = randomUUID();
    await recorder.record({
      organizationId: orgA.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: orgA.owner.accountId,
      action: 'recording.started',
      targetType: 'MediaSession',
      targetId: aSessionRef,
      correlationId: randomUUID(),
    });
    const ev = await prisma.auditEvent.findFirstOrThrow({
      where: { organizationId: orgA.orgId, targetId: aSessionRef },
    });
    aEventId = ev.id;
    void tid;
  });

  afterAll(async () => {
    await h.close();
  });

  it('org B cannot see org A events / single / timeline / pack (all NOT_FOUND/absent)', async () => {
    const bToken = orgB.owner.accessToken;
    // explorer: org B's explorer never returns org A rows
    const explorer = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/audit/events?targetId=${aSessionRef}`,
      { token: bToken },
    );
    expect((explorer.body['items'] as unknown[]).length).toBe(0);

    // single event of A addressed under B → 404
    const single = await api(h, 'GET', `/orgs/${orgB.orgId}/audit/events/${aEventId}`, {
      token: bToken,
    });
    expect(single.status).toBe(404);

    // A's session timeline under B → 404
    const tl = await api(h, 'GET', `/orgs/${orgB.orgId}/audit/sessions/${aSessionRef}/timeline`, {
      token: bToken,
    });
    expect(tl.status).toBe(404);

    // A's evidence pack under B → 404
    const pk = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/audit/sessions/${aSessionRef}/evidence-pack`,
      { token: bToken },
    );
    expect(pk.status).toBe(404);

    // A's export under B contains none of A's events
    const exp = await api(
      h,
      'GET',
      `/orgs/${orgB.orgId}/audit/events/export?targetId=${aSessionRef}`,
      { token: bToken },
    );
    expect((exp.body['events'] as unknown[]).length).toBe(0);
  });

  it('org A tamper never affects org B verification', async () => {
    const rows = await prisma.auditEvent.findMany({
      where: { organizationId: orgA.orgId },
      orderBy: { sequence: 'asc' },
      take: 3,
    });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${rows[1]!.id}`;
    });
    const aVerify = await api(h, 'GET', `/orgs/${orgA.orgId}/audit/verify`, {
      token: orgA.owner.accessToken,
    });
    const bVerify = await api(h, 'GET', `/orgs/${orgB.orgId}/audit/verify`, {
      token: orgB.owner.accessToken,
    });
    expect(aVerify.body['intact']).toBe(false);
    expect(bVerify.body['intact']).toBe(true);
  });
});
