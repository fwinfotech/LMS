import type { BrandPalette } from '@repo/conferencing-domain';

/** The entitlement key gating white-label (read from feature 015). */
export const WHITE_LABEL_FEATURE_KEY = 'branding.whiteLabel';

/** The safe-default palette when an org has no branding (FR-017). */
export const DEFAULT_PALETTE: BrandPalette = {
  primary: '#1f5fbf',
  accent: '#0a7c5a',
  surface: '#ffffff',
};

/** Allowed brand-asset content types (R16). SVG is accepted but sanitized. */
export const ALLOWED_BRAND_ASSET_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'image/webp',
]);
