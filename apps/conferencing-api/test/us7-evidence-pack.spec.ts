/**
 * T045 (feature 009 US7) — the one-click evidence pack (SC-011/SC-012/SC-013,
 * FR-025..FR-028). Timeline + recording metadata/contentHash/access trail +
 * present-but-empty fileAccess/consent seams + the verification result; a break
 * surfaced in the pack; auditor read-only; tenant isolation; redaction.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AuditRecorder } from '../src/audit/audit-recorder.service.js';
import { PRISMA } from '../src/database/database.module.js';
import { seedRecordedSession } from './audit-helpers.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type SeededMember,
  seedMemberWithSession,
  type TestOrg,
} from './helpers.js';

interface Pack {
  generatedAt: string;
  organizationId: string;
  session: { sessionRef: string; meetingRef?: string };
  timeline: {
    id: string;
    sequence: number;
    action: string;
    newValue: Record<string, unknown> | null;
  }[];
  recording: {
    items: {
      recordingId: string;
      status: string;
      contentHash: string | null;
      accessTrail: { eventType: string }[];
    }[];
  };
  fileAccess: unknown[];
  consent: unknown[];
  verification: { intact: boolean; brokenAtSequence?: number };
}

describe('US7 — evidence pack (T045)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;
  let recorder: AuditRecorder;
  let auditor: SeededMember;
  let sessionRef: string;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
    recorder = h.app.get(AuditRecorder);
    auditor = await seedMemberWithSession(h, org.orgId, 'AUDITOR');
    const seeded = await seedRecordedSession(prisma, org);
    sessionRef = seeded.sessionRef;
    // a timeline event for the session that carries content (redaction target)
    await recorder.record({
      organizationId: org.orgId,
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      action: 'recording.started',
      targetType: 'MediaSession',
      targetId: sessionRef,
      newValue: { messageBody: 'hide me for support' },
      correlationId: randomUUID(),
    });
  });

  afterAll(async () => {
    await h.close();
  });

  async function pack(
    token: string,
    view?: string,
  ): Promise<{ status: number; body: Pack; cd: string | null }> {
    const q = view !== undefined ? `?view=${view}` : '';
    const res = await api(
      h,
      'GET',
      `/orgs/${org.orgId}/audit/sessions/${sessionRef}/evidence-pack${q}`,
      { token },
    );
    return {
      status: res.status,
      body: res.body as unknown as Pack,
      cd: res.headers.get('content-disposition'),
    };
  }

  it('US7-AS1/AS2: one-click pack bundles timeline + recording metadata/contentHash/access trail', async () => {
    const { status, body, cd } = await pack(org.owner.accessToken);
    expect(status).toBe(200);
    expect(cd).toMatch(/attachment; filename="evidence-pack-/);
    expect(body.session.sessionRef).toBe(sessionRef);
    expect(body.timeline.length).toBeGreaterThan(0);
    expect(body.recording.items.length).toBe(1);
    expect(body.recording.items[0]?.contentHash).toBe('c'.repeat(64));
    const trail = body.recording.items[0]?.accessTrail.map((t) => t.eventType) ?? [];
    expect(trail).toContain('URL_ISSUED');
    expect(trail).toContain('VIEWED');
  });

  it('US7-AS3: fileAccess and consent seams are present-but-empty', async () => {
    const { body } = await pack(org.owner.accessToken);
    expect(Array.isArray(body.fileAccess)).toBe(true);
    expect(body.fileAccess.length).toBe(0);
    expect(Array.isArray(body.consent)).toBe(true);
    expect(body.consent.length).toBe(0);
  });

  it('US7-AS4: the pack carries the chain-verification result', async () => {
    const { body } = await pack(org.owner.accessToken);
    expect(typeof body.verification.intact).toBe('boolean');
  });

  it('US7-AS4/SC-012: a detected break is surfaced in the pack (intact:false)', async () => {
    // tamper this org's chain via the replica escape, then export the pack
    const rows = await prisma.auditEvent.findMany({
      where: { organizationId: org.orgId },
      orderBy: { sequence: 'asc' },
      take: 5,
    });
    const victim = rows[2];
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = 'replica'`;
      await tx.$executeRaw`UPDATE "AuditEvent" SET action = 'tampered' WHERE id = ${victim!.id}`;
    });
    const { status, body } = await pack(org.owner.accessToken);
    expect(status).toBe(200); // the pack still exports — the status IS the evidence
    expect(body.verification.intact).toBe(false);
    expect(body.verification.brokenAtSequence).toBe(victim!.sequence);
  });

  it('US7-AS5: an auditor exports the pack read-only; another org → 404', async () => {
    expect((await pack(auditor.accessToken)).status).toBe(200);
    const other = await createOrgWithOwner(h);
    const res = await api(
      h,
      'GET',
      `/orgs/${other.orgId}/audit/sessions/${sessionRef}/evidence-pack`,
      { token: other.owner.accessToken },
    );
    expect(res.status).toBe(404);
  });

  it('US7-AS6: the pack respects redaction (support sees metadata, not private content)', async () => {
    const { body } = await pack(org.owner.accessToken, 'support');
    const rec = body.timeline.find((i) => i.newValue?.['messageBody'] !== undefined);
    expect(rec).toBeUndefined(); // no item leaks the body
  });
});
