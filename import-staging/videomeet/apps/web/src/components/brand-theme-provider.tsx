import type { CSSProperties, ReactNode } from 'react';
import type { ThemeTokens } from '@repo/shared';

/**
 * T042 — applies an org's resolved, AA-validated theme tokens as `--brand-*` CSS
 * variables (feature 017, FR-002/FR-009/SC-001). Consumed by BOTH the branded join
 * page and the themed in-call chrome so every participant-facing surface in apps/web
 * renders the same token set — no drift (the tokens are server-derived by the shared
 * `deriveAppliedTheme`, which guarantees WCAG 2.2 AA regardless of the chosen palette).
 *
 * When `tokens` is null (branding absent / not yet resolved) it renders children with
 * NO override — the app's safe default styling applies (FR-017).
 */

export interface BrandThemeProviderProps {
  /** The resolved applied-theme tokens, or null for the safe default. */
  tokens: ThemeTokens | null;
  /** Optional logo URL for the branded surface (rendered by the consumer). */
  children: ReactNode;
}

/** Maps the applied tokens to the `--brand-*` custom properties. */
export function brandThemeVars(tokens: ThemeTokens): CSSProperties {
  return {
    '--brand-primary': tokens.primary,
    '--brand-on-primary': tokens.onPrimary,
    '--brand-surface': tokens.surface,
    '--brand-on-surface': tokens.onSurface,
    '--brand-accent': tokens.accent,
    '--brand-on-accent': tokens.onAccent,
    '--brand-focus': tokens.focus,
  } as CSSProperties;
}

export function BrandThemeProvider({ tokens, children }: BrandThemeProviderProps) {
  if (tokens === null) {
    return (
      <div data-brand-theme="default">{children}</div>
    );
  }
  return (
    <div data-brand-theme="org" style={brandThemeVars(tokens)}>
      {children}
    </div>
  );
}
