import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';

import { apiBaseUrl, getSession } from './use-auth';
import { lobbyQueryKeys } from './use-lobby';

/**
 * T093 — lobby real-time push hook (US-realtime, R1/R14). A thin
 * `socket.io-client` connection to the push-only `/lobby` namespace: it
 * subscribes to the meeting room and, on each committed delta, **invalidates
 * the TanStack Query cache** so the host console / waiting view refetch the
 * authoritative REST state (the socket is a hint; REST is the reconciliation —
 * FR-033/SC-002). The socket carries NO mutations.
 *
 * The realtime layer is optional: when no token is available, or the gateway
 * is disabled, this hook is a no-op and the REST poll remains the fallback
 * (FR-021). Component tests exercise the views on MSW + fixtures (no live
 * socket — T094 drives the invalidation path directly).
 */

/** The push-only events the gateway emits (realtime.md). */
const DELTA_EVENTS = [
  'lobby:arrival_waiting',
  'lobby:arrival_decided',
  'lobby:arrival_left',
  'lobby:room_changed',
  'lobby:flag_added',
] as const;

export interface LobbySocketOptions {
  orgId: string | null;
  meetingId: string | null;
  /** Override the auth token (defaults to the member access token). */
  token?: string | null;
  /** Disable the connection (e.g. when the realtime plane is off). */
  enabled?: boolean;
}

export function useLobbySocket({
  orgId,
  meetingId,
  token,
  enabled = true,
}: LobbySocketOptions): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled || orgId === null || meetingId === null) return;
    const authToken = token ?? getSession()?.accessToken ?? null;
    if (authToken === null) return;

    const socket: Socket = io(`${apiBaseUrl}/lobby`, {
      auth: { token: authToken },
      autoConnect: true,
      transports: ['websocket'],
    });

    const invalidate = (): void => {
      void queryClient.invalidateQueries({ queryKey: [lobbyQueryKeys.queue] });
      void queryClient.invalidateQueries({ queryKey: ['lobby-room'] });
    };

    socket.on('connect', () => {
      socket.emit('lobby:subscribe', { meetingId });
    });
    for (const event of DELTA_EVENTS) {
      socket.on(event, invalidate);
    }

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [enabled, orgId, meetingId, token, queryClient]);
}
