import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery } from '@tanstack/react-query';

import { getGuestToken, storeGuestToken } from '../context/guest-store';
import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';

/**
 * Meeting join data layer (feature 002, US3). The signed meeting join token from
 * the link / deep link is resolved server-side (`/join/resolve`) to the meeting
 * state without admitting; a participant then joins with a display name only
 * (`/join/participant`), reusing the feature-001 guest model (the returned
 * guestToken is kept in the in-memory guest store for the lobby + consent
 * planes). A host link exchanges for a short-lived host-scoped token
 * (`/join/host`). Scope / window / revocation are always enforced server-side —
 * the client only renders typed states (Article III).
 */

export type ResolveJoinResponseDto = components['schemas']['ResolveJoinResponseDto'];
export type ParticipantJoinResponseDto = components['schemas']['ParticipantJoinResponseDto'];
export type HostJoinResponseDto = components['schemas']['HostJoinResponseDto'];
export type JoinState = ResolveJoinResponseDto['joinState'];

/** Resolve a join token to meeting state (no admission). */
export function useResolveJoin(token: string | null) {
  return useQuery({
    queryKey: ['join', 'resolve', token],
    enabled: token !== null && token !== '',
    retry: false,
    queryFn: async (): Promise<ResolveJoinResponseDto> =>
      unwrap(
        await apiClient.POST('/join/resolve', {
          body: { token: token ?? '' },
        }),
      ),
  });
}

/** Participant join — display name only; persists the guest token for the lobby. */
export function useParticipantJoin() {
  return useMutation({
    mutationFn: async (input: {
      token: string;
      displayName: string;
    }): Promise<ParticipantJoinResponseDto> =>
      unwrap(await apiClient.POST('/join/participant', { body: input })),
    onSuccess: (data) => storeGuestToken(data.guestToken),
  });
}

/** Host join — exchange a host token for a short-lived host-scoped token. */
export function useHostJoin() {
  return useMutation({
    mutationFn: async (token: string): Promise<HostJoinResponseDto> =>
      unwrap(await apiClient.POST('/join/host', { body: { token } })),
    onSuccess: (data) => storeGuestToken(data.hostToken),
  });
}

export { getGuestToken };
