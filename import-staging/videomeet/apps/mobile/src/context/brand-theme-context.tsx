import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { ThemeTokens } from '@repo/shared';

/**
 * Feature 017 — the RN analogue of apps/web's BrandThemeProvider (FR-002/FR-009/
 * SC-001). React Native has no DOM / CSS custom properties, so the web's
 * `--brand-*` CSS variables map to a THEME CONTEXT here: the resolved, AA-derived
 * theme tokens flow through React context and screens read them via `useBrandTheme`
 * to color their surfaces. Both the branded join screen AND the themed in-session
 * chrome consume the SAME resolved tokens (no drift — the tokens are server-derived
 * by the shared `deriveAppliedTheme`, which guarantees WCAG 2.2 AA contrast
 * regardless of the chosen palette — accessible contrast is enforced upstream).
 *
 * When `tokens` is null (branding absent / not yet resolved) the provider exposes
 * the SAFE DEFAULT token set, so every consumer renders the app's default styling
 * (FR-017) without each screen branching on null.
 */

export interface BrandTheme {
  tokens: ThemeTokens;
  /** True when an org's branding is applied (vs the safe default). */
  branded: boolean;
}

/**
 * The safe default tokens (the app's neutral palette) used when no org branding
 * is resolved. Mirrors apps/web's default `data-brand-theme="default"` path —
 * these are conservative, AA-compliant defaults, not a derived org palette.
 */
export const DEFAULT_BRAND_TOKENS: ThemeTokens = {
  primary: '#1f6feb',
  onPrimary: '#ffffff',
  surface: '#ffffff',
  onSurface: '#1b1b1b',
  accent: '#0a7ea4',
  onAccent: '#ffffff',
  focus: '#1f6feb',
};

const BrandThemeContext = createContext<BrandTheme>({
  tokens: DEFAULT_BRAND_TOKENS,
  branded: false,
});

export function BrandThemeProvider({
  tokens,
  children,
}: {
  tokens: ThemeTokens | null;
  children: ReactNode;
}) {
  const value = useMemo<BrandTheme>(
    () =>
      tokens === null
        ? { tokens: DEFAULT_BRAND_TOKENS, branded: false }
        : { tokens, branded: true },
    [tokens],
  );
  return (
    <BrandThemeContext.Provider value={value}>
      {children}
    </BrandThemeContext.Provider>
  );
}

/** The resolved theme tokens (org-applied or the safe default). */
export function useBrandTheme(): BrandTheme {
  return useContext(BrandThemeContext);
}
