import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl } from '../lib/app-config';
import { connectSession } from '../lib/session-socket';
import { sessionQueryKeys } from './use-session';
import { shareQueryKeys } from './use-screen-share';
import { chatQueryKeys } from './use-chat';
import { breakoutQueryKeys } from './use-breakouts';
import { recordingQueryKeys } from './use-recording';

/**
 * Mobile session real-time push hook (features 004–008). Mirrors apps/web's
 * use-session-socket: subscribes to the push-only session channel through the
 * mockable `connectSession` boundary and, on each committed delta, INVALIDATES the
 * matching TanStack Query cache so the room/roster/share/chat/breakout/recording
 * views refetch the authoritative REST state (the socket is a hint; REST is the
 * reconciliation — FR-030). The channel carries NO mutations.
 *
 * Inert when no token is available or realtime is disabled (the REST polls remain
 * the fallback). The native transport runs on a capable host; jest injects a fake
 * connection via the boundary.
 */
export interface SessionSocketOptions {
  meetingId: string | null;
  /** The session/access token for the handshake. */
  token: string | null;
  enabled?: boolean;
}

export function useSessionSocket({
  meetingId,
  token,
  enabled = true,
}: SessionSocketOptions): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || meetingId === null || token === null || token === '') return;
    const connection = connectSession({
      baseUrl: apiBaseUrl,
      token,
      meetingId,
      onRoomDelta: () => {
        void queryClient.invalidateQueries({ queryKey: [sessionQueryKeys.room] });
      },
      onShareDelta: () => {
        void queryClient.invalidateQueries({ queryKey: [shareQueryKeys.share] });
      },
      onChatDelta: () => {
        void queryClient.invalidateQueries({ queryKey: [chatQueryKeys.chat] });
      },
      onBreakoutDelta: () => {
        void queryClient.invalidateQueries({ queryKey: [breakoutQueryKeys.state] });
        void queryClient.invalidateQueries({ queryKey: [breakoutQueryKeys.me] });
      },
      onRecordingDelta: () => {
        void queryClient.invalidateQueries({
          queryKey: [recordingQueryKeys.state],
        });
      },
    });
    return () => connection.close();
  }, [enabled, meetingId, token, queryClient]);
}
