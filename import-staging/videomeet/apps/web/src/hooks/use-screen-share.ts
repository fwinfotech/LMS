import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * T056 — the screen-share control data layer (US1/US2/US3/US4). Every call goes
 * through the generated `@repo/api-client` only (Article XIX); share-control
 * server state lives in TanStack Query. The control plane is authoritative for
 * who-may-share, the one-active-share invariant, the request flow, and the room
 * spotlight — these hooks render the typed state and post the authorized writes.
 * The media plane (the actual screen-share track) is handled by `use-livekit-room`
 * / `lib/livekit` directly, NOT here.
 *
 * Default-deny is server-computed: `ShareStateDto.canShare` tells the UI whether to
 * show the share affordance, and the server re-checks on every start (FR-006) — the
 * client never authorizes. A 403 (`SHARE_NOT_PERMITTED` / `SHARE_PERMISSION_DENIED`
 * / `SHARE_SPOTLIGHT_DENIED`) and a 409 (`ANOTHER_PARTICIPANT_SHARING` /
 * `SHARE_REQUEST_NOT_PENDING` / `ALREADY_PERMITTED`) surface as typed envelope
 * errors the caller branches on by `code`.
 */

export type ShareStateDto = components['schemas']['ShareStateDto'];
export type ActiveShareDto = components['schemas']['ActiveShareDto'];
export type PendingShareRequestDto = components['schemas']['PendingShareRequestDto'];
export type StartShareResponseDto = components['schemas']['StartShareResponseDto'];
export type ShareRequestDto = components['schemas']['ShareRequestDto'];
export type SpotlightDto = components['schemas']['SpotlightDto'];
export type SharePolicyDto = components['schemas']['SharePolicyDto'];
export type SharePermissionGrantDto = components['schemas']['SharePermissionGrantDto'];
export type ShareContentType = ActiveShareDto['contentType'];
export type SharePermissionMode = ShareStateDto['permissionMode'];

const SHARE_KEY = 'session-share';

/** The authoritative share state for the room (permission mode, active share,
 * spotlight, and — for the host — pending requests + caller capability). */
export function useShareState(
  sessionToken: string | null,
  meetingId: string | null,
  options: { pollMs?: number; enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    meetingId !== null;
  return useQuery({
    queryKey: [SHARE_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<ShareStateDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/share', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useShareInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [SHARE_KEY] });
  };
}

/** Start a share (POST /share/start) — mints the augmented publish credential.
 * The presenter then publishes the captured track via `lib/livekit`. (US1) */
export function useStartShare(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      contentType: ShareContentType;
    }): Promise<StartShareResponseDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/start', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Stop a share (POST /share/stop, 204 idempotent). Presenter stops their own;
 * host stops any by passing `shareEventId` (host override wins). (US1/US2) */
export function useStopShare(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      shareEventId?: string;
    }): Promise<void> => {
      unwrapVoid(
        await apiClient.POST('/session/{meetingId}/share/stop', {
          params: { path: { meetingId } },
          body: input,
        }),
      );
    },
    onSuccess: invalidate,
  });
}

/** Set the general share policy — host only (POST /share/permission/policy). (US2) */
export function useSetSharePolicy(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      permissionMode: SharePermissionMode;
    }): Promise<SharePolicyDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/permission/policy', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Grant a participant standing share permission — host only (US2). */
export function useGrantSharePermission(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      participantId: string;
    }): Promise<SharePermissionGrantDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/permission/grant', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Revoke a participant's standing share permission — host only (US2). */
export function useRevokeSharePermission(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      participantId: string;
    }): Promise<SharePermissionGrantDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/permission/revoke', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Request to share when not currently authorized (POST /share/request). (US3) */
export function useRequestShare(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: { sessionToken: string }): Promise<ShareRequestDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/request', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Host grants or denies one pending request individually (US3). */
export function useDecideShareRequest(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      shareEventId: string;
      decision: 'GRANT' | 'DENY';
    }): Promise<ShareRequestDto> =>
      unwrap(
        await apiClient.POST(
          '/session/{meetingId}/share/request/{shareEventId}/decision',
          {
            params: { path: { meetingId, shareEventId: input.shareEventId } },
            body: { sessionToken: input.sessionToken, decision: input.decision },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** The requester cancels their own pending request (US3). */
export function useCancelShareRequest(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      shareEventId: string;
    }): Promise<ShareRequestDto> =>
      unwrap(
        await apiClient.POST(
          '/session/{meetingId}/share/request/{shareEventId}/cancel',
          {
            params: { path: { meetingId, shareEventId: input.shareEventId } },
            body: { sessionToken: input.sessionToken },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Set / clear the room presenter spotlight — host only (POST /share/spotlight). (US4) */
export function useSetSpotlight(meetingId: string) {
  const invalidate = useShareInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      spotlightParticipantId: string | null;
    }): Promise<SpotlightDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/share/spotlight', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

export const shareQueryKeys = { share: SHARE_KEY } as const;
