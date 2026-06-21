import { Prisma } from '@repo/conferencing-db';

import { api, type Harness, type TestOrg } from './helpers.js';
import { beginArrival, hostSession, participantSession } from './lobby-helpers.js';
import { createWaitingRoomMeeting } from './lobby-helpers.js';
import {
  admittedHost,
  admittedParticipant,
  connectSession,
  leaveSession,
  mintMediaToken,
} from './media-helpers.js';
import type { CreatedMeeting } from './meetings-helpers.js';

/**
 * T022 — shared attendance fixtures (the media-helpers/consent-helpers precedent). Builds
 * on the REAL 003/004 flow (admit → mint → connect → leave) so the presence-segment ledger
 * fills through the PRESENCE_SEGMENT_PORT exactly as in production, plus low-level helpers
 * to seed AttendanceSegment / BreakoutEvent / LobbyArrival rows directly when a test needs a
 * precise presence pattern. Set DATABASE_URL before DB-hitting runs.
 */

export interface AttendanceMeeting {
  meeting: CreatedMeeting;
  hostToken: string;
}

/** Create an OPEN meeting + bring the host into a live media session (segment opened). */
export async function attendanceSessionWithHost(
  h: Harness,
  org: TestOrg,
  ownerToken: string,
): Promise<AttendanceMeeting> {
  const { meeting, hostToken } = await admittedHost(h, org, ownerToken);
  await mintMediaToken(h, hostToken);
  await connectSession(h, hostToken, meeting.id);
  return { meeting, hostToken };
}

/** Resolve the MediaSession id for a meeting. */
export async function mediaSessionIdOf(h: Harness, meetingId: string): Promise<string> {
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId },
  });
  return session.id;
}

/** Add an admitted+connected participant; returns the session token + identity key. */
export async function addConnectedParticipant(
  h: Harness,
  meeting: CreatedMeeting,
  displayName: string,
): Promise<{ sessionToken: string; resolvedIdentityKey: string; participantId: string }> {
  const sessionToken = await participantSession(h, meeting, displayName);
  await beginArrival(h, sessionToken);
  await mintMediaToken(h, sessionToken);
  await connectSession(h, sessionToken, meeting.id);
  const session = await h.prisma.mediaSession.findFirstOrThrow({
    where: { meetingId: meeting.id },
  });
  const row = await h.prisma.participantMediaState.findFirstOrThrow({
    where: { mediaSessionId: session.id, displayName },
  });
  return {
    sessionToken,
    resolvedIdentityKey: row.resolvedIdentityKey,
    participantId: row.id,
  };
}

/** Insert a CLOSED present segment directly (precise control over interval math). */
export async function seedSegment(
  h: Harness,
  input: {
    organizationId: string;
    mediaSessionId: string;
    meetingId: string;
    resolvedIdentityKey: string;
    accountId?: string | null;
    guestIdentityId?: string | null;
    startedAt: Date;
    endedAt: Date | null;
    closeReason?: 'LEAVE' | 'DROPPED' | null;
  },
): Promise<void> {
  await h.prisma.attendanceSegment.create({
    data: {
      organizationId: input.organizationId,
      mediaSessionId: input.mediaSessionId,
      meetingId: input.meetingId,
      resolvedIdentityKey: input.resolvedIdentityKey,
      accountId: input.accountId ?? null,
      guestIdentityId: input.guestIdentityId ?? null,
      source: 'MAIN',
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      closeReason: input.closeReason ?? null,
    },
  });
}

/** Emit a breakout placement/return event directly (drives breakout-interval derivation). */
export async function seedBreakoutEvent(
  h: Harness,
  input: {
    organizationId: string;
    mediaSessionId: string;
    meetingId: string;
    breakoutSessionId: string;
    eventType:
      | 'ASSIGNED'
      | 'MOVED'
      | 'OBSERVER_JOINED'
      | 'OBSERVER_LEFT'
      | 'RETURNED_ALL'
      | 'AUTO_ASSIGNED'
      | 'CLOSED';
    targetResolvedIdentityKey?: string | null;
    sourceRoomId?: string | null;
    targetRoomId?: string | null;
    createdAt: Date;
    newValue?: Record<string, unknown> | null;
  },
): Promise<void> {
  await h.prisma.breakoutEvent.create({
    data: {
      organizationId: input.organizationId,
      breakoutSessionId: input.breakoutSessionId,
      mediaSessionId: input.mediaSessionId,
      meetingId: input.meetingId,
      eventType: input.eventType,
      actorType: 'SYSTEM',
      targetResolvedIdentityKey: input.targetResolvedIdentityKey ?? null,
      sourceRoomId: input.sourceRoomId ?? null,
      targetRoomId: input.targetRoomId ?? null,
      ...(input.newValue !== undefined && input.newValue !== null
        ? { newValue: input.newValue as Prisma.InputJsonValue }
        : {}),
      correlationId: 'test-breakout',
      createdAt: input.createdAt,
    },
  });
}

/** Create a minimal BreakoutSession row so BreakoutEvents can reference it. */
export async function seedBreakoutSession(
  h: Harness,
  input: { organizationId: string; mediaSessionId: string; meetingId: string },
): Promise<string> {
  const session = await h.prisma.breakoutSession.create({
    data: {
      organizationId: input.organizationId,
      mediaSessionId: input.mediaSessionId,
      meetingId: input.meetingId,
      openedByAccountId: 'system',
    },
  });
  return session.id;
}

/** Declare an 011 required step on a meeting directly (the seam under test). */
export async function seedRequiredStep(
  h: Harness,
  input: {
    organizationId: string;
    meetingId: string;
    stepType: 'ATTENDANCE' | 'CERTIFICATE';
  },
): Promise<void> {
  await h.prisma.meetingRequiredStep.create({
    data: {
      organizationId: input.organizationId,
      meetingId: input.meetingId,
      stepType: input.stepType,
      status: 'PENDING',
      correlationId: 'test-required-step',
    },
  });
}

/** End a media session (so derivation bounds open intervals at endedAt). */
export async function endMediaSession(
  h: Harness,
  mediaSessionId: string,
  endedAt: Date,
): Promise<void> {
  await h.prisma.mediaSession.update({
    where: { id: mediaSessionId },
    data: { endedAt },
  });
}

export {
  admittedHost,
  admittedParticipant,
  api,
  beginArrival,
  connectSession,
  createWaitingRoomMeeting,
  hostSession,
  leaveSession,
  mintMediaToken,
  participantSession,
};
export type { CreatedMeeting };
