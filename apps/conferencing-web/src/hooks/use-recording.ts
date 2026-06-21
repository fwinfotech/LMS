import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T063 — the recording control data layer (US1/US2). Every call goes through the
 * generated `@repo/conferencing-api-client` only (Article XIX). The room-level recording state
 * (the always-visible indicator truth + the late-joiner read) and the host
 * start/stop mutations live in TanStack Query; the control plane is authoritative
 * for who may record and whether the consent gate is satisfied — these hooks render
 * the typed state and post the authorized writes (the client never authorizes). The
 * session socket (`use-session-socket`) invalidates this query on each committed
 * `recording_state` delta (the socket is a hint; REST is the reconciliation). A 403
 * (`RECORDING_NOT_PERMITTED` → disable the toggle; `CONSENT_NOT_SATISFIED` → surface
 * the consent requirement) and a 409 (`RECORDING_ALREADY_ACTIVE`/`RECORDING_NOT_ACTIVE`
 * → refetch the state) surface as typed envelope errors the caller branches on by code.
 */

export type RecordingStateDto = components['schemas']['RecordingStateDto'];
export type RecordingDto = components['schemas']['RecordingDto'];

const RECORDING_STATE_KEY = 'session-recording-state';

/**
 * The authoritative room recording state (drives the always-visible indicator on
 * join — a participant entering an already-recording session immediately sees it,
 * FR-003). Not audited (a self-read of the not-secret indicator).
 */
export function useRecordingState(
  sessionToken: string | null,
  meetingId: string | null,
  options: { pollMs?: number; enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) && sessionToken !== null && sessionToken !== '' && meetingId !== null;
  return useQuery({
    queryKey: [RECORDING_STATE_KEY, meetingId, sessionToken],
    enabled,
    refetchInterval: options.pollMs ?? 5000,
    queryFn: async (): Promise<RecordingStateDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/recording', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useRecordingInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [RECORDING_STATE_KEY] });
  };
}

/** Start recording — host only, consent-gated (POST …/recording/start). (US1/US2) */
export function useStartRecording(meetingId: string) {
  const invalidate = useRecordingInvalidation();
  return useMutation({
    mutationFn: async (input: { sessionToken: string }): Promise<RecordingDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/recording/start', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

/** Stop recording — host only; finalize + clear the indicator (POST …/recording/stop). (US1) */
export function useStopRecording(meetingId: string) {
  const invalidate = useRecordingInvalidation();
  return useMutation({
    mutationFn: async (input: { sessionToken: string }): Promise<RecordingDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/recording/stop', {
          params: { path: { meetingId } },
          body: input,
        }),
      ),
    onSuccess: invalidate,
  });
}

export const recordingQueryKeys = { state: RECORDING_STATE_KEY } as const;
