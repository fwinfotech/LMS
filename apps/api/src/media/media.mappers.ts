import type {
  MediaSession,
  ParticipantMediaState,
} from '@repo/database';
import { MediaParticipantRole } from '@repo/database';
import { grantForRole, type MediaGrant } from './media-server.port.js';
import type {
  MediaCapabilitiesDto,
  MediaConnectionStateWire,
  MediaParticipantRoleWire,
  MediaQualityLevelWire,
  MediaRoomModeWire,
} from './dto/media-access.dto.js';
import type {
  RoomModeDto,
  RosterEntryDto,
  SessionRoomDto,
} from './dto/session-room.dto.js';

/**
 * T027 — the SINGLE role-aware projection point for media (R7/R11). Resolving a
 * role to a grant happens ONLY in {@link grantForRole} (media-server.port) and is
 * re-exposed here for the response capabilities, so no handler can over-grant.
 * All DTO projections live here so no controller leaks an internal column.
 */

/**
 * Resolve the participant's media role from their admitted arrival's role +
 * the token purpose (R7). A link-host / HOST membership → HOST; an admitted
 * arrival in an observation capacity (ASSISTANT) → OBSERVER; everyone else
 * (ordinary participant / guest) → PARTICIPANT. Observation-capacity resolution
 * is keyed off the admitted arrival's role today; richer observation admission
 * flows through the same mapping without a contract change.
 */
export function resolveParticipantRole(
  arrivalRole: string | null,
  isHostToken: boolean,
): MediaParticipantRole {
  if (isHostToken || arrivalRole === 'HOST') return MediaParticipantRole.HOST;
  if (arrivalRole === 'ASSISTANT') return MediaParticipantRole.OBSERVER;
  return MediaParticipantRole.PARTICIPANT;
}

/** The role→grant mapping, re-exported (the one place a role becomes a grant). */
export function grantFor(role: MediaParticipantRole): MediaGrant {
  return grantForRole(role);
}

/** A grant projected to the wire capabilities object (US6-AS3). */
export function capabilitiesFor(role: MediaParticipantRole): MediaCapabilitiesDto {
  const grant = grantForRole(role);
  return {
    canPublish: grant.canPublish,
    canSubscribe: grant.canSubscribe,
    canPublishData: grant.canPublishData,
  };
}

/** Coerce a stored quality string to the wire enum (defensive; DB default UNKNOWN). */
function toQualityLevel(value: string): MediaQualityLevelWire {
  return value === 'GOOD' || value === 'FAIR' || value === 'POOR'
    ? value
    : 'UNKNOWN';
}

/** One participant row → a roster entry (the broadcast-visible state, FR-005/FR-007). */
export function toRosterEntry(row: ParticipantMediaState): RosterEntryDto {
  return {
    participantId: row.id,
    displayName: row.displayName,
    role: row.participantRole as MediaParticipantRoleWire,
    connectionState: row.connectionState as MediaConnectionStateWire,
    micMuted: row.micMuted,
    cameraOn: row.cameraOn,
    listenOnly: !row.hasMicCapability,
    qualityLevel: toQualityLevel(row.qualityLevel),
  };
}

/** The participant's authoritative room view (FR-021/FR-027/FR-030). */
export function toSessionRoom(input: {
  meetingId: string;
  session: MediaSession | null;
  defaultMode: MediaRoomModeWire;
  selfRole: MediaParticipantRole;
  roster: ParticipantMediaState[];
  capacity: number | null;
}): SessionRoomDto {
  const connectedCount = input.roster.filter(
    (r) => r.connectionState === 'CONNECTED' || r.connectionState === 'RECONNECTING',
  ).length;
  return {
    meetingId: input.meetingId,
    mediaSessionId: input.session?.id ?? null,
    mode: (input.session?.mode ?? input.defaultMode) as MediaRoomModeWire,
    recordingActive: input.session?.recordingActive ?? false,
    selfRole: input.selfRole as MediaParticipantRoleWire,
    roster: input.roster.map(toRosterEntry),
    capacity: input.capacity,
    connectedCount,
  };
}

/** A committed mode change → the RoomModeDto response/broadcast payload (SC-008). */
export function toRoomMode(input: {
  meetingId: string;
  previousMode: MediaRoomModeWire;
  newMode: MediaRoomModeWire;
  changedByActor: string;
  changedAt: Date;
  correlationId: string;
}): RoomModeDto {
  return {
    meetingId: input.meetingId,
    mode: input.newMode,
    previousMode: input.previousMode,
    changedByActor: input.changedByActor,
    changedAt: input.changedAt.toISOString(),
    correlationId: input.correlationId,
  };
}

/** Map a free-string Meeting.layoutMode to the room-mode enum; fallback CONSULTATION. */
export function meetingLayoutToMode(layoutMode: string): MediaRoomModeWire {
  switch (layoutMode) {
    case 'CONSULTATION':
    case 'CLASS':
    case 'PRIVATE':
    case 'OBSERVATION':
    case 'LOW_BANDWIDTH':
      return layoutMode;
    default:
      return 'CONSULTATION';
  }
}
