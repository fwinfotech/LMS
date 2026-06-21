import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@repo/conferencing-db';

import type { TestOrg } from './helpers.js';

export interface SeededSession {
  meetingId: string;
  sessionRef: string; // the mediaSessionId
  recordingId: string;
}

/**
 * Seeds a meeting + media session + a FINALIZED recording (with a contentHash +
 * a small access trail) directly at the DB layer, for the timeline / evidence-pack
 * suites. Returns the session ref (mediaSessionId) used by those read surfaces.
 */
export async function seedRecordedSession(
  prisma: PrismaClient,
  org: TestOrg,
): Promise<SeededSession> {
  const meeting = await prisma.meeting.create({
    data: {
      organizationId: org.orgId,
      createdByAccountId: org.owner.accountId,
      hostAccountId: org.owner.accountId,
      title: 'Evidence Meeting',
      type: 'INSTANT',
      status: 'ENDED',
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
  const recording = await prisma.recording.create({
    data: {
      organizationId: org.orgId,
      mediaSessionId: session.id,
      meetingId: meeting.id,
      status: 'FINALIZED',
      startedByActorType: 'ACCOUNT',
      startedByAccountId: org.owner.accountId,
      stoppedByActorType: 'ACCOUNT',
      stoppedByAccountId: org.owner.accountId,
      stoppedAt: new Date(),
      stopReason: 'HOST_STOPPED',
      contentHash: 'c'.repeat(64),
      integrityVerifiedAt: new Date(),
      storageKey: `key-${randomUUID()}`,
      correlationId: randomUUID(),
    },
  });
  await prisma.recordingAccessEvent.create({
    data: {
      organizationId: org.orgId,
      recordingId: recording.id,
      meetingId: meeting.id,
      eventType: 'URL_ISSUED',
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      capability: 'VIEW',
      correlationId: randomUUID(),
    },
  });
  await prisma.recordingAccessEvent.create({
    data: {
      organizationId: org.orgId,
      recordingId: recording.id,
      meetingId: meeting.id,
      eventType: 'VIEWED',
      actorType: 'ACCOUNT',
      actorAccountId: org.owner.accountId,
      capability: 'VIEW',
      correlationId: randomUUID(),
    },
  });
  return { meetingId: meeting.id, sessionRef: session.id, recordingId: recording.id };
}
