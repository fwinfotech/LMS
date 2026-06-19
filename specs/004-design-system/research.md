# Research: Design system (Lumen) — `004-design-system`

Key setup decisions and rationale. Bootstrap slice; grounded in the implemented packages.

## Decisions

- **Three packages, layered one-way.** `@repo/design-tokens` is the framework-agnostic source of truth;
  `@repo/ui-web` (React 19) and `@repo/ui-native` (token bridge) depend on it, never the reverse — no
  circular deps, single token source (Art. XVI).

- **Tokens as typed TS + CSS + Tailwind preset, from one definition.** `tokens.ts` holds the typed object;
  `theme.css` exposes the same values as CSS custom properties (`:root` light / `[data-theme="dark"]` dark)
  so colors are correct at first paint with zero JS; `preset.ts` (`lumenPreset`) lets web Tailwind and
  native NativeWind resolve identical tokens. One edit propagates everywhere → no forked styles.

- **Theme via `data-theme` attribute, not a JS-only store.** `ThemeProvider` flips the document-root
  attribute; CSS vars do the repaint. This keeps SSR/first-paint correct and the switch a single attribute
  change with no layout shift.

- **Reduced motion is a first-class contract (Art. XVI).** Motion keyframe names live in the `motion`
  token; `theme.css` suppresses them under `@media (prefers-reduced-motion: reduce)`; `@repo/ui-web`
  exports a `useReducedMotion()` helper for JS-driven animation gating.

- **tsup library builds, ESM + CJS + `.d.ts`.** Matches the 000 monorepo conventions; tree-shakeable
  per-component exports (no barrel-forced bundling). `design-tokens` additionally exports `./theme.css`.

- **`@repo/ui-native` ships a token bridge, not RN components (deferred to 032).** Bare React Native New
  Arch + NativeWind components require a native runtime/dev machine to build and test honestly. The bridge
  (`nativeTheme`, `nativeStyles`) shares tokens now; concrete components land with feature 032 which owns
  the device build. _(inferred from code + build-progress memory)_

## Deviations from the input plan (documented, not gaps in intent)

- **Storybook NOT installed.** The plan called for a story-per-component visual contract + reduced-motion
  addon. Component contracts are instead covered by Vitest + Testing Library and exercised by the consuming
  apps (005/030+). _(inferred — absent from the packages)_
- **NativeWind runtime + jest-axe/axe-core NOT added.** Both depend on consumers not present in this slice
  (NativeWind → native runtime in 032; axe → component a11y suites). a11y is enforced via the a11y
  primitives and role/name/keyboard assertions in Testing Library. _(inferred)_
- **Component inventory is the subset the foundation needed** (Button, Card/cards, Badge, Progress, StatTile,
  shell, ThemeProvider, VisuallyHidden, useReducedMotion). Table/Modal/Toast/Tabs/Input/Avatar/Skeleton and
  the focus-trap/roving-tabindex/aria-live/skip-link primitives ship with the experience features. _(inferred)_

## Assumptions

- Feature 000 (Monorepo & tooling) is delivered — provides the Turborepo + pnpm workspace, strict tsconfig
  base, ESLint/Prettier, Vitest, and CI gate these packages plug into.
- This slice provides `@repo/design-tokens` + `@repo/ui-web` + `@repo/ui-native` for 005 (frontend
  foundation) and the 030–034 experience features.
