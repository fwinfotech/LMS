import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * Mobile A/V session control data layer (feature 004, US1/US2/US4/US6). Mirrors
 * apps/web's use-media-token + use-session-room. Every call goes through the
 * generated `@repo/conferencing-api-client` only (Article XIX); server state lives in TanStack
 * Query. Room mode + the mute/camera roster are server-authoritative — these
 * hooks render the typed state and post self-only / host-only writes; the media
 * plane (the SFU connection) is the `lib/media-room` boundary, NOT TanStack Query.
 * A 403 (`NOT_ADMITTED` → back to lobby; `CONSENT_REQUIRED` → consent gate;
 * `PERMISSION_DENIED` → host-only refusal) surfaces as a typed envelope the
 * caller branches on by `code` — the client never authorizes.
 */

export type MediaTokenResponseDto = components['schemas']['MediaTokenResponseDto'];
export type SessionRoomDto = components['schemas']['SessionRoomDto'];
export type RosterEntryDto = components['schemas']['RosterEntryDto'];
export type RoomModeDto = components['schemas']['RoomModeDto'];
export type MediaRoomMode = SessionRoomDto['mode'];

const ROOM_KEY = 'session-room';

/** Mint a media credential for an admitted participant (POST /session/media-token). */
export function useMintMediaToken() {
  return useMutation({
    mutationFn: async (sessionToken: string): Promise<MediaTokenResponseDto> =>
      unwrap(
        await apiClient.POST('/session/media-token', {
          body: { sessionToken },
        }),
      ),
  });
}

/** The participant's authoritative room view (mode + self role + roster). */
export function useSessionRoom(
  sessionToken: string | null,
  meetingId: string | null,
  options: { pollMs?: number; enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) && sessionToken !== null && sessionToken !== '' && meetingId !== null;
  return useQuery({
    queryKey: [ROOM_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<SessionRoomDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/room', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useRoomInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [ROOM_KEY] });
  };
}

/**
 * Connect-confirmation / reconnect liveness (POST /session/:meetingId/connect):
 * CONNECTING → CONNECTED (default) or report a transient RECONNECTING; carries
 * hasMicCapability for a listen-only participant (FR-001/FR-017).
 */
export function useConfirmConnect(meetingId: string) {
  const invalidate = useRoomInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      connectionState?: 'CONNECTED' | 'RECONNECTING';
      hasMicCapability?: boolean;
    }): Promise<RosterEntryDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/connect', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/**
 * Update OWN media state (PATCH /session/:meetingId/self): mute/camera/noise.
 * Self-only — there is no path to change another participant's state (FR-004).
 */
export function useUpdateSelf(meetingId: string) {
  const invalidate = useRoomInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      micMuted?: boolean;
      cameraOn?: boolean;
      audioFirst?: boolean;
      qualityLevel?: RosterEntryDto['qualityLevel'];
      noiseSuppression?: boolean;
    }): Promise<RosterEntryDto> =>
      unwrap(
        await apiClient.PATCH('/session/{meetingId}/self', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Set the room mode — host only (POST /session/:meetingId/mode). */
export function useSetRoomMode(meetingId: string) {
  const invalidate = useRoomInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      mode: MediaRoomMode;
      expectedMode?: MediaRoomMode;
    }): Promise<RoomModeDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/mode', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Clean leave (POST /session/:meetingId/leave, 204 idempotent). */
export function useLeaveSession(meetingId: string) {
  const invalidate = useRoomInvalidation();
  return useMutation({
    mutationFn: async (sessionToken: string): Promise<void> => {
      unwrapVoid(
        await apiClient.POST('/session/{meetingId}/leave', {
          params: { path: { meetingId } },
          body: { sessionToken },
        }),
      );
    },
    onSuccess: invalidate,
  });
}

export const sessionQueryKeys = { room: ROOM_KEY } as const;
