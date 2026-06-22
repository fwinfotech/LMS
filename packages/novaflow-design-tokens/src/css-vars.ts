import { type ThemeName, THEMES } from './themes';
import { STATIC_TOKENS, THEMED_TOKENS } from './tokens';

/** The CSS custom-property name for a token (e.g. `bg` → `--nf-bg`). */
export function cssVar(name: string): string {
  return `--nf-${name}`;
}

/** A `var(--nf-…)` reference for a token, usable directly in a style value. */
export function tokenVar(name: string): string {
  return `var(${cssVar(name)})`;
}

function declarations(entries: Record<string, string>): string {
  return Object.entries(entries)
    .map(([name, value]) => `  ${cssVar(name)}: ${value};`)
    .join('\n');
}

/**
 * Emit the full token stylesheet (FR-008). `:root` carries the static tokens plus the DEFAULT theme
 * (so the app is never unstyled before JS runs), and each `[data-theme=…]` block overrides the themed
 * tokens. Switching `data-theme` re-themes the whole app with no reload (CSS-variable swap).
 */
export function emitCssVars(defaultTheme: ThemeName = 'dark'): string {
  const blocks: string[] = [];

  blocks.push(`:root {\n${declarations(STATIC_TOKENS)}\n${declarations(THEMES[defaultTheme])}\n}`);

  for (const theme of Object.keys(THEMES) as ThemeName[]) {
    const themed = THEMES[theme];
    const subset: Record<string, string> = {};
    for (const name of THEMED_TOKENS) subset[name] = themed[name];
    blocks.push(`[data-theme="${theme}"] {\n${declarations(subset)}\n}`);
  }

  return blocks.join('\n\n') + '\n';
}
