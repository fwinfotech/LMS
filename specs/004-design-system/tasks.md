# Tasks: Design system (Lumen)

**Feature ID:** `004-design-system` · plan: `specs/004-design-system/plan.md`

> Bootstrap / tech slice — no domain, schema, or API layers. Tasks reflect what was actually scaffolded:
> three presentation packages, their tokens/components/bridge, and their tests (Art. XX). `[P]` =
> parallelizable (independent files/packages). Built in layer order: tokens → web/native consumers.

## Phase 1 — Setup (workspace registration)
- [x] T001 [setup] Scaffold `packages/design-tokens` — `package.json` (`@repo/design-tokens`, `type: module`,
      tsup build, ESM+CJS+`.d.ts` exports, `./theme.css` export), `tsconfig`, ESLint via `@repo/config-typescript`.
- [x] T002 [setup] [P] Scaffold `packages/ui-web` — `package.json` (`@repo/ui-web`, React 19 + react-dom
      peer deps, `@testing-library/react` + jsdom dev deps, dep on `@repo/design-tokens`), tsup build.
- [x] T003 [setup] [P] Scaffold `packages/ui-native` — `package.json` (`@repo/ui-native`, dep on
      `@repo/design-tokens`), tsup build.
- [x] T004 [setup] Register all 3 packages in the 000 pnpm workspace + Turborepo pipeline (build / lint /
      typecheck / test); enforce no circular deps (`ui-*` → `design-tokens`, never reverse).

## Phase 2 — Tokens (`@repo/design-tokens`, source of truth)
- [x] T010 [tokens] `tokens.ts` — typed token object: `lightColors`/`darkColors` (full Lumen palette incl.
      `-weak` status variants, `ring`, `topbar`), `fonts`, `radii`, `space`, `motion` (durations/easing +
      keyframe names), `Theme` type. Values verified against `references/design-system.md`.
- [x] T011 [tokens] `theme.css` — CSS custom properties for light (`:root`) and dark (`[data-theme="dark"]`)
      + the named motion keyframes, with animations suppressed under `@media (prefers-reduced-motion: reduce)`.
- [x] T012 [tokens] `preset.ts` — `lumenPreset` Tailwind / NativeWind preset (colors, borderRadius,
      fontFamily) so web + native resolve identical tokens.
- [x] T013 [tokens] `index.ts` — public exports (tokens, preset, types).
- [x] T014 [test] `tokens.test.ts` — token-contract tests: every documented token present in light + dark;
      shape/keys assertions.

## Phase 3 — Web component library (`@repo/ui-web`)
- [x] T020 [ui] `theme-provider.tsx` — `ThemeProvider` (sets `data-theme` on document root) + `useTheme()`
      (`theme`/`setTheme`/`toggle`); throws outside a provider.
- [x] T021 [ui] [P] `use-reduced-motion.ts` — `useReducedMotion()` a11y helper (Art. XVI).
- [x] T022 [ui] [P] `visually-hidden.tsx` — `VisuallyHidden` a11y primitive.
- [x] T023 [ui] [P] `button.tsx` — Button (variants / pill / loading / icon), role + name + state.
- [x] T024 [ui] [P] `card.tsx` + `cards.tsx` — Card (surface/elevation/interactive) + composite cards.
- [x] T025 [ui] [P] `badge.tsx` — Badge / Chip.
- [x] T026 [ui] [P] `stat-tile.tsx` — StatTile (Space Grotesk numerics + entrance motion).
- [x] T027 [ui] [P] `progress-bar.tsx` — Progress bar (growX).
- [x] T028 [ui] [P] `shell.tsx` — app shell / layout chrome primitives.
- [x] T029 [ui] `index.ts` — tree-shakeable per-component exports.
- [x] T030 [test] `button.test.tsx` — Vitest + Testing Library: render, variants, keyboard, role/name/state.

## Phase 4 — Native token bridge (`@repo/ui-native`)
- [x] T040 [native] `native-theme.ts` — `nativeTheme(theme)` (resolves shared color tokens) +
      `nativeStyles(theme)` (RN-StyleSheet-shaped, framework-free style objects).
- [x] T041 [native] `index.ts` — public exports.
- [x] T042 [test] `native-theme.test.ts` — bridge resolves correct light/dark tokens.

## Phase 5 — Verify & gate
- [x] T050 [gate] `pnpm turbo run typecheck lint build test` green across all 3 packages; types resolve;
      builds emit ESM + CJS + `.d.ts`; `theme.css` + preset exported.

## Deferred (documented; not part of this slice)
- [ ] D-1 Concrete React Native New Arch + NativeWind components in `@repo/ui-native` → **feature 032**.
- [ ] D-2 Storybook visual-contract surface + reduced-motion addon → not installed (see plan Complexity Tracking).
- [ ] D-3 jest-axe / axe-core zero-violation a11y tests → deferred with their consumers.
- [ ] D-4 Remaining inventory (Table, Modal/Dialog, Toast, Tabs, Input/Field, Avatar, Skeleton, focus-trap,
      roving-tabindex, aria-live region, skip-link) → ship with experience features 030–034.

## Safety invariants (Art. II)
- None — presentation-only slice; no safety invariant tests apply.
