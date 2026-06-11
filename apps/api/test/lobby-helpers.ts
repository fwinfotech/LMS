import { Injectable } from '@nestjs/common';
import type { ArrivalFlagDto } from '../src/lobby/dto/admission.dto.js';
import type { ArrivalSelfDto } from '../src/lobby/dto/arrivals.dto.js';
import type { RoomStateDto } from '../src/lobby/dto/room.dto.js';
import {
  type ArrivalDecidedDelta,
  type ArrivalWaitingDelta,
  type LobbyRealtimePort,
} from '../src/lobby/lobby-realtime.port.js';
import {
  api,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  createMeeting,
  hostJoin,
  hostLink,
  participantJoin,
  participantLink,
  type CreatedMeeting,
} from './meetings-helpers.js';

/**
 * Recording in-memory {@link LobbyRealtimePort} (R2) — bound in tests so the
 * suite never opens a socket. Every published delta is captured for assertion.
 */
@Injectable()
export class RecordingLobbyRealtimeAdapter implements LobbyRealtimePort {
  readonly waiting: { meetingId: string; delta: ArrivalWaitingDelta }[] = [];
  readonly decided: { meetingId: string; delta: ArrivalDecidedDelta }[] = [];
  readonly left: { meetingId: string; arrivalId: string }[] = [];
  readonly rooms: { meetingId: string; room: RoomStateDto }[] = [];
  readonly flags: { meetingId: string; flag: ArrivalFlagDto }[] = [];
  readonly selfStates: { arrivalId: string; self: ArrivalSelfDto }[] = [];

  arrivalWaiting(meetingId: string, delta: ArrivalWaitingDelta): void {
    this.waiting.push({ meetingId, delta });
  }
  arrivalDecided(meetingId: string, delta: ArrivalDecidedDelta): void {
    this.decided.push({ meetingId, delta });
  }
  arrivalLeft(meetingId: string, arrivalId: string): void {
    this.left.push({ meetingId, arrivalId });
  }
  roomChanged(meetingId: string, room: RoomStateDto): void {
    this.rooms.push({ meetingId, room });
  }
  flagAdded(meetingId: string, flag: ArrivalFlagDto): void {
    this.flags.push({ meetingId, flag });
  }
  arrivalSelfState(arrivalId: string, self: ArrivalSelfDto): void {
    this.selfStates.push({ arrivalId, self });
  }
}

/** Captured "someone is waiting" intents (the default notification adapter only logs). */
@Injectable()
export class RecordingLobbyNotificationAdapter {
  readonly intents: {
    organizationId: string;
    meetingId: string;
    arrivalId: string;
    claimedDisplayName: string;
  }[] = [];

  async someoneWaiting(intent: {
    organizationId: string;
    meetingId: string;
    arrivalId: string;
    claimedDisplayName: string;
    arrivedAt: Date;
    correlationId: string;
  }): Promise<void> {
    this.intents.push({
      organizationId: intent.organizationId,
      meetingId: intent.meetingId,
      arrivalId: intent.arrivalId,
      claimedDisplayName: intent.claimedDisplayName,
    });
  }
}

/** A test IntakeSummaryPort returning a fixed summary (cross-checks R11). */
@Injectable()
export class FixedIntakeSummaryAdapter {
  async summaryFor(): Promise<{ text: string; capturedAt: string } | null> {
    return { text: 'Intake: follow-up', capturedAt: new Date().toISOString() };
  }
}

/** A test RoomCapacityPort returning a fixed cap (SC-013). */
export function fixedCapacityAdapter(cap: number | null) {
  @Injectable()
  class FixedCapacityAdapter {
    async capacityFor(): Promise<number | null> {
      return cap;
    }
  }
  return FixedCapacityAdapter;
}

/**
 * Create an INSTANT meeting (join window open immediately, R7) so the
 * participant arrival path is exercisable. Returns the meeting + its single
 * participant join token (raw, from the link URL).
 */
export async function createWaitingRoomMeeting(
  h: Harness,
  org: TestOrg,
  token: string,
  options: { admissionPolicy?: 'WAITING_ROOM' | 'OPEN'; title?: string } = {},
): Promise<CreatedMeeting> {
  const meeting = await createMeeting(h, org, token, {
    type: 'INSTANT',
    title: options.title ?? 'Therapy session',
    durationMinutes: 60,
  });
  if (options.admissionPolicy === 'OPEN') {
    await h.prisma.meeting.update({
      where: { id: meeting.id },
      data: { admissionPolicy: 'OPEN' },
    });
  }
  return meeting;
}

/** Run the 002 participant join → returns a `guest_session` token (R6 seam). */
export async function participantSession(
  h: Harness,
  meeting: CreatedMeeting,
  displayName: string,
): Promise<string> {
  const link = participantLink(meeting);
  const url = new URL(link.url as string);
  const token = url.searchParams.get('token');
  if (token === null) throw new Error('no participant token in link url');
  const joined = await participantJoin(h, token, displayName);
  if (joined.status !== 201) {
    throw new Error(
      `participant join failed: ${joined.status} ${JSON.stringify(joined.body)}`,
    );
  }
  return joined.body['guestToken'] as string;
}

/** Run the 002 host join → returns a `meeting_host` session token (R6 seam). */
export async function hostSession(
  h: Harness,
  meeting: CreatedMeeting,
): Promise<string> {
  const link = hostLink(meeting);
  const url = new URL(link.url as string);
  const token = url.searchParams.get('token');
  if (token === null) throw new Error('no host token in link url');
  const joined = await hostJoin(h, token);
  if (joined.status !== 200) {
    throw new Error(`host join failed: ${joined.status} ${JSON.stringify(joined.body)}`);
  }
  return joined.body['hostToken'] as string;
}

/** POST /lobby/arrivals with a session token (the public arrival path). */
export async function beginArrival(
  h: Harness,
  sessionToken: string,
  reasonForVisit?: string,
) {
  return api(h, 'POST', '/lobby/arrivals', {
    body: {
      sessionToken,
      ...(reasonForVisit !== undefined ? { reasonForVisit } : {}),
    },
  });
}

/** GET /lobby/arrivals/me with a session token (Bearer). */
export async function ownStatus(h: Harness, sessionToken: string) {
  return api(h, 'GET', '/lobby/arrivals/me', { token: sessionToken });
}

/** POST /lobby/arrivals/leave with a session token. */
export async function leaveArrival(h: Harness, sessionToken: string) {
  return api(h, 'POST', '/lobby/arrivals/leave', { body: { sessionToken } });
}

/** The member queue read. */
export async function readQueue(
  h: Harness,
  org: TestOrg,
  meetingId: string,
  token: string,
  includeDecided = false,
) {
  const q = includeDecided ? '?include=decided' : '';
  return api(
    h,
    'GET',
    `/orgs/${org.orgId}/meetings/${meetingId}/lobby/arrivals${q}`,
    { token },
  );
}

export function arrivalsBase(org: TestOrg, meetingId: string): string {
  return `/orgs/${org.orgId}/meetings/${meetingId}/lobby`;
}
