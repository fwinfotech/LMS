/**
 * Feature 017 (research R4) — the pure, deterministic accessibility-safe theme engine.
 *
 * `deriveAppliedTheme(palette, starterTheme?)` turns an org's chosen brand palette
 * (intent) into the set of CSS-variable color tokens actually APPLIED to participant-
 * facing surfaces, **enforcing WCAG 2.2 AA contrast regardless of the chosen palette**:
 * for any required (foreground, background) pair below the AA threshold, it derives a
 * nearest accessible value by monotonically adjusting the *applied* token's lightness
 * (holding hue/saturation as close to the brand intent as possible) until the pair
 * meets AA; if no derivation can reach AA for a required pair, it reports `safe:false`
 * with the offending token (the save route then rejects with BRANDING_PALETTE_UNSAFE).
 *
 * Lives in `@repo/conferencing-domain` so the API resolver, the admin live preview, and the web
 * join page compute the SAME applied theme from the SAME code — no drift (FR-022).
 * Dependency-light pure TS — no `any`, no heavy color library.
 */

/** The chosen brand palette (intent). `surface`/`accent` optional (sensible defaults). */
export interface BrandPalette {
  /** The dominant brand color (buttons, links, focus). sRGB hex. */
  readonly primary: string;
  /** A secondary brand color. sRGB hex. Defaults to primary when omitted. */
  readonly accent?: string;
  /** The page background. sRGB hex. Defaults to white. */
  readonly surface?: string;
}

/** The applied (AA-validated) CSS-variable color tokens. */
export interface ThemeTokens {
  readonly primary: string;
  readonly onPrimary: string;
  readonly surface: string;
  readonly onSurface: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly focus: string;
}

/** A single accessibility adjustment the engine made to an applied token. */
export interface ThemeAdjustment {
  readonly token: keyof ThemeTokens;
  readonly from: string;
  readonly to: string;
  readonly reason: 'AA_CONTRAST';
  readonly ratioBefore: number;
  readonly ratioAfter: number;
}

/** The result of deriving an applied theme. */
export interface AppliedTheme {
  readonly tokens: ThemeTokens;
  readonly adjustments: readonly ThemeAdjustment[];
  /** false ⇒ a required pair has NO AA derivation (the offending token is in `unsafeToken`). */
  readonly safe: boolean;
  /** Present only when `safe` is false — the token that could not reach AA. */
  readonly unsafeToken?: keyof ThemeTokens;
}

export type StarterThemeKey = 'NONE' | 'CLINIC' | 'FIRM' | 'SCHOOL' | 'STUDIO';

/** WCAG 2.2 AA: normal text needs 4.5:1; large text / essential UI / focus needs 3:1. */
const AA_TEXT = 4.5;
const AA_UI = 3;

const HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Validate + normalize an sRGB hex string to 6-digit lowercase `#rrggbb`. */
export function normalizeHex(value: string): string | null {
  if (!HEX_RE.test(value)) return null;
  let hex = value.slice(1).toLowerCase();
  if (hex.length === 3) {
    hex = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}

function hexToRgb(hex: string): Rgb {
  const normalized = normalizeHex(hex) ?? '#000000';
  const n = normalized.slice(1);
  return {
    r: Number.parseInt(n.slice(0, 2), 16),
    g: Number.parseInt(n.slice(2, 4), 16),
    b: Number.parseInt(n.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const c = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** WCAG relative luminance of an sRGB color (0..1). */
function relativeLuminance({ r, g, b }: Rgb): number {
  const channel = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.2 contrast ratio between two sRGB colors (1..21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(hexToRgb(a));
  const lb = relativeLuminance(hexToRgb(b));
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

// --- HSL helpers (lightness search holds hue/saturation = the recognizable brand) ---

interface Hsl {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  const d = max - min;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  if (s === 0) {
    const v = l * 255;
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: hue2rgb(p, q, h + 1 / 3) * 255,
    g: hue2rgb(p, q, h - 1 / 3) * 255,
    b: hue2rgb(p, q, h) * 255,
  };
}

function withLightness(hex: string, l: number): string {
  const hsl = rgbToHsl(hexToRgb(hex));
  return rgbToHex(hslToRgb({ h: hsl.h, s: hsl.s, l }));
}

/**
 * Pick a readable text color (black or white) for a background, returning whichever
 * direction is required to clear `threshold`. The "on" colors are NEUTRAL (text), so
 * black/white is the correct, hue-preserving choice (we never tint body text).
 */
function readableOn(background: string): { color: string; ratio: number } {
  const onWhite = contrastRatio('#ffffff', background);
  const onBlack = contrastRatio('#1a1a1a', background);
  return onWhite >= onBlack
    ? { color: '#ffffff', ratio: onWhite }
    : { color: '#1a1a1a', ratio: onBlack };
}

/**
 * Derive a foreground (the brand token, e.g. `primary` used as link/button text or
 * `focus`) against a fixed background so the pair clears `threshold`, by searching
 * lightness in the direction that increases contrast while holding hue/saturation.
 * Returns the best hex found and its ratio (which may still be < threshold if the
 * background gives no headroom — the caller then treats it as unsafe).
 */
function deriveForeground(
  brand: string,
  background: string,
  threshold: number,
): { hex: string; ratio: number } {
  const start = contrastRatio(brand, background);
  if (start >= threshold) return { hex: brand, ratio: start };

  const bgLum = relativeLuminance(hexToRgb(background));
  // If the background is light, darken the brand; if dark, lighten it.
  const goDarker = bgLum > 0.5;

  let best = { hex: brand, ratio: start };
  // Step lightness toward the contrast-increasing direction in fine increments.
  for (let step = 1; step <= 100; step += 1) {
    const baseL = rgbToHsl(hexToRgb(brand)).l;
    const delta = (step / 100) * (goDarker ? -1 : 1);
    const l = Math.max(0, Math.min(1, baseL + delta));
    const candidate = withLightness(brand, l);
    const ratio = contrastRatio(candidate, background);
    if (ratio > best.ratio) best = { hex: candidate, ratio };
    if (ratio >= threshold) return { hex: candidate, ratio };
  }
  // Last resort: pure black/white in the contrast-increasing direction.
  const extreme = goDarker ? '#000000' : '#ffffff';
  const extremeRatio = contrastRatio(extreme, background);
  if (extremeRatio > best.ratio) best = { hex: extreme, ratio: extremeRatio };
  return best;
}

/**
 * Derive the AA-safe applied theme from a brand palette.
 *
 * Required pairs (the participant-facing legibility surfaces):
 *  - onSurface / surface — body text on the page (4.5:1)
 *  - onPrimary / primary — text on the brand button (4.5:1)
 *  - onAccent / accent   — text on the accent (4.5:1)
 *  - primary / surface   — the brand color as essential UI / link on the page (3:1)
 *  - focus / surface     — the focus indicator on the page (3:1)
 *
 * `surface`, `primary`, `accent` are the brand INTENT (kept where AA allows); the
 * `on*` tokens are neutral text derived for AA; `focus` is derived from `primary`.
 */
export function deriveAppliedTheme(
  palette: BrandPalette,
  starterTheme?: StarterThemeKey,
): AppliedTheme {
  // The starter theme is accepted for signature symmetry with the API surface (the
  // adopted starter already seeds `palette`, so derivation works on the palette alone);
  // referenced here so it is part of the contract without altering the AA computation.
  void starterTheme;
  const surface = normalizeHex(palette.surface ?? '#ffffff') ?? '#ffffff';
  const primaryIntent = normalizeHex(palette.primary) ?? '#1f5fbf';
  const accentIntent = normalizeHex(palette.accent ?? palette.primary) ?? primaryIntent;

  const adjustments: ThemeAdjustment[] = [];

  const record = (
    token: keyof ThemeTokens,
    from: string,
    to: string,
    ratioBefore: number,
    ratioAfter: number,
  ): void => {
    if (from.toLowerCase() !== to.toLowerCase()) {
      adjustments.push({ token, from, to, reason: 'AA_CONTRAST', ratioBefore, ratioAfter });
    }
  };

  // 1) onSurface — neutral body text on the (fixed) brand surface. Required 4.5:1.
  const onSurface = readableOn(surface);
  let safe = true;
  let unsafeToken: keyof ThemeTokens | undefined;
  if (onSurface.ratio < AA_TEXT) {
    // The surface itself is mid-tone with no readable neutral text → unsafe.
    safe = false;
    unsafeToken ??= 'surface';
  }

  // 2) primary as essential UI on the surface (link/button border). Required 3:1.
  //    We keep the brand primary as the button FILL but ensure the brand color is
  //    distinguishable on the page (primary/surface ≥ 3:1) by deriving the applied
  //    `primary` token's lightness if needed.
  const primaryOnSurfaceBefore = contrastRatio(primaryIntent, surface);
  const primaryDerived = deriveForeground(primaryIntent, surface, AA_UI);
  if (primaryDerived.ratio < AA_UI) {
    safe = false;
    unsafeToken ??= 'primary';
  }
  const primary = primaryDerived.hex;
  record('primary', primaryIntent, primary, primaryOnSurfaceBefore, primaryDerived.ratio);

  // 3) onPrimary — neutral text on the applied primary fill. Required 4.5:1.
  const onPrimary = readableOn(primary);
  if (onPrimary.ratio < AA_TEXT) {
    safe = false;
    unsafeToken ??= 'primary';
  }

  // 4) accent fill + onAccent text. Required 4.5:1 for onAccent.
  const accent = accentIntent;
  const onAccent = readableOn(accent);
  if (onAccent.ratio < AA_TEXT) {
    safe = false;
    unsafeToken ??= 'accent';
  }

  // 5) focus indicator on the surface. Required 3:1. Derived from the brand primary.
  const focusBefore = contrastRatio(primaryIntent, surface);
  const focusDerived = deriveForeground(primaryIntent, surface, AA_UI);
  if (focusDerived.ratio < AA_UI) {
    safe = false;
    unsafeToken ??= 'focus';
  }
  const focus = focusDerived.hex;
  record('focus', primaryIntent, focus, focusBefore, focusDerived.ratio);

  const tokens: ThemeTokens = {
    primary,
    onPrimary: onPrimary.color,
    surface,
    onSurface: onSurface.color,
    accent,
    onAccent: onAccent.color,
    focus,
  };

  return {
    tokens,
    adjustments,
    safe,
    ...(safe ? {} : { unsafeToken: unsafeToken ?? 'surface' }),
  };
}
