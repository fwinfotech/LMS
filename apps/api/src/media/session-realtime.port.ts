import type {
  AbuseReportedPayload,
  BreakoutClosingWarningPayload,
  BreakoutMovedPayload,
  BreakoutReturnedPayload,
  BreakoutStateDelta,
  ChatDeletedPayload,
  ChatMessagePayload,
  ChatStateDelta,
  HandRaisePayload,
  ParticipantStateDelta,
  PollResultsPayload,
  PollStatePayload,
  PrivilegeStateDelta,
  QaQuestionPayload,
  ReactionBurstPayload,
  RecordingStateDelta,
  ShareRequestPayload,
  ShareStartedPayload,
  ShareStateDelta,
} from './dto/session-events.dto.js';
import type {
  RoomModeDto,
  RosterEntryDto,
  SessionRoomDto,
} from './dto/session-room.dto.js';

/**
 * T018 — the real-time transport seam (R8, contracts/session-realtime.md). The
 * media services publish committed REST deltas through this port; the default
 * adapter is the socket.io `/session` gateway (T074/T075) and tests bind a
 * recording in-memory adapter so the suite never opens a socket. The channel is
 * **push-only** — it carries no mutations (every authoritative write is a REST
 * endpoint that commits and then re-emits the committed delta).
 */
export interface SessionRealtimePort {
  /** A participant became a live roster member (CONNECTING → CONNECTED). */
  participantJoined(meetingId: string, entry: RosterEntryDto): void;
  /** A participant changed self-state or reconnect-state flipped (FR-005/FR-017). */
  participantState(meetingId: string, delta: ParticipantStateDelta): void;
  /** A participant left or was reconciled to DISCONNECTED (FR-027). */
  participantLeft(meetingId: string, participantId: string): void;
  /** The host changed the room mode — broadcast to the whole room (FR-021/SC-008). */
  modeChanged(meetingId: string, mode: RoomModeDto): void;
  /** A full snapshot, sent on (re)subscribe / after reconciliation (FR-007/SC-002). */
  roomState(meetingId: string, room: SessionRoomDto): void;
  /** The sweeper removed phantom participants (FR-027/SC-012). */
  rosterReconciled(meetingId: string, removed: string[]): void;
  // --- Feature 005 — screen-share push events (screen-share-realtime.md) ------
  /** The committed share-state delta (mode/spotlight/active-share) → whole room. */
  shareState(meetingId: string, delta: ShareStateDelta): void;
  /** A share started → whole room (the presenter + content type). */
  shareStarted(meetingId: string, payload: ShareStartedPayload): void;
  /** A share stopped → whole room. */
  shareStopped(
    meetingId: string,
    payload: { shareEventId: string; endReason: string },
  ): void;
  /** A pending request → the STAFF room ONLY (default-deny on the wire, FR-010). */
  shareRequest(meetingId: string, payload: ShareRequestPayload): void;
  // --- Feature 006 — chat push events (chat-realtime.md) ----------------------
  /** A room message was posted → whole room (FR-001). */
  chatMessage(meetingId: string, payload: ChatMessagePayload): void;
  /** An announcement was posted → whole room (FR-005). */
  chatAnnouncement(meetingId: string, payload: ChatMessagePayload): void;
  /**
   * A private message → the sender's + recipients' IDENTITY rooms ONLY
   * (server-side scope; a non-party never receives the frame, FR-008/SC-005).
   */
  chatPrivate(
    meetingId: string,
    recipientKeys: readonly string[],
    payload: ChatMessagePayload,
  ): void;
  /** The host changed policy or pin/unpin → whole room (FR-011/FR-014/FR-028). */
  chatState(meetingId: string, delta: ChatStateDelta): void;
  /**
   * A message was tombstoned (moderation OR retention) → the room for ROOM/
   * ANNOUNCEMENT, the identity rooms for a PRIVATE (FR-018). `recipientKeys`
   * null ⇒ whole room; a non-null list ⇒ those identity rooms only.
   */
  chatDeleted(
    meetingId: string,
    recipientKeys: readonly string[] | null,
    payload: ChatDeletedPayload,
  ): void;
  // --- Feature 007 — breakout push events (breakout-realtime.md) --------------
  /**
   * The committed breakout layout → the whole room; the `membershipMap` ONLY on
   * the `:staff` copy (host detail, never the public channel, FR-015).
   */
  breakoutState(meetingId: string, delta: BreakoutStateDelta): void;
  /**
   * A participant/observer was placed/moved → the affected identity room ONLY (a
   * non-member never receives the frame; the credential is NEVER on the socket).
   */
  breakoutMoved(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutMovedPayload,
  ): void;
  /** The closing-warning before a timed auto-return → the members' identity rooms. */
  breakoutClosingWarning(
    meetingId: string,
    identityKeys: readonly string[],
    payload: BreakoutClosingWarningPayload,
  ): void;
  /**
   * Everyone returned to main. `identityKeys` null ⇒ whole-room layout flip; a
   * non-null list ⇒ those returned members' identity rooms only.
   */
  breakoutReturned(
    meetingId: string,
    identityKeys: readonly string[] | null,
    payload: BreakoutReturnedPayload,
  ): void;
  // --- Feature 008 — recording push event (recording-realtime.md) -------------
  /**
   * The recording indicator changed (started/stopped/resolved) → the WHOLE room.
   * Broadcast on start, on stop, on a server-authoritative resolve (disconnect/
   * session-end/egress-failure), and as part of the full room snapshot on
   * (re)subscribe so a LATE JOINER immediately reflects current state
   * (FR-002/FR-003). The indicator is NEVER suppressed while recording is active.
   */
  recordingState(meetingId: string, delta: RecordingStateDelta): void;
  // --- Feature 027 — in-meeting moderation push events ------------------------
  /**
   * A participant raised their hand → the STAFF room ONLY (default-deny on the
   * wire — only the host/assistant queue sees the raise, FR-004). Force-mute and
   * eject reuse the existing participantState/participantLeft deltas.
   */
  handRaised(meetingId: string, payload: HandRaisePayload): void;
  /**
   * A hand-raise was lowered/acknowledged/dismissed → the WHOLE room (the raiser
   * + everyone learns the queue state changed; carries no PII).
   */
  handLowered(meetingId: string, payload: HandRaisePayload): void;
  /**
   * An abuse report was filed → the STAFF room ONLY (the note is NEVER on the wire;
   * only ids + category, FR-006).
   */
  abuseReported(meetingId: string, payload: AbuseReportedPayload): void;
  // --- Feature 030 — privilege/seal indicator push event ----------------------
  /**
   * The privilege/seal indicator changed (mark-open/mark-close/seal/unseal) → the
   * WHOLE room. Broadcast so the indicator is NEVER silent (the recording-indicator
   * precedent). PII-free: ids + booleans only, never the privilege label.
   */
  privilegeState(meetingId: string, delta: PrivilegeStateDelta): void;
  // --- Feature 038 — in-session engagement push events ------------------------
  /**
   * A poll's lifecycle changed (opened/closed) → the WHOLE room. The OPEN delta
   * carries the prompt + option labels but NEVER the quiz `isCorrect` flag (stripped
   * until CLOSED, FR-004). The gateway adapter is responsible for that stripping.
   */
  pollState(meetingId: string, payload: PollStatePayload): void;
  /**
   * A poll closed → the WHOLE room learns the results (the per-option tally + the
   * revealed correct answers, FR-004). Emitted only on CLOSE.
   */
  pollResults(meetingId: string, payload: PollResultsPayload): void;
  /**
   * A Q&A question delta (asked / upvoted / answered / dismissed) → the WHOLE room.
   * Carries the body + the upvote count + (when ANSWERED) the answer text.
   */
  qaQuestion(meetingId: string, payload: QaQuestionPayload): void;
  /**
   * A reaction burst → the WHOLE room. Carries the AGGREGATE window count only —
   * there is NO per-participant frame (reaction-aggregate-only, FR-006).
   */
  reactionBurst(meetingId: string, payload: ReactionBurstPayload): void;
}

export const SESSION_REALTIME_PORT = Symbol('SESSION_REALTIME_PORT');
