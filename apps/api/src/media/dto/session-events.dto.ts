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

/**
 * Feature 006 — chat realtime delta payloads shared by the
 * {@link SessionRealtimePort} and the socket.io gateway
 * (contracts/chat-realtime.md). PII-minimal: author display name + scope only; a
 * private body is delivered ONLY to the parties' identity rooms (server-side
 * scope), never to the room. The committed REST write is authoritative — these are
 * cache-invalidation/append signals reconciled by message id (FR-002/SC-002).
 */

/** One chat message pushed to the room (ROOM/ANNOUNCEMENT) or identity rooms (PRIVATE). */
export interface ChatMessagePayload {
  readonly id: string;
  readonly scope: 'ROOM' | 'ANNOUNCEMENT' | 'PRIVATE';
  readonly author: {
    readonly resolvedIdentityKey: string;
    readonly displayName: string;
    readonly role: string;
  };
  readonly body: string | null;
  readonly fileRef: string | null;
  readonly recipients:
    | readonly { readonly resolvedIdentityKey: string; readonly role: string }[]
    | null;
  readonly createdAt: string;
  readonly correlationId: string;
}

/** The committed chat-control state delta (announce/private policy + pinned message). */
export interface ChatStateDelta {
  readonly meetingId: string;
  readonly announceMode: 'HOST_ONLY' | 'HOST_AND_ASSISTANT';
  readonly allowHostParticipantPrivate: boolean;
  readonly allowAssistantParticipantPrivate: boolean;
  readonly pinnedMessageId: string | null;
}

/** A message was tombstoned (moderation OR retention) — the content vanished. */
export interface ChatDeletedPayload {
  readonly messageId: string;
  readonly state: 'TOMBSTONED';
  readonly scope: 'ROOM' | 'ANNOUNCEMENT' | 'PRIVATE';
  readonly deletedByActor: string;
  readonly deletedAt: string;
}

/**
 * Feature 007 — breakout realtime delta payloads shared by the
 * {@link SessionRealtimePort} and the socket.io gateway
 * (contracts/breakout-realtime.md). All are PII-minimal: ids + state + room names
 * only, NEVER breakout content and NEVER a media token (the credential is fetched
 * over REST via GET …/breakouts/me — never sent over the socket). Membership-scoped
 * events (moved/closing-warning/returned) target the affected identity rooms only.
 */

/** The committed breakout layout — the whole room (the membershipMap only on the :staff copy). */
export interface BreakoutStateDelta {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly rooms: readonly {
    readonly id: string;
    readonly name: string;
    readonly status: 'OPEN' | 'CLOSED';
    readonly memberCount: number;
  }[];
  readonly timer: { readonly endsAt: string; readonly closingWarningAt: string | null } | null;
  /** Present ONLY on the staff-room copy (host detail; never the public channel, FR-015). */
  readonly membershipMap?: readonly {
    readonly participantId: string;
    readonly roomId: string | null;
    readonly role: 'MEMBER' | 'OBSERVER';
  }[];
}

/** A participant/observer was placed/moved → their identity room ONLY (server-side scope). */
export interface BreakoutMovedPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly role: 'MEMBER' | 'OBSERVER';
  readonly reason: 'assigned' | 'moved' | 'observer_joined';
}

/** The closing-warning before a timed auto-return → the members' identity rooms. */
export interface BreakoutClosingWarningPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly endsAt: string;
  readonly graceSec: number;
}

/** Everyone returned to main → the returned members' identity rooms (or whole-room layout flip). */
export interface BreakoutReturnedPayload {
  readonly meetingId: string;
  readonly breakoutSessionId: string;
  readonly reason: 'host_return_all' | 'timer_expired' | 'parent_ended';
}

/**
 * Feature 008 — the recording-indicator delta shared by the
 * {@link SessionRealtimePort} and the socket.io gateway
 * (contracts/recording-realtime.md). The room-level truth (matches
 * RecordingStateDto from the REST read), carrying NO media, NO content, NO token.
 * Broadcast on start, on stop, on a server-authoritative resolve, and as part of
 * the full room snapshot on (re)subscribe so a LATE JOINER reflects current state
 * (FR-002/FR-003) — the indicator is never suppressed while recording is active.
 */
export interface RecordingStateDelta {
  readonly meetingId: string;
  readonly recordingActive: boolean;
  readonly activeRecordingId: string | null;
  readonly consentNoticeKey: string | null;
  readonly at: string;
}

/**
 * Feature 027 — in-meeting moderation realtime payloads shared by the
 * {@link SessionRealtimePort} and the socket.io gateway. PII-minimal: ids + state
 * only, NEVER the abuse note and NEVER message content (FR-006). Force-mute reuses
 * the existing `participantState` delta (micMuted flip) and eject reuses
 * `participantLeft` (the participant is gone); these add the hand-raise queue
 * signals and the staff abuse-report notification.
 */

/** A hand-raise was raised — emitted to the STAFF room ONLY (default-deny on the wire). */
export interface HandRaisePayload {
  readonly meetingId: string;
  readonly handRaiseId: string;
  readonly raiserParticipantId: string | null;
  readonly state: 'RAISED' | 'ACKNOWLEDGED' | 'LOWERED' | 'DISMISSED';
  readonly raisedAt: string;
}

/** An abuse report was filed — emitted to the STAFF room ONLY (never the note). */
export interface AbuseReportedPayload {
  readonly meetingId: string;
  readonly reportId: string;
  readonly category: 'HARASSMENT' | 'HATE_SPEECH' | 'SEXUAL_CONTENT' | 'SELF_HARM' | 'SPAM' | 'OTHER';
  readonly createdAt: string;
}

/**
 * Feature 030 — the privilege/seal indicator delta. Broadcast to the WHOLE room on a
 * privilege mark-open / mark-close and on a seal / unseal so the indicator is NEVER
 * silent (the recording-indicator precedent). PII-free: ids + booleans only — NEVER the
 * privilege label free text. `privilegeOpen` reflects whether an interval is currently
 * OPEN; `sealed` reflects the sealed-session status.
 */
export interface PrivilegeStateDelta {
  readonly meetingId: string;
  readonly privilegeOpen: boolean;
  readonly activeIntervalId: string | null;
  readonly sealed: boolean;
  readonly at: string;
}

/**
 * Feature 038 — in-session engagement realtime delta payloads shared by the
 * {@link SessionRealtimePort} and the socket.io gateway. PII-minimal by intent —
 * but UNLIKE the moderation/abuse payloads these DO carry the host-authored display
 * text (the poll prompt + option labels + the question/answer text) because that
 * text IS the live UI the room must render; what they NEVER carry is the quiz
 * `isCorrect` flag while a poll is OPEN (stripped until CLOSED, FR-004) and there is
 * NO per-participant reaction frame (only the window aggregate, FR-006).
 */

/** A poll's lifecycle delta → the whole room. While OPEN, options carry NO isCorrect and NO tally. */
export interface PollStatePayload {
  readonly meetingId: string;
  readonly pollId: string;
  readonly kind: 'POLL' | 'QUIZ';
  readonly state: 'DRAFT' | 'OPEN' | 'CLOSED';
  readonly prompt: string;
  readonly options: readonly {
    readonly optionId: string;
    readonly label: string;
    readonly ordinal: number;
  }[];
  readonly at: string;
}

/** A poll's results → the whole room on CLOSE (the tally + the revealed correct answers, FR-004). */
export interface PollResultsPayload {
  readonly meetingId: string;
  readonly pollId: string;
  readonly kind: 'POLL' | 'QUIZ';
  readonly totalVotes: number;
  readonly options: readonly {
    readonly optionId: string;
    readonly label: string;
    readonly ordinal: number;
    readonly voteCount: number;
    readonly isCorrect: boolean;
  }[];
  readonly at: string;
}

/** A Q&A question delta (asked / upvoted / answered / dismissed) → the whole room. */
export interface QaQuestionPayload {
  readonly meetingId: string;
  readonly questionId: string;
  readonly state: 'OPEN' | 'ANSWERED' | 'DISMISSED';
  readonly body: string;
  readonly upvoteCount: number;
  readonly answerText: string | null;
  readonly at: string;
}

/** A reaction burst → the whole room (the AGGREGATE window count only — no identity, FR-006). */
export interface ReactionBurstPayload {
  readonly meetingId: string;
  readonly reaction:
    | 'THUMBS_UP'
    | 'HEART'
    | 'CLAP'
    | 'LAUGH'
    | 'SURPRISED'
    | 'CONFUSED';
  readonly windowCount: number;
  readonly windowStartedAt: string;
}
