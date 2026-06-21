import type { components } from '@repo/conferencing-api-client';
import { useQuery } from '@tanstack/react-query';

import { apiClient } from '../lib/api-client';
import { unwrap } from '../lib/api-error';
import { apiBaseUrl } from '../lib/app-config';

/**
 * Feature 017 — the public branded-join data layer (US1-AS2/FR-009/FR-017).
 * Resolves a join token to the org's EFFECTIVE public branding (org display
 * name, logo URL, AA-applied theme tokens, join-page config, resolved room-name
 * label, effective white-label) over the generated `@repo/conferencing-api-client` ONLY
 * (Article XIX). Mirrors apps/web's use-branding.
 *
 * `POST /branding/join/resolve` is `@Public()`: the server resolves the org from
 * the opaque join token alone (never a client org id — Article VII) and returns
 * the safe default (no logo, default tokens) when an org has no branding
 * configured. The branded join screen AND the themed in-call chrome consume the
 * SAME resolve (no token drift).
 */

export type PublicBrandingDto = components['schemas']['PublicBrandingDto'];

export function usePublicBranding(token: string | null) {
  return useQuery({
    queryKey: ['branding', 'resolve', token],
    enabled: token !== null && token !== '',
    retry: false,
    queryFn: async (): Promise<PublicBrandingDto> =>
      unwrap(
        await apiClient.POST('/branding/join/resolve', {
          body: { token: token ?? '' },
        }),
      ),
  });
}

/** Absolute URL for a relative branding asset (logo) path. */
export function brandingAssetUrl(url: string): string {
  return url.startsWith('http') ? url : `${apiBaseUrl}${url}`;
}
