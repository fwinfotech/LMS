import type {
  BreakoutMembership,
  BreakoutRoom,
  BreakoutSession,
} from '@repo/database';
import type {
  BreakoutClosingWarningPayload,
  BreakoutMovedPayload,
  BreakoutReturnedPayload,
  BreakoutStateDelta,
} from '../media/dto/session-events.dto.js';
import type {
  BreakoutChatScopeDto,
  BreakoutMembershipDto,
  BreakoutRoomDto,
  BreakoutRoomMemberDto,
  BreakoutStateDto,
  BreakoutTimerDto,
  InheritedPolicyDto,
  MovePlacementDto,
  MyBreakoutPlacementDto,
} from './dto/breakout.dto.js';

/**
 * T025 — the single DTO/delta projection point for state/room/membership/
 * placement/timer (the only place breakout rows become DTOs/deltas so no handler
 * hand-rolls a shape). A non-breakout placement projects `roomId:null` +
 * `mediaToken:null`; an OBSERVER row is ALWAYS included in `roomMembers` (never
 * omitted, FR-016). The `membershipMap` is attached to the state delta only for the
 * staff copy.
 */

function wireRoomStatus(status: BreakoutRoom['status']): 'OPEN' | 'CLOSED' {
  return status;
}

function wireRole(role: BreakoutMembership['role']): 'MEMBER' | 'OBSERVER' {
  return role;
}

/** Server-computed remaining seconds (>= 0; the server is the truth, clients never own it). */
export function computeRemainingSec(timerEndsAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((timerEndsAt.getTime() - now.getTime()) / 1000));
}

export function toBreakoutTimer(
  session: Pick<
    BreakoutSession,
    'timerEndsAt' | 'closingWarningAt' | 'warningEmittedAt' | 'timerSetByAccountId'
  >,
  now: Date,
): BreakoutTimerDto | null {
  if (session.timerEndsAt === null) return null;
  return {
    endsAt: session.timerEndsAt.toISOString(),
    remainingSec: computeRemainingSec(session.timerEndsAt, now),
    closingWarningAt: session.closingWarningAt?.toISOString() ?? null,
    warningEmitted: session.warningEmittedAt !== null,
    setByActor:
      session.timerSetByAccountId !== null
        ? `acct:${session.timerSetByAccountId}`
        : null,
  };
}

export function toBreakoutRoom(
  room: Pick<BreakoutRoom, 'id' | 'name' | 'status' | 'sequence'>,
  memberCount: number,
): BreakoutRoomDto {
  return {
    id: room.id,
    name: room.name,
    status: wireRoomStatus(room.status),
    sequence: room.sequence,
    memberCount,
  };
}

export function toBreakoutMembership(
  membership: Pick<
    BreakoutMembership,
    'participantId' | 'roomId' | 'role' | 'displayName' | 'resolvedIdentityKey'
  >,
): BreakoutMembershipDto {
  return {
    participantId: membership.participantId ?? membership.resolvedIdentityKey,
    roomId: membership.roomId,
    role: wireRole(membership.role),
    displayName: membership.displayName,
  };
}

export function toRoomMember(
  membership: Pick<
    BreakoutMembership,
    'participantId' | 'role' | 'displayName' | 'resolvedIdentityKey'
  >,
): BreakoutRoomMemberDto {
  return {
    participantId: membership.participantId ?? membership.resolvedIdentityKey,
    displayName: membership.displayName,
    role: wireRole(membership.role),
  };
}

export function toMovePlacement(
  membership: Pick<
    BreakoutMembership,
    'participantId' | 'roomId' | 'role' | 'assignedAt' | 'resolvedIdentityKey'
  >,
): MovePlacementDto {
  return {
    participantId: membership.participantId ?? membership.resolvedIdentityKey,
    roomId: membership.roomId,
    role: wireRole(membership.role),
    assignedAt: membership.assignedAt.toISOString(),
  };
}

export interface RoomWithCount {
  room: BreakoutRoom;
  memberCount: number;
}

export function toBreakoutState(input: {
  session: BreakoutSession | null;
  meetingId: string;
  rooms: RoomWithCount[];
  memberships: BreakoutMembership[] | null;
  inheritedPolicy: InheritedPolicyDto;
  now: Date;
}): BreakoutStateDto {
  const { session, meetingId, rooms, memberships, inheritedPolicy, now } = input;
  if (session === null) {
    return {
      meetingId,
      breakoutSessionId: null,
      status: 'CLOSED',
      openedAt: null,
      rooms: [],
      timer: null,
      inheritedPolicy,
    };
  }
  const base: BreakoutStateDto = {
    meetingId,
    breakoutSessionId: session.id,
    status: session.status,
    openedAt: session.openedAt.toISOString(),
    rooms: rooms.map((r) => toBreakoutRoom(r.room, r.memberCount)),
    timer: toBreakoutTimer(session, now),
    inheritedPolicy,
  };
  if (memberships !== null) {
    base.memberships = memberships.map((m) => toBreakoutMembership(m));
  }
  return base;
}

export interface MintedCredential {
  token: string | null;
  serverUrl: string | null;
  expiresAt: Date | null;
}

export function toMyPlacement(input: {
  meetingId: string;
  session: BreakoutSession | null;
  membership: BreakoutMembership | null;
  room: BreakoutRoom | null;
  credential: MintedCredential;
  roomMembers: BreakoutMembership[];
  chatScope: BreakoutChatScopeDto;
  now: Date;
}): MyBreakoutPlacementDto {
  const { meetingId, session, membership, room, credential, roomMembers, chatScope, now } =
    input;
  return {
    meetingId,
    breakoutSessionId: session?.id ?? null,
    roomId: membership?.roomId ?? null,
    roomName: room?.name ?? null,
    role: membership !== null ? wireRole(membership.role) : 'MEMBER',
    mediaToken: credential.token,
    serverUrl: credential.serverUrl,
    expiresAt: credential.expiresAt?.toISOString() ?? null,
    roomMembers: roomMembers.map((m) => toRoomMember(m)),
    timer: session !== null ? toBreakoutTimer(session, now) : null,
    chatScope,
  };
}

// --- realtime delta projections ---------------------------------------------

export function toBreakoutStateDelta(input: {
  meetingId: string;
  session: BreakoutSession;
  rooms: RoomWithCount[];
  memberships: BreakoutMembership[] | null;
  now: Date;
}): BreakoutStateDelta {
  const { meetingId, session, rooms, memberships, now } = input;
  const timer = toBreakoutTimer(session, now);
  const base: BreakoutStateDelta = {
    meetingId,
    breakoutSessionId: session.id,
    status: session.status,
    rooms: rooms.map((r) => ({
      id: r.room.id,
      name: r.room.name,
      status: wireRoomStatus(r.room.status),
      memberCount: r.memberCount,
    })),
    timer:
      timer !== null
        ? { endsAt: timer.endsAt, closingWarningAt: timer.closingWarningAt }
        : null,
    ...(memberships !== null
      ? {
          membershipMap: memberships.map((m) => ({
            participantId: m.participantId ?? m.resolvedIdentityKey,
            roomId: m.roomId,
            role: wireRole(m.role),
          })),
        }
      : {}),
  };
  return base;
}

export function toBreakoutMovedPayload(input: {
  meetingId: string;
  breakoutSessionId: string;
  roomId: string | null;
  roomName: string | null;
  role: 'MEMBER' | 'OBSERVER';
  reason: 'assigned' | 'moved' | 'observer_joined';
}): BreakoutMovedPayload {
  return {
    meetingId: input.meetingId,
    breakoutSessionId: input.breakoutSessionId,
    roomId: input.roomId,
    roomName: input.roomName,
    role: input.role,
    reason: input.reason,
  };
}

export function toBreakoutClosingWarningPayload(input: {
  meetingId: string;
  breakoutSessionId: string;
  endsAt: Date;
  graceSec: number;
}): BreakoutClosingWarningPayload {
  return {
    meetingId: input.meetingId,
    breakoutSessionId: input.breakoutSessionId,
    endsAt: input.endsAt.toISOString(),
    graceSec: input.graceSec,
  };
}

export function toBreakoutReturnedPayload(input: {
  meetingId: string;
  breakoutSessionId: string;
  reason: 'host_return_all' | 'timer_expired' | 'parent_ended';
}): BreakoutReturnedPayload {
  return {
    meetingId: input.meetingId,
    breakoutSessionId: input.breakoutSessionId,
    reason: input.reason,
  };
}
