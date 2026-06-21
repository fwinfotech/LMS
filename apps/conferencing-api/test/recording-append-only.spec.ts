/**
 * T027 (feature 009 US2) — 008's deferred recording-table triggers, delivered by
 * 009 (SC-002/SC-003, FR-006). A finalized Recording's contentHash/integrity proof
 * is immutable and the row is undeletable; RecordingLifecycleEvent /
 * RecordingAccessEvent are append-only. Legitimate status/retention/legalHold
 * writes still succeed. (No 008 code change — only the triggers from T006.)
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PRISMA } from '../src/database/database.module.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

/** Seeds a FINALIZED recording (with a contentHash) directly at the DB layer. */
async function seedFinalizedRecording(prisma: PrismaClient, org: TestOrg): Promise<string> {
  const meeting = await prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      createdByAccountId: org.owner.accountId,
      hostAccountId: org.owner.accountId,
      title: 'Rec Meeting',
      type: 'INSTANT',
      status: 'STARTED',
      timezone: 'UTC',
      durationMinutes: 60,
    },
  });
  const session = await prisma.mediaSession.create({
    data: {
      organizationId: org.orgId,
      meetingId: meeting.id,
      roomName: `room-${randomUUID().slice(0, 8)}`,
    },
  });
  const rec = await prisma.recording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      status: 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      contentHash: 'a'.repeat(64),
      storageKey: `key-${randomUUID()}`,
      correlationId: randomUUID(),
    },
  });
  return rec.id;
}

describe('Recording append-only (T027, 008 deferred triggers)', () => {
  let h: Harness;
  let org: TestOrg;
  let prisma: PrismaClient;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    prisma = h.app.get<PrismaClient>(PRISMA);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a DELETE of a finalized Recording is refused', async () => {
    const id = await seedFinalizedRecording(prisma, org);
    await expect(prisma.$executeRaw`DELETE FROM "Recording" WHERE id = ${id}`).rejects.toThrow(
      /append-only/i,
    );
  });

  it('re-writing contentHash once set is refused; resetting integrityMismatch true→false is refused', async () => {
    const id = await seedFinalizedRecording(prisma, org);
    await expect(
      prisma.$executeRaw`UPDATE "Recording" SET "contentHash" = ${'b'.repeat(64)} WHERE id = ${id}`,
    ).rejects.toThrow(/immutable/i);

    // set a mismatch (legitimate false→true), then try to reset it (refused)
    await prisma.$executeRaw`UPDATE "Recording" SET "integrityMismatch" = true WHERE id = ${id}`;
    await expect(
      prisma.$executeRaw`UPDATE "Recording" SET "integrityMismatch" = false WHERE id = ${id}`,
    ).rejects.toThrow(/cannot be reset/i);
  });

  it('legitimate status/retention/legalHold writes still succeed (the conditional trigger)', async () => {
    const id = await seedFinalizedRecording(prisma, org);
    // advance integrityVerifiedAt (the legitimate verify flow) — allowed
    await expect(
      prisma.recording.update({
        where: { id },
        data: { integrityVerifiedAt: new Date(), legalHold: true, retentionDueAt: new Date() },
      }),
    ).resolves.toBeDefined();
  });

  it('any UPDATE/DELETE on RecordingLifecycleEvent / RecordingAccessEvent is refused (append-only)', async () => {
    const id = await seedFinalizedRecording(prisma, org);
    const rec = await prisma.recording.findUniqueOrThrow({ where: { id } });
    const life = await prisma.recordingLifecycleEvent.create({
      data: {
        organizationId: org.orgId,
        recordingId: id,
        mediaSessionId: rec.mediaSessionId,
        meetingId: rec.meetingId,
        eventType: 'STARTED',
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        correlationId: randomUUID(),
      },
    });
    await expect(
      prisma.$executeRaw`UPDATE "RecordingLifecycleEvent" SET "reason" = 'x' WHERE id = ${life.id}`,
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRaw`DELETE FROM "RecordingLifecycleEvent" WHERE id = ${life.id}`,
    ).rejects.toThrow(/append-only/i);

    const access = await prisma.recordingAccessEvent.create({
      data: {
        organizationId: org.orgId,
        recordingId: id,
        meetingId: rec.meetingId,
        eventType: 'URL_ISSUED',
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        capability: 'VIEW',
        correlationId: randomUUID(),
      },
    });
    await expect(
      prisma.$executeRaw`UPDATE "RecordingAccessEvent" SET "reason" = 'x' WHERE id = ${access.id}`,
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRaw`DELETE FROM "RecordingAccessEvent" WHERE id = ${access.id}`,
    ).rejects.toThrow(/append-only/i);
  });
});
