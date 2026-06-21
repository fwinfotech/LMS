/**
 * Feature 030 — the two custody EVENT ledgers are APPEND-ONLY (FR-007, SC). Any
 * UPDATE/DELETE on privilege_interval_event / sealed_session_access_event is refused at
 * the DB level (the no_update/no_delete triggers, migrations-extra). The MUTABLE rows are
 * still writable in their legitimate ways: a privilege interval's endedAt is set ONCE
 * (open→closed) and a sealed_session flips SEALED↔UNSEALED — neither is trigger-blocked.
 */
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@repo/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRISMA } from '../src/database/database.module.js';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

/** Seed a session + a privilege interval + a sealed session directly at the DB layer. */
async function seed(prisma: PrismaClient, org: TestOrg) {
  const meeting = await prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      createdByAccountId: org.owner.accountId,
      hostAccountId: org.owner.accountId,
      title: 'Privilege Meeting',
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
  const interval = await prisma.recordingPrivilegeInterval.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      openedByAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
  const sealed = await prisma.sealedSession.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      sealedByAccountId: org.owner.accountId,
      correlationId: randomUUID(),
    },
  });
  return { meeting, session, interval, sealed };
}

describe('Privilege append-only event ledgers (030 triggers)', () => {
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

  it('any UPDATE/DELETE on privilege_interval_event is refused (append-only)', async () => {
    const { interval } = await seed(prisma, org);
    const ev = await prisma.privilegeIntervalEvent.create({
      data: {
        organizationId: org.orgId,
        intervalId: interval.id,
        mediaSessionId: interval.mediaSessionId,
        meetingId: interval.meetingId,
        eventType: 'MARKED_OPEN',
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        correlationId: randomUUID(),
      },
    });
    await expect(
      prisma.$executeRaw`UPDATE "privilege_interval_event" SET "reason" = 'x' WHERE id = ${ev.id}`,
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRaw`DELETE FROM "privilege_interval_event" WHERE id = ${ev.id}`,
    ).rejects.toThrow(/append-only/i);
  });

  it('any UPDATE/DELETE on sealed_session_access_event is refused (append-only)', async () => {
    const { sealed } = await seed(prisma, org);
    const ev = await prisma.sealedSessionAccessEvent.create({
      data: {
        organizationId: org.orgId,
        sealedSessionId: sealed.id,
        meetingId: sealed.meetingId,
        eventType: 'SEALED',
        actorType: 'ACCOUNT',
        actorAccountId: org.owner.accountId,
        correlationId: randomUUID(),
      },
    });
    await expect(
      prisma.$executeRaw`UPDATE "sealed_session_access_event" SET "reason" = 'x' WHERE id = ${ev.id}`,
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRaw`DELETE FROM "sealed_session_access_event" WHERE id = ${ev.id}`,
    ).rejects.toThrow(/append-only/i);
  });

  it('the MUTABLE rows allow their legitimate writes (interval endedAt set once; sealed status flip)', async () => {
    const { interval, sealed } = await seed(prisma, org);
    // endedAt set once (open → closed) — NOT trigger-blocked.
    await expect(
      prisma.recordingPrivilegeInterval.update({
        where: { id: interval.id },
        data: { endedAt: new Date() },
      }),
    ).resolves.toBeDefined();
    // sealed_session SEALED → UNSEALED — NOT trigger-blocked.
    await expect(
      prisma.sealedSession.update({
        where: { id: sealed.id },
        data: { status: 'UNSEALED', unsealedAt: new Date() },
      }),
    ).resolves.toBeDefined();
  });
});
