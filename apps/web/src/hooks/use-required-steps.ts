import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * T059 — the in-session required-step checklist data layer (US2). The host reads
 * the meeting's required-step states and marks a step satisfied, both over the
 * generated `@repo/api-client` only (Article XIX). The session token (the 002
 * meeting_host/guest_session token) authorizes — sent as a Bearer for the read and
 * in the body for the satisfy. Enforcement is server-authoritative: a satisfy may
 * be refused with 403 `REQUIRED_STEP_BYPASS_DENIED` (the backing verdict was
 * BLOCKED) or a gated action elsewhere with 409 `REQUIRED_STEP_NOT_SATISFIED`;
 * the client surfaces those typed envelopes, it never authorizes or bypasses.
 */

export type MeetingRequiredStepDto =
  components['schemas']['MeetingRequiredStepDto'];
export type RequiredStepListDto =
  components['schemas']['RequiredStepListDto'];
export type RequiredStepTypeDto = MeetingRequiredStepDto['stepType'];

const REQUIRED_STEPS_KEY = 'session-required-steps';

/** The meeting's required-step states (the host checklist). Not audited (a self-read). */
export function useRequiredSteps(
  sessionToken: string | null,
  meetingId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) &&
    sessionToken !== null &&
    sessionToken !== '' &&
    meetingId !== null;
  return useQuery({
    queryKey: [REQUIRED_STEPS_KEY, meetingId, sessionToken],
    enabled,
    queryFn: async (): Promise<RequiredStepListDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/required-steps', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

/**
 * Mark a required step satisfied (host/staff). The backing verdict is composed
 * server-side (the consent seam for CONSENT; the safe-default `RECORDED` source
 * otherwise); a BLOCKED verdict is refused with 403 and never silently skipped.
 */
export function useSatisfyRequiredStep(meetingId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      stepType: RequiredStepTypeDto;
    }): Promise<MeetingRequiredStepDto> =>
      unwrap(
        await apiClient.POST(
          '/session/{meetingId}/required-steps/{stepType}/satisfy',
          {
            params: { path: { meetingId, stepType: input.stepType } },
            body: { sessionToken: input.sessionToken },
          },
        ),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: [REQUIRED_STEPS_KEY] }),
  });
}

export const requiredStepQueryKeys = { list: REQUIRED_STEPS_KEY } as const;
