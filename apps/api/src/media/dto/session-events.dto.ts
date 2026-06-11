import type {
  MediaConnectionStateWire,
  MediaQualityLevelWire,
} from './media-access.dto.js';

/**
 * Real-time delta payload shapes shared by the {@link SessionRealtimePort} and
 * the socket.io gateway (contracts/session-realtime.md). All payloads are
 * PII-minimal: display name + state only, never media content or message bodies.
 * `RosterEntryDto`/`RoomModeDto`/`SessionRoomDto` are reused directly as event
 * payloads; only the participant-state delta has a bespoke narrow shape.
 */
export interface ParticipantStateDelta {
  readonly participantId: string;
  readonly micMuted: boolean;
  readonly cameraOn: boolean;
  readonly qualityLevel: MediaQualityLevelWire;
  readonly connectionState: MediaConnectionStateWire;
  readonly audioFirst: boolean;
}
