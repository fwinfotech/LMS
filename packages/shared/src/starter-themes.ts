/**
 * Feature 017 (research R10) — the four per-vertical starter themes (FR-007).
 *
 * System-provided product law (not tenant data — a code constant, like the RBAC
 * matrix). Each is AA-accessible by default (verified by the engine test asserting
 * zero adjustments + `safe:true`). Adopting a starter seeds the org's palette to the
 * theme's defaults (the org may then customize within the accessibility-safe engine).
 *
 * The starter ↔ vertical mapping (CLINIC=THERAPY, FIRM=LEGAL, SCHOOL=EDUCATION,
 * STUDIO=FITNESS) reuses the four product verticals (TemplateVertical) for
 * consistency (Article II niche-awareness, single-sourced).
 */

import type { BrandPalette, StarterThemeKey } from './theme-engine.js';
import type { TemplateVerticalValue } from './templates.js';

/** Layout/placement hints a starter suggests (the editor's recommended defaults). */
export interface StarterThemeLayout {
  /** Logo placement on the join page / email shell. */
  readonly logoPlacement: 'left' | 'center';
  /** Whether the starter shows the logo on the join page by default. */
  readonly showLogo: boolean;
  /** A suggested headline for the branded join page. */
  readonly headline: string;
}

export interface StarterTheme {
  readonly key: Exclude<StarterThemeKey, 'NONE'>;
  readonly vertical: TemplateVerticalValue;
  readonly palette: BrandPalette;
  readonly layout: StarterThemeLayout;
}

/**
 * The four AA-by-default starter palettes. Each `primary`/`surface` pair clears the
 * engine's required thresholds with zero adjustments (proven in theme-engine.test.ts).
 */
export const STARTER_THEMES: Readonly<
  Record<Exclude<StarterThemeKey, 'NONE'>, StarterTheme>
> = {
  CLINIC: {
    key: 'CLINIC',
    vertical: 'THERAPY',
    palette: { primary: '#0f766e', accent: '#155e63', surface: '#ffffff' },
    layout: { logoPlacement: 'center', showLogo: true, headline: 'Welcome to your session' },
  },
  FIRM: {
    key: 'FIRM',
    vertical: 'LEGAL',
    palette: { primary: '#1e3a5f', accent: '#7c2d12', surface: '#ffffff' },
    layout: { logoPlacement: 'left', showLogo: true, headline: 'Your consultation' },
  },
  SCHOOL: {
    key: 'SCHOOL',
    vertical: 'EDUCATION',
    palette: { primary: '#1d4ed8', accent: '#b45309', surface: '#ffffff' },
    layout: { logoPlacement: 'left', showLogo: true, headline: 'Join your class' },
  },
  STUDIO: {
    key: 'STUDIO',
    vertical: 'FITNESS',
    palette: { primary: '#9d174d', accent: '#3730a3', surface: '#ffffff' },
    layout: { logoPlacement: 'center', showLogo: true, headline: "Let's get started" },
  },
} as const;

/** The starter for a key, or null for NONE / unknown. */
export function starterThemeFor(key: StarterThemeKey): StarterTheme | null {
  if (key === 'NONE') return null;
  return STARTER_THEMES[key];
}
