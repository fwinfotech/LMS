/**
 * Named design tokens (FR-008). These are the *names* — the single vocabulary of style values every
 * component consumes. Theme variants (light/dark) map the SAME names to different concrete values
 * (see themes.ts); a component never references a literal hex/pixel value, only a token name.
 *
 * Tokens split into two kinds:
 *  - **Themed** color tokens whose value depends on the active theme (color, elevation shadow).
 *  - **Static** scalar tokens (space, radius, typography, z-index) whose value is theme-independent.
 *
 * The token-name parity invariant (tokens.invariant.test.ts) asserts every themed name exists in
 * BOTH light and dark, so switching theme can never leave an element unstyled.
 */

/** Themed color token names — value differs per theme. */
export const COLOR_TOKENS = [
  'bg', // app background
  'surface', // panel / card surface
  'surfaceAlt', // nested / raised surface
  'border', // hairline borders
  'text', // primary body text
  'textMuted', // secondary text
  'accent', // primary action / brand
  'accentText', // text drawn on top of accent
  'danger', // destructive / error
  'dangerText', // text drawn on top of danger
  'success', // positive state
  'warning', // caution / pending state
  'focusRing', // visible keyboard focus indicator (FR-014)
  'overlay', // modal scrim
] as const;

export type ColorToken = (typeof COLOR_TOKENS)[number];

/** Spacing scale (px, static across themes). */
export const SPACE_TOKENS = ['space0', 'space1', 'space2', 'space3', 'space4', 'space5', 'space6'] as const;
export type SpaceToken = (typeof SPACE_TOKENS)[number];

/** Border-radius scale. */
export const RADIUS_TOKENS = ['radiusSm', 'radiusMd', 'radiusLg', 'radiusFull'] as const;
export type RadiusToken = (typeof RADIUS_TOKENS)[number];

/** Typography scale (font sizes). */
export const TYPOGRAPHY_TOKENS = ['fontXs', 'fontSm', 'fontMd', 'fontLg', 'fontXl'] as const;
export type TypographyToken = (typeof TYPOGRAPHY_TOKENS)[number];

/** Elevation (box-shadow) — themed because shadow color depends on the theme. */
export const ELEVATION_TOKENS = ['elevation0', 'elevation1', 'elevation2'] as const;
export type ElevationToken = (typeof ELEVATION_TOKENS)[number];

/** z-index layering scale. */
export const ZINDEX_TOKENS = ['zBase', 'zNav', 'zOverlay', 'zModal', 'zToast'] as const;
export type ZIndexToken = (typeof ZINDEX_TOKENS)[number];

/** Static (theme-independent) token values, shared by every theme. */
export const STATIC_TOKENS: Record<
  SpaceToken | RadiusToken | TypographyToken | ZIndexToken,
  string
> = {
  space0: '0',
  space1: '4px',
  space2: '8px',
  space3: '12px',
  space4: '16px',
  space5: '24px',
  space6: '32px',
  radiusSm: '4px',
  radiusMd: '8px',
  radiusLg: '12px',
  radiusFull: '9999px',
  fontXs: '11px',
  fontSm: '13px',
  fontMd: '15px',
  fontLg: '18px',
  fontXl: '24px',
  zBase: '0',
  zNav: '10',
  zOverlay: '100',
  zModal: '200',
  zToast: '300',
};

/** Token names whose value is themed (color + elevation). Parity is asserted across themes. */
export const THEMED_TOKENS = [...COLOR_TOKENS, ...ELEVATION_TOKENS] as const;
export type ThemedToken = (typeof THEMED_TOKENS)[number];

/** Every token name in the system. */
export type TokenName =
  | ColorToken
  | SpaceToken
  | RadiusToken
  | TypographyToken
  | ElevationToken
  | ZIndexToken;
