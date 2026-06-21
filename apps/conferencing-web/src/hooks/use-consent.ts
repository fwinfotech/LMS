import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T029/T062 — the participant consent data layer (US1/US4). The pre-join required
 * notices read + accept/decline/withdraw mutations, all over the generated
 * `@repo/conferencing-api-client` only (Article XIX). The 002 guest_session/meeting_host token
 * authorizes (Bearer for the read, in the body for the decisions). Enforcement is
 * server-authoritative: the join gate (feature 004 mintToken) is the non-bypassable
 * backstop, and an accept of a superseded version is refused 409
 * `CONSENT_VERSION_CONFLICT`; the client surfaces those typed envelopes, it never
 * admits or bypasses.
 */

export type RequiredConsentDto = components['schemas']['RequiredConsentDto'];
export type RequiredConsentItemDto = components['schemas']['RequiredConsentItemDto'];
export type ConsentDecisionResultDto = components['schemas']['ConsentDecisionResultDto'];

const REQUIRED_CONSENT_KEY = 'session-required-consent';

/**
 * The meeting's required-consent determination for this person (the set of
 * policies whose latest effective version must be accepted + the current
 * standing). Not audited (a self-read). A no-policy meeting returns
 * `{ items: [], allSatisfied: true }` (the safe default — not gated).
 */
export function useRequiredConsent(
  sessionToken: string | null,
  meetingId: string | null,
  options: { enabled?: boolean } = {},
) {
  const enabled =
    (options.enabled ?? true) && sessionToken !== null && sessionToken !== '' && meetingId !== null;
  return useQuery({
    queryKey: [REQUIRED_CONSENT_KEY, meetingId, sessionToken],
    enabled,
    queryFn: async (): Promise<RequiredConsentDto> =>
      unwrap(
        await apiClient.GET('/session/{meetingId}/consent/required', {
          params: { path: { meetingId: meetingId ?? '' } },
          headers: { Authorization: `Bearer ${sessionToken ?? ''}` },
        }),
      ),
  });
}

function useRequiredConsentInvalidation(): () => void {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: [REQUIRED_CONSENT_KEY] });
  };
}

/**
 * Accept a required notice — creates an immutable version-pinned ACCEPT record.
 * `policyVersionId` MUST be the currently-effective version (a stale id → 409
 * `CONSENT_VERSION_CONFLICT`). On `allSatisfied:true` the person may proceed.
 */
export function useAcceptConsent(meetingId: string) {
  const invalidate = useRequiredConsentInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      policyVersionId: string;
    }): Promise<ConsentDecisionResultDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/consent/accept', {
          params: { path: { meetingId } },
          body: {
            sessionToken: input.sessionToken,
            policyVersionId: input.policyVersionId,
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

/**
 * Decline a required notice — creates an immutable DECLINE record and holds the
 * person in the lobby (not connected). They may later accept (a fresh record).
 */
export function useDeclineConsent(meetingId: string) {
  const invalidate = useRequiredConsentInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      policyVersionId: string;
      reason?: string;
    }): Promise<ConsentDecisionResultDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/consent/decline', {
          params: { path: { meetingId } },
          body: {
            sessionToken: input.sessionToken,
            policyVersionId: input.policyVersionId,
            ...(input.reason !== undefined ? { reason: input.reason } : {}),
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

/**
 * Withdraw standing consent for a policy (self-service, DPDP) — creates an
 * immutable WITHDRAW record. The prior ACCEPT is retained; consent is invalidated
 * going forward (new consent-gated actions are blocked until a fresh accept).
 */
export function useWithdrawConsent(meetingId: string) {
  const invalidate = useRequiredConsentInvalidation();
  return useMutation({
    mutationFn: async (input: {
      sessionToken: string;
      policyId: string;
    }): Promise<ConsentDecisionResultDto> =>
      unwrap(
        await apiClient.POST('/session/{meetingId}/consent/withdraw', {
          params: { path: { meetingId } },
          body: {
            sessionToken: input.sessionToken,
            policyId: input.policyId,
          },
        }),
      ),
    onSuccess: invalidate,
  });
}

export const consentQueryKeys = { required: REQUIRED_CONSENT_KEY } as const;
