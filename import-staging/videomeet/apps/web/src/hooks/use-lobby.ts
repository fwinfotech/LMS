import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap, unwrapVoid } from '../lib/api-error';

/**
 * T036/T048/T067/T071/T077/T086 — web lobby data layer (US1/US2/US3/US5/US6/
 * US4). Every call goes through the generated `@repo/api-client` only
 * (Article XIX); server state lives in TanStack Query. Admission truth is
 * server-authoritative — these hooks never decide whether someone is admitted.
 *
 * Two planes:
 *  - the **public** participant plane (begin waiting / poll own status / leave)
 *    authenticated by the feature-002 session token in the request body/header;
 *  - the **member** host/assistant plane (`@OrgScoped`) for the queue, admit,
 *    deny, flag, override, and room lock/unlock/host-present.
 */

export type ArrivalSelfDto = components['schemas']['ArrivalSelfDto'];
export type ArrivalViewDto = components['schemas']['ArrivalViewDto'];
export type ArrivalFlagDto = components['schemas']['ArrivalFlagDto'];
export type RoomStateDto = components['schemas']['RoomStateDto'];
export type MediaHandoffDto = components['schemas']['MediaHandoffDto'];
export type ArrivalState = ArrivalSelfDto['state'];
export type InviteStatus = ArrivalSelfDto['inviteStatus'];
export type DecisionKind =
  components['schemas']['ArrivalDecisionDto']['kind'];

const QUEUE_KEY = 'lobby-queue';
const SELF_KEY = 'lobby-self';

// ── Member (host / assistant) plane ──────────────────────────────────────────

/**
 * The live FIFO waiting queue plus room state, role-projected server-side
 * (the assistant projection omits the intake summary — FR-024). `?include`
 * adds recently-decided rows for the host's session timeline (US7-AS2).
 */
export function useLobbyQueue(
  orgId: string | null,
  meetingId: string | null,
  options: { includeDecided?: boolean } = {},
) {
  const includeDecided = options.includeDecided ?? false;
  return useQuery({
    queryKey: [QUEUE_KEY, orgId, meetingId, includeDecided],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId: meetingId ?? '' },
              query: includeDecided ? { include: 'decided' } : {},
            },
          },
        ),
      ),
  });
}

/** Read-only room state (lock/policy/host-presence) for the console header. */
export function useLobbyRoom(orgId: string | null, meetingId: string | null) {
  return useQuery({
    queryKey: ['lobby-room', orgId, meetingId],
    enabled: orgId !== null && meetingId !== null,
    queryFn: async () =>
      unwrap(
        await apiClient.GET(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/room',
          {
            params: { path: { orgId: orgId ?? '', meetingId: meetingId ?? '' } },
          },
        ),
      ),
  });
}

function useQueueInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [QUEUE_KEY] });
    void queryClient.invalidateQueries({ queryKey: ['lobby-room'] });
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
              path: { orgId: orgId ?? '', meetingId, arrivalId: input.arrivalId },
            },
            body: input.reason === undefined ? {} : { reason: input.reason },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Annotate an arrival for the host's attention (assistant or host). */
export function useFlagArrival(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async (input: { arrivalId: string; note: string }) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/flag',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId, arrivalId: input.arrivalId },
            },
            body: { note: input.note },
          },
        ),
      ),
    onSuccess: invalidate,
  });
}

/** Host override of an assistant's decision — host always wins (SC-008). */
export function useOverrideArrival(orgId: string | null, meetingId: string) {
  const invalidate = useQueueInvalidation();
  return useMutation({
    mutationFn: async (input: {
      arrivalId: string;
      outcome: 'ADMIT' | 'DENY';
      reason?: string;
    }) =>
      unwrap(
        await apiClient.POST(
          '/orgs/{orgId}/meetings/{meetingId}/lobby/arrivals/{arrivalId}/override',
          {
            params: {
              path: { orgId: orgId ?? '', meetingId, arrivalId: input.arrivalId },
            },
            body:
              input.reason === undefined
                ? { outcome: input.outcome }
                : { outcome: input.outcome, reason: input.reason },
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
 * Poll own waiting status — the REST fallback for the socket, and the call
 * that refreshes `lastSeenAt` so a live participant is not idle-swept (R12).
 * Enabled only while a session token is held; polls every few seconds so the
 * waiting view flips to admitted/denied without a reload.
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

/** Query keys exported so the socket push hook can invalidate them (T093). */
export const lobbyQueryKeys = { queue: QUEUE_KEY, self: SELF_KEY } as const;
