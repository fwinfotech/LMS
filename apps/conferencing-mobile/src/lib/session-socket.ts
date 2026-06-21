/**
 * Mockable real-time session boundary for the mobile client (mirrors apps/web's
 * use-session-socket intent). The push channel (socket.io / native WebSocket) is
 * a native-runtime concern that cannot run on this Windows JS host, so it lives
 * behind this seam: the default factory returns an inert connection (a no-op) and
 * the REST polls in the session hooks remain the authoritative fallback (FR-030).
 * Tests inject a fake connection through `connectSession` to drive the
 * cache-invalidation path without a live socket.
 *
 * The channel carries NO mutations — on each committed delta it calls the matching
 * `on*` callback so the caller can invalidate the TanStack Query cache and refetch
 * the authoritative REST state (the socket is a hint; REST is the reconciliation).
 */

export interface SessionConnection {
  /** Tear down the connection (idempotent). */
  close: () => void;
}

export interface SessionConnectOptions {
  baseUrl: string;
  token: string;
  meetingId: string;
  /** A room/roster/mode delta — re-read the session-room REST state. */
  onRoomDelta: () => void;
  /** A screen-share delta — re-read the share-state REST. */
  onShareDelta: () => void;
  /** A chat delta — re-read the chat-history REST. */
  onChatDelta: () => void;
  /** A breakout delta — re-read the breakout-state + my-placement REST. */
  onBreakoutDelta: () => void;
  /** A recording delta — re-read the recording-state REST (indicator flips). */
  onRecordingDelta: () => void;
}

/** The push-only delta event names the gateway emits (parity with apps/web). */
export const SESSION_DELTA_EVENTS = {
  room: [
    'session:participant_joined',
    'session:participant_state',
    'session:participant_left',
    'session:mode_changed',
    'session:room_state',
    'session:roster_reconciled',
  ],
  share: [
    'session:share_state',
    'session:share_started',
    'session:share_stopped',
    'session:share_request',
  ],
  chat: ['chat:message', 'chat:announcement', 'chat:private', 'chat:state', 'chat:deleted'],
  breakout: [
    'session:breakout_state',
    'session:breakout_moved',
    'session:breakout_closing_warning',
    'session:breakout_returned',
  ],
  recording: ['recording_state'],
} as const;

/**
 * Default boundary implementation: a no-op connection. The native socket
 * transport is wired on a capable host; until then the REST polls drive the UI.
 * The callbacks are referenced so the signature stays honest and lint-clean.
 */
export function connectSession(options: SessionConnectOptions): SessionConnection {
  void options;
  return {
    close: () => undefined,
  };
}
