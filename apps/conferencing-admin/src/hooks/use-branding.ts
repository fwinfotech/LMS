import type { components } from '@repo/conferencing-api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { unwrap } from '../lib/api-error';
import { apiClient } from './use-auth';

/**
 * T039 — the admin branding data layer (feature 017, US1–US5). GET/PUT settings,
 * POST preview (non-mutating), POST logo upload — over the generated `@repo/conferencing-api-client`
 * ONLY (Article XIX). `branding:read` reads; `branding:manage` (mutating + privileged,
 * MFA-gated) writes; tenant isolation + the permission/MFA + white-label entitlement
 * gates are enforced server-side (foreign org → 404; non-Owner/Admin → 403; unsafe
 * palette → 422 BRANDING_PALETTE_UNSAFE; not entitled → 403 BRANDING_NOT_ENTITLED).
 */

export type BrandingSettingsDto = components['schemas']['BrandingSettingsDto'];
export type UpdateBrandingDto = components['schemas']['UpdateBrandingDto'];
export type BrandingPreviewDto = components['schemas']['BrandingPreviewDto'];
export type BrandingPreviewResultDto = components['schemas']['BrandingPreviewResultDto'];
export type LogoUploadDto = components['schemas']['LogoUploadDto'];
export type LogoUploadResultDto = components['schemas']['LogoUploadResultDto'];
export type BrandPaletteDto = components['schemas']['BrandPaletteDto'];
export type StarterThemeKey = BrandingSettingsDto['starterTheme'];

const KEY = 'admin-branding';

export function useBranding(orgId: string | null, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [KEY, orgId],
    enabled: (options.enabled ?? true) && orgId !== null,
    queryFn: async (): Promise<BrandingSettingsDto> =>
      unwrap(
        await apiClient.GET('/orgs/{orgId}/admin/branding', {
          params: { path: { orgId: orgId ?? '' } },
        }),
      ),
  });
}

export function useUpdateBranding(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: UpdateBrandingDto): Promise<BrandingSettingsDto> =>
      unwrap(
        await apiClient.PUT('/orgs/{orgId}/admin/branding', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

/** Non-mutating server-side preview — reports `safe:false` instead of throwing. */
export function usePreviewBranding(orgId: string) {
  return useMutation({
    mutationFn: async (body: BrandingPreviewDto): Promise<BrandingPreviewResultDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/branding/preview', {
          params: { path: { orgId } },
          body,
        }),
      ),
  });
}

export function useUploadLogo(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LogoUploadDto): Promise<LogoUploadResultDto> =>
      unwrap(
        await apiClient.POST('/orgs/{orgId}/admin/branding/logo', {
          params: { path: { orgId } },
          body,
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [KEY, orgId] });
    },
  });
}

export const brandingQueryKeys = { branding: KEY } as const;
