import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { apiBaseUrl } from './use-auth';
import { sessionQueryKeys } from './use-session-room';
import { shareQueryKeys } from './use-screen-share';
import { chatQueryKeys } from './use-chat';

/**
 * T077/T053 — session real-time push hook (R8/R12, US1–US4). A thin
 * `socket.io-client` connection to the push-only `/session` namespace: it
 * subscribes to the meeting room, sends periodic heartbeats (so the reconcile
 * sweeper does not drop a live participant), and on each committed delta
 * INVALIDATES the TanStack Query cache so the room/roster/share-state refetch the
 * authoritative REST state (the socket is a hint; REST is the reconciliation). The
 * socket carries NO mutations.
 *
 * Optional: when no token is available or realtime is disabled, this hook is a
 * no-op and the REST poll remains the fallback (FR-030). Tests exercise the views
 * on MSW + fixtures (no live socket).
 */

const DELTA_EVENTS = [
  'session:participant_joined',
  'session:participant_state',
  'session:participant_left',
  'session:mode_changed',
  'session:room_state',
  'session:roster_reconciled',
] as const;

/**
 * The four screen-share push events (feature 005, push-only — not in the OpenAPI
 * contract). Each invalidates the share-state query so the room/host views refetch
 * `GET /session/:meetingId/share`. `share_request` rides the staff room only (the
 * host receives another participant's request; participants never do — default-deny
 * on the wire). Spotlight changes ride `share_state` (no separate event).
 */
const SHARE_DELTA_EVENTS = [
  'session:share_state',
  'session:share_started',
  'session:share_stopped',
  'session:share_request',
] as const;

/**
 * The five chat push events (feature 006, push-only — not in the OpenAPI contract).
 * Each invalidates the chat history/state query so the room views refetch the
 * authoritative `GET /session/:meetingId/chat` (reconcile by message id, SC-002).
 * `chat:private` rides the sender's + recipient's identity rooms only (a non-party
 * never receives it — the server-side private scope, SC-005).
 */
const CHAT_DELTA_EVENTS = [
  'chat:message',
  'chat:announcement',
  'chat:private',
  'chat:state',
  'chat:deleted',
] as const;

export interface SessionSocketOptions {
  meetingId: string | null;
  /** The session/access token for the handshake. */
  token: string | null;
  enabled?: boolean;
  /** Heartbeat interval in ms (kept under the reconnect window). */
  heartbeatMs?: number;
}

export function useSessionSocket({
  meetingId,
  token,
  enabled = true,
  heartbeatMs = 20000,
}: SessionSocketOptions): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || meetingId === null || token === null || token === '') return;

    const socket: Socket = io(`${apiBaseUrl}/session`, {
      auth: { token },
      autoConnect: true,
      transports: ['websocket'],
    });

    const invalidate = (): void => {
      void queryClient.invalidateQueries({ queryKey: [sessionQueryKeys.room] });
    };
    // A share delta reconciles the share-state query (the room/host share views).
    const invalidateShare = (): void => {
      void queryClient.invalidateQueries({ queryKey: [shareQueryKeys.share] });
    };
    // A chat delta reconciles the chat history query (the room chat panel).
    const invalidateChat = (): void => {
      void queryClient.invalidateQueries({ queryKey: [chatQueryKeys.chat] });
    };

    socket.on('connect', () => {
      socket.emit('session:subscribe', { meetingId });
    });
    for (const event of DELTA_EVENTS) {
      socket.on(event, invalidate);
    }
    for (const event of SHARE_DELTA_EVENTS) {
      socket.on(event, invalidateShare);
    }
    for (const event of CHAT_DELTA_EVENTS) {
      socket.on(event, invalidateChat);
    }

    const heartbeat = setInterval(() => {
      if (socket.connected) socket.emit('session:heartbeat', {});
    }, heartbeatMs);

    return () => {
      clearInterval(heartbeat);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [enabled, meetingId, token, heartbeatMs, queryClient]);
}
