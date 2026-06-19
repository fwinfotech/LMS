# Quickstart: Design system (Lumen) — `004-design-system`

How to build and verify the design-system foundation. No runtime service — these are libraries consumed
by the web/admin/mobile apps.

## Build & test the packages

```bash
# from repo root
pnpm install
pnpm turbo run typecheck lint build test \
  --filter=@repo/design-tokens --filter=@repo/ui-web --filter=@repo/ui-native
```

Expected: typecheck/lint clean, each package emits `dist/` (ESM `index.js` + CJS `index.cjs` + `index.d.ts`),
and the test suites pass:

- `@repo/design-tokens` — token-contract tests (`src/tokens.test.ts`): every documented token present in
  light + dark.
- `@repo/ui-web` — component tests (`src/button.test.tsx`): render, variants, keyboard, role/name/state.
- `@repo/ui-native` — bridge tests (`src/native-theme.test.ts`): correct light/dark token resolution.

## Consume from a web app (the 005 / 030 pattern)

```ts
// 1. Import the CSS variables once (gives correct colors at first paint, zero JS)
import '@repo/design-tokens/theme.css';

// 2. Use the Tailwind/NativeWind preset for utility classes
import { lumenPreset } from '@repo/design-tokens';
// tailwind.config: presets: [lumenPreset]

// 3. Wrap the app and render primitives
import { ThemeProvider, useTheme, Button, Card, StatTile } from '@repo/ui-web';

function App() {
  return (
    <ThemeProvider defaultTheme="light">
      <Card>
        <StatTile />
        <Button variant="primary">Continue</Button>
      </Card>
    </ThemeProvider>
  );
}

// Toggle light <-> dark (sets data-theme on <html>; CSS vars repaint)
function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return <Button onClick={toggle}>{theme === 'light' ? 'Dark' : 'Light'}</Button>;
}
```

## Verify the constitution-critical behaviors

- **Light/dark:** flip the theme via `useTheme().toggle()` — colors change with no layout shift because
  the switch only sets `data-theme` on the document root and CSS vars do the repaint.
- **Reduced motion (Art. XVI):** enable "Reduce motion" in the OS / browser (or
  `prefers-reduced-motion: reduce`) — keyframe animations in `theme.css` are suppressed; JS animations
  gate on `useReducedMotion()`.
- **Single token source:** change a value in `packages/design-tokens/src/tokens.ts` (and/or `theme.css`)
  and rebuild — web and native pick up the change with no forked styles.

## Consume from native

Import `nativeTheme(theme)` / `nativeStyles(theme)` from `@repo/ui-native` for token-correct RN styles.
Concrete RN New Arch + NativeWind components land with feature 032.
