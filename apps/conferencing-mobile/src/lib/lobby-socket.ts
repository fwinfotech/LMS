/**
 * Mockable real-time lobby boundary for the mobile client (mirrors apps/web's
 * use-lobby-socket intent). The push channel (socket.io / native WebSocket) is a
 * native-runtime concern that cannot be exercised on this Windows JS host, so it
 * lives behind this seam: the default factory returns an inert connection (a
 * no-op) and the REST poll in `use-lobby` remains the authoritative fallback
 * (FR-021). Tests inject a fake connection through `connectLobby` to drive the
 * cache-invalidation path without a live socket.
 *
 * The channel carries NO mutations — on each committed delta it calls `onDelta`
 * so the caller can invalidate the TanStack Query cache and refetch the
 * authoritative REST state (the socket is a hint; REST is the reconciliation).
 */

export interface LobbyConnection {
  /** Tear down the connection (idempotent). */
  close: () => void;
}

export interface LobbyConnectOptions {
  baseUrl: string;
  token: string;
  meetingId: string;
  /** Invoked on each committed lobby delta — the caller re-reads REST state. */
  onDelta: () => void;
}

/** The push-only delta event names the gateway emits (parity with apps/web). */
export const LOBBY_DELTA_EVENTS = [
  'lobby:arrival_waiting',
  'lobby:arrival_decided',
  'lobby:arrival_left',
  'lobby:room_changed',
  'lobby:flag_added',
] as const;

/**
 * Default boundary implementation: a no-op connection. The native socket
 * transport is wired on a capable host; until then the REST poll drives the UI.
 * `onDelta` is referenced so the signature stays honest and lint-clean.
 */
export function connectLobby(options: LobbyConnectOptions): LobbyConnection {
  void options;
  return {
    close: () => undefined,
  };
}
