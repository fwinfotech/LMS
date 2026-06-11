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

/**
 * Feature 005 — screen-share realtime delta payloads shared by the
 * {@link SessionRealtimePort} and the socket.io gateway
 * (contracts/screen-share-realtime.md). All are PII-minimal: presenter display
 * name + share state only, NEVER shared content (only the content TYPE).
 */

/** The committed share-state delta (mode/spotlight/active-share/recording flag). */
export interface ShareStateDelta {
  readonly meetingId: string;
  readonly permissionMode: 'HOST_ONLY' | 'EXPLICIT_GRANT' | 'ALL_PARTICIPANTS';
  readonly activeShare: {
    readonly shareEventId: string;
    readonly presenterParticipantId: string;
    readonly presenterDisplayName: string;
    readonly contentType: 'SCREEN' | 'WINDOW' | 'TAB';
    readonly startedAt: string;
  } | null;
  readonly spotlightParticipantId: string | null;
  readonly recordingActive: boolean;
}

/** A share started — the presenter + content type (the room learns immediately). */
export interface ShareStartedPayload {
  readonly meetingId: string;
  readonly shareEventId: string;
  readonly presenterParticipantId: string;
  readonly presenterDisplayName: string;
  readonly contentType: 'SCREEN' | 'WINDOW' | 'TAB';
  readonly startedAt: string;
  readonly replacedShareEventId: string | null;
}

/** A pending request — emitted to the STAFF room only (default-deny on the wire). */
export interface ShareRequestPayload {
  readonly meetingId: string;
  readonly shareEventId: string;
  readonly requesterParticipantId: string;
  readonly requesterDisplayName: string;
  readonly requestedAt: string;
}
