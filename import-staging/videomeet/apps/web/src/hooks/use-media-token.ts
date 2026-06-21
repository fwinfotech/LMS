import { useMutation } from '@tanstack/react-query';
import type { components } from '@repo/api-client';
import { apiClient } from './use-auth';
import { unwrap } from '../lib/api-error';

/**
 * T040 — the media credential control hook (US6/US1, R12). Mint/renew the
 * short-lived role-scoped media token over the generated `@repo/api-client` only
 * (Article XIX) — this is a CONTROL endpoint. The token is consumed by
 * `use-livekit-room` to connect the media plane; the SFU client manages media
 * streams, not TanStack Query.
 */

export type MediaTokenResponseDto = components['schemas']['MediaTokenResponseDto'];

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

/** Renew a media credential for a still-connected participant (transparent). */
export function useRenewMediaToken() {
  return useMutation({
    mutationFn: async (sessionToken: string): Promise<MediaTokenResponseDto> =>
      unwrap(
        await apiClient.POST('/session/media-token/renew', {
          body: { sessionToken },
        }),
      ),
  });
}
