import type { EffectiveBranding } from './branding-resolver.service.js';
import type {
  BrandingSettingsDto,
  BrandStarterThemeValue,
  EmailBrandingDto,
  JoinPageConfigDto,
  PublicBrandingDto,
} from './dto/branding.dto.js';

/** Map the resolved effective branding to the admin GET/PUT response (full shape). */
export function toBrandingSettingsDto(eff: EffectiveBranding): BrandingSettingsDto {
  return {
    source: eff.source,
    logo:
      eff.logoUrl !== null
        ? {
            assetId: eff.logoUrl.replace('/branding/assets/', ''),
            url: eff.logoUrl,
            contentType: '',
          }
        : null,
    palette: {
      primary: eff.palette.primary,
      ...(eff.palette.accent !== undefined ? { accent: eff.palette.accent } : {}),
      ...(eff.palette.surface !== undefined ? { surface: eff.palette.surface } : {}),
    },
    roomNamePattern: eff.roomNamePattern,
    emailBranding: eff.emailBranding as unknown as EmailBrandingDto,
    joinPageConfig: eff.joinPageConfig as unknown as JoinPageConfigDto,
    starterTheme: eff.starterTheme as BrandStarterThemeValue,
    whiteLabel: eff.whiteLabel,
    effectiveWhiteLabel: eff.effectiveWhiteLabel,
    appliedTheme: {
      tokens: eff.appliedTheme.tokens,
      adjustments: eff.appliedTheme.adjustments.map((a) => ({ ...a })),
    },
    version: eff.version,
    updatedByAccountId: null,
    updatedAt: null,
  };
}

/**
 * Map the resolved effective branding to the DATA-MINIMIZED public resolve response
 * (no org id, no version, no internal fields — Article IV/IX).
 */
export function toPublicBrandingDto(
  eff: EffectiveBranding,
  roomNameLabel: string,
): PublicBrandingDto {
  return {
    organizationName: eff.organizationName,
    logoUrl: eff.logoUrl,
    appliedTheme: { tokens: eff.appliedTheme.tokens },
    joinPageConfig: eff.joinPageConfig as unknown as JoinPageConfigDto,
    roomNameLabel,
    whiteLabel: eff.effectiveWhiteLabel,
  };
}
