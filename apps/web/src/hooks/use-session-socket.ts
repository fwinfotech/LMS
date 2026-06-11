import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { apiBaseUrl } from './use-auth';
import { sessionQueryKeys } from './use-session-room';

/**
 * T077 — session real-time push hook (R8/R12). A thin `socket.io-client`
 * connection to the push-only `/session` namespace: it subscribes to the meeting
 * room, sends periodic heartbeats (so the reconcile sweeper does not drop a live
 * participant), and on each committed delta INVALIDATES the TanStack Query cache
 * so the room/roster refetch the authoritative REST state (the socket is a hint;
 * REST is the reconciliation). The socket carries NO mutations.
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

    socket.on('connect', () => {
      socket.emit('session:subscribe', { meetingId });
    });
    for (const event of DELTA_EVENTS) {
      socket.on(event, invalidate);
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
