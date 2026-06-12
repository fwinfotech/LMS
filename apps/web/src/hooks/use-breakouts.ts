import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * T073 — the breakout control data layer (US1–US8). Every call goes through the
 * generated `@repo/api-client` only (Article XIX); the breakout-control server
 * state (the authoritative layout + the caller's own placement + credential) lives
 * in TanStack Query. The control plane is authoritative for membership, the timer,
 * and who may act; these hooks render the typed state and post the authorized
 * writes — the client never authorizes. The session socket (`use-session-socket`)
 * invalidates these queries on each committed breakout delta (the socket is a hint;
 * REST is the reconciliation — FR-024). A 403 (`BREAKOUT_NOT_PERMITTED` /
 * `BREAKOUT_OBSERVE_NOT_PERMITTED`) and a 409 (`BREAKOUT_ALREADY_OPEN` /
 * `BREAKOUT_NOT_OPEN` / `BREAKOUT_CLOSED` / `BREAKOUT_TOO_FEW_ROOMS` /
 * `BREAKOUT_NO_TIMER`) surface as typed envelope errors the caller branches on by
 * `code`. The target-room media credential is never on the socket — it is read from
 * `GET …/breakouts/me` after a move/return.
 */

export type BreakoutStateDto = components['schemas']['BreakoutStateDto'];
export type BreakoutRoomDto = components['schemas']['BreakoutRoomDto'];
export type BreakoutMembershipDto = components['schemas']['BreakoutMembershipDto'];
export type BreakoutTimerDto = components['schemas']['BreakoutTimerDto'];
export type InheritedPolicyDto = components['schemas']['InheritedPolicyDto'];
export type MovePlacementDto = components['schemas']['MovePlacementDto'];
export type ReturnAllResultDto = components['schemas']['ReturnAllResultDto'];
export type AutoAssignResultDto = components['schemas']['AutoAssignResultDto'];
export type MyBreakoutPlacementDto = components['schemas']['MyBreakoutPlacementDto'];
export type BreakoutRoomMemberDto = components['schemas']['BreakoutRoomMemberDto'];
export type BreakoutTimerResponseDto = components['schemas']['BreakoutTimerResponseDto'];
export type BreakoutMemberRole = BreakoutMembershipDto['role'];
export type SharePermissionMode = InheritedPolicyDto['sharePermissionMode'];

const BREAKOUT_KEY = 'session-breakouts';
const BREAKOUT_ME_KEY = 'session-breakouts-me';

/**
 * The authoritative breakout state for the room. A host sees the rooms + the full
 * membership map; a participant sees rooms (names + counts) + the timer +
 * inherited policy (their own placement is `useMyPlacement`).
 */
export function useBreakoutState(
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
    queryKey: [BREAKOUT_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<BreakoutStateDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/breakouts', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

/**
 * The caller's OWN placement + the target-room media credential for the room the
 * server says they are in (or `roomId:null` + `mediaToken:null` when in the main
 * room — the client uses the 004 token endpoint there). Identity-scoped to the
 * caller's token; never another participant's. Not audited (a self-read).
 */
export function useMyPlacement(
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
    queryKey: [BREAKOUT_ME_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<MyBreakoutPlacementDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/breakouts/me', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useBreakoutInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [BREAKOUT_KEY] });
    void queryClient.invalidateQueries({ queryKey: [BREAKOUT_ME_KEY] });
  };
}

/** Open breakouts (create + name >=2 rooms) — host only (POST /breakouts). (US1) */
export function useOpenBreakouts(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      rooms: { name: string }[];
      timer?: { durationSec: number };
    }): Promise<BreakoutStateDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts', {
          params: { path: { meetingId } },
          body: {
            sessionToken: input.sessionToken,
            rooms: input.rooms,
            ...(input.timer !== undefined ? { timer: input.timer } : {}),
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Create an additional breakout room — host only (POST /breakouts/rooms). (US1) */
export function useCreateRoom(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      name: string;
    }): Promise<BreakoutRoomDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts/rooms', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Assign a participant to a breakout — host only (POST /breakouts/assign). (US1) */
export function useAssignParticipant(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      participantId: string;
      roomId: string;
    }): Promise<MovePlacementDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts/assign', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Move a participant between rooms or back to main — host only (POST /breakouts/move). (US2) */
export function useMoveParticipant(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      participantId: string;
      roomId: string | null;
    }): Promise<MovePlacementDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts/move', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Auto-assign participants across rooms — host only (POST /breakouts/auto-assign). (US5) */
export function useAutoAssign(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      strategy?: 'EVEN';
      groups?: { roomId: string; participantIds: string[] }[];
    }): Promise<AutoAssignResultDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts/auto-assign', {
          params: { path: { meetingId } },
          body: {
            sessionToken: input.sessionToken,
            ...(input.strategy !== undefined ? { strategy: input.strategy } : {}),
            ...(input.groups !== undefined ? { groups: input.groups } : {}),
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Host/assistant join a breakout to observe — VISIBLE (POST /breakouts/observe). (US4) */
export function useObserveBreakout(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      roomId: string;
    }): Promise<MyBreakoutPlacementDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/breakouts/observe', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Return everyone to the main room + close breakouts — host only, idempotent (DELETE /breakouts). (US3) */
export function useReturnAll(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: { sessionToken: string }): Promise<ReturnAllResultDto> =>
      unwrap(
        await apiClient.DELETE('/session/{meetingId}/breakouts', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Set a breakout time limit — host only (PUT /breakouts/timer). (US6) */
export function useSetTimer(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      durationSec: number;
    }): Promise<BreakoutTimerResponseDto> =>
      unwrap(
        await apiClient.PUT('/session/{meetingId}/breakouts/timer', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Extend the breakout time limit — host only (PATCH /breakouts/timer). (US6) */
export function useExtendTimer(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      extendBySec: number;
    }): Promise<BreakoutTimerResponseDto> =>
      unwrap(
        await apiClient.PATCH('/session/{meetingId}/breakouts/timer', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Clear the breakout timer — host only; breakouts stay open (DELETE /breakouts/timer). (US6) */
export function useClearTimer(meetingId: string) {
  const invalidate = useBreakoutInvalidation();
  return useMutation({
    mutationFn: async (input: { sessionToken: string }): Promise<BreakoutTimerResponseDto> =>
      unwrap(
        await apiClient.DELETE('/session/{meetingId}/breakouts/timer', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

export const breakoutQueryKeys = { state: BREAKOUT_KEY, me: BREAKOUT_ME_KEY } as const;
