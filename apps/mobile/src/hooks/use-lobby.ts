import { useEffect } from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from '../lib/api-client';
import { apiBaseUrl } from '../lib/app-config';
import { unwrap, unwrapVoid } from '../lib/api-error';
import { getAccessToken } from '../context/session-store';
import { connectLobby } from '../lib/lobby-socket';

/**
 * Mobile lobby data layer (feature 003, US1/US2/US3). Mirrors apps/web's
 * use-lobby + use-lobby-socket. Every call goes through the generated
 * `@repo/api-client` only (Article XIX); server state lives in TanStack Query.
 * Admission truth is server-authoritative — these hooks never decide whether
 * someone is admitted.
 *
 * Two planes:
 *  - the **public** participant plane (begin waiting / poll own status / leave)
 *    authorized by the feature-002 session token in the body / Authorization;
 *  - the **member** host/assistant plane (`@OrgScoped`) for the queue, admit,
 *    deny, and room lock/unlock/host-present.
 */

export type ArrivalSelfDto = components['schemas']['ArrivalSelfDto'];
export type ArrivalViewDto = components['schemas']['ArrivalViewDto'];
export type RoomStateDto = components['schemas']['RoomStateDto'];
export type ArrivalState = ArrivalSelfDto['state'];

const QUEUE_KEY = 'lobby-queue';
const ROOM_KEY = 'lobby-room';
const SELF_KEY = 'lobby-self';

// ── Member (host / assistant) plane ──────────────────────────────────────────

/** The live FIFO waiting queue plus room state, role-projected server-side. */
export function useLobbyQueue(orgId: string | null, meetingId: string | null) {
  return useQuery({
    queryKey: [QUEUE_KEY, orgId, meetingId],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId: meetingId ?? '' },
              query: {},
            },
          },
        ),
      ),
  });
}

function useQueueInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [QUEUE_KEY] });
    void queryClient.invalidateQueries({ queryKey: [ROOM_KEY] });
  };
}

/** Admit a waiting arrival (idempotent; 409 NOT_WAITING/ROOM_LOCKED typed). */
export function useAdmitArrival(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async (arrivalId: string) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/admit',
          {
            params: { path: { orgId: orgId ?? '', meetingId, arrivalId } },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Deny a waiting arrival (optional reason, audit-only — not shown to arrival). */
export function useDenyArrival(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async (input: { arrivalId: string; reason?: string }) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/deny',
          {
            params: {
              path: {
                orgId: orgId ?? '',
                meetingId,
                arrivalId: input.arrivalId,
              },
            },
            body: input.reason === undefined ? {} : { reason: input.reason },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Lock the room — new arrivals refused ROOM_LOCKED (409 if no host present). */
export function useLockRoom(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/room/lock',
          { params: { path: { orgId: orgId ?? '', meetingId } } },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Unlock the room — normal admission resumes (idempotent). */
export function useUnlockRoom(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/room/unlock',
          { params: { path: { orgId: orgId ?? '', meetingId } } },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Mark a host present (enables the lock control + notification fan-in). */
export function useMarkHostPresent(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async () =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/room/host-present',
          { params: { path: { orgId: orgId ?? '', meetingId } } },
        ),
      ),
    onSuccess: invalidate,
  });
}

// ── Public (participant / link-host) plane ───────────────────────────────────

/**
 * Begin (or resume) waiting. The admission engine runs server-side and the
 * response carries the typed outcome (WAITING / ADMITTED-direct / 409
 * ROOM_LOCKED / window codes). Called right after the 002 participant join.
 */
export function useBeginArrival() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      reasonForVisit?: string;
    }): Promise<ArrivalSelfDto> =>
      unwrap(
        await apiClient.POST('/lobby/arrivals', {
          body:
            input.reasonForVisit === undefined
              ? { sessionToken: input.sessionToken }
              : {
                  sessionToken: input.sessionToken,
                  reasonForVisit: input.reasonForVisit,
                },
        }),
      ).arrival,
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [SELF_KEY] }),
  });
}

/**
 * Poll own waiting status — the REST fallback for the socket, and the call that
 * refreshes `lastSeenAt` so a live participant is not idle-swept. Enabled only
 * while a session token is held; polls every few seconds so the waiting view
 * flips to admitted/denied without a reload.
 */
export function useOwnArrival(
  sessionToken: string | null,
  options: { pollMs?: number; enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) && sessionToken !== null && sessionToken !== '';
  return useQuery({
    queryKey: [SELF_KEY, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 4000,
    queryFn: async (): Promise<ArrivalSelfDto> =>
      unwrap(
        await apiClient.GET('/lobby/arrivals/me', {
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ).arrival,
  });
}

/** Voluntarily abandon the waiting room (best-effort; idempotent 204). */
export function useLeaveArrival() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sessionToken: string): Promise<void> => {
      unwrapVoid(
        await apiClient.POST('/lobby/arrivals/leave', {
          body: { sessionToken },
        }),
      );
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [SELF_KEY] }),
  });
}

// ── Real-time push (mockable boundary) ───────────────────────────────────────

export interface LobbySocketOptions {
  orgId: string | null;
  meetingId: string | null;
  /** Override the auth token (defaults to the member access token). */
  token?: string | null;
  /** Disable the connection (e.g. when the realtime plane is off). */
  enabled?: boolean;
}

/**
 * Subscribes to the push-only lobby channel through the mockable boundary
 * (`connectLobby`). On each committed delta it invalidates the TanStack Query
 * cache so the console / waiting view refetch the authoritative REST state — the
 * socket is a hint; REST is the reconciliation. Inert when no token is available
 * (the REST poll remains the fallback). The native transport runs on a capable
 * host; jest injects a fake connection via the boundary.
 */
export function useLobbySocket({
  orgId,
  meetingId,
  token,
  enabled = true,
}: LobbySocketOptions): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || orgId === null || meetingId === null) return;
    const authToken = token ?? getAccessToken();
    if (authToken === null) return;
    const connection = connectLobby({
      baseUrl: apiBaseUrl,
      token: authToken,
      meetingId,
      onDelta: () => {
        void queryClient.invalidateQueries({ queryKey: [QUEUE_KEY] });
        void queryClient.invalidateQueries({ queryKey: [ROOM_KEY] });
      },
    });
    return () => connection.close();
  }, [enabled, orgId, meetingId, token, queryClient]);
}

export const lobbyQueryKeys = {
  queue: QUEUE_KEY,
  room: ROOM_KEY,
  self: SELF_KEY,
} as const;
