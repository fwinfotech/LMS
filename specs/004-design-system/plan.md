# Implementation Plan: Design system (Lumen)

**Feature ID:** `004-design-system`
**Inputs:** `speckit-prompts/bootstrap/004-design-system.plan.md` · spec: _none_

> **BOOTSTRAP / TECH slice — there is no `spec.md`.** This is foundational tech setup governed directly
> by the constitution (Art. XVI accessibility/design-system, XIX frontend, XVII strict TS), not a
> behavior spec. It scaffolds the shared UI substrate that features 005 and 030–032 consume.
>
> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS); React 19 (`@repo/ui-web`); native token
  bridge in `@repo/ui-native` (concrete RN New Arch components deferred to 032). All Article-XVII flags
  on; no `any`.
- **Primary Dependencies:** React 19 + react-dom (peer in `@repo/ui-web`), the 000 workspace build tooling
  (Turborepo + pnpm + **tsup** library builds), `@testing-library/react` + jsdom (web component tests).
  Fonts (Plus Jakarta Sans / Space Grotesk / JetBrains Mono) referenced via CSS `font-family` tokens.
  _Storybook, NativeWind runtime, and jest-axe were specified in the plan but NOT installed in this slice
  (inferred — not present in the packages); see Complexity Tracking._
- **Storage:** none — pure presentation packages, no persistence.
- **Testing:** Vitest + Testing Library (web component render/variant/keyboard); Vitest token-contract
  tests (`design-tokens/src/tokens.test.ts`) and native token-bridge tests
  (`ui-native/src/native-theme.test.ts`); reduced-motion behavior covered via `useReducedMotion`.
- **Target Platform:** shared libraries consumed by web SPA, admin SPA, RN mobile — **no runtime service**.
- **Project Type:** SpecKit "monorepo / multi-package" — packages-only addition to the 000 Turborepo.
  No `apps/` or mobile dir created here (those land in 005/032).
- **Performance Goals:** token + base CSS kept small and tree-shakeable; per-import component exports (no
  barrel-forced bundling); theme switch (light↔dark) flips `data-theme` with CSS vars so first paint and
  switch have correct colors and no layout shift.
- **Constraints (Art. XVI/XIX):** WCAG 2.1 AA / GIGW intent; light + dark themes; every animation
  suppressible under `prefers-reduced-motion`; **single token source — no forked styles**; strict TS, no
  `any`; ships only presentation primitives — no API, tenant, or PII concerns.
- **Scale/Scope:** 3 packages (`@repo/design-tokens`, `@repo/ui-web`, `@repo/ui-native`), the full Lumen
  token set, the named motion keyframes, a ThemeProvider + a11y primitive, and the component inventory
  actually built (Button, Card, cards, Badge, Progress bar, StatTile, shell).

## Constitution Check

- [x] Gate 1 (pre-research): no violations — presentation-only; no domain/tenant/consent/persistence concerns apply.
- [x] Gate 2 (post-design): re-checked — single token source, light/dark, reduced-motion honored on web;
      native deferral and Storybook/NativeWind/axe omissions recorded in Complexity Tracking.

## Design notes

- **Packages (under `packages/`, registered in the 000 pnpm workspace + Turborepo pipeline):**
  - **`@repo/design-tokens`** — framework-agnostic source of truth. Emits: (a) a typed TS token object
    (`tokens.ts`: light/dark colors, fonts, radii, space, motion); (b) CSS custom properties for light
    (`:root`) and dark (`[data-theme="dark"]`) plus motion keyframes in `theme.css`; (c) a Tailwind /
    NativeWind **preset** (`preset.ts`, `lumenPreset`) so web and native resolve identical tokens. Built
    by tsup to ESM + CJS + `.d.ts`; `theme.css` shipped as a side-channel export (`./theme.css`).
  - **`@repo/ui-web`** — React 19 component library + `ThemeProvider`/`useTheme` + a11y primitives
    (`VisuallyHidden`, `useReducedMotion`). Library build (ESM + CJS + types), tree-shakeable, depends on
    `@repo/design-tokens`. React/react-dom are peer deps.
  - **`@repo/ui-native`** — **token bridge** for React Native: `nativeTheme(theme)` resolves the same
    color tokens and `nativeStyles(theme)` produces RN-StyleSheet-shaped, framework-free style objects.
    Concrete RN New Arch + NativeWind components are **deferred to feature 032** (inferred from code /
    confirmed in build-progress memory).
- **Tokens (`tokens.ts`, verified against the source):** light `--bg #f5f7fc` … `--primary #4f46e5`,
  status colors each with a `-weak` variant, `--ring rgba(79,70,229,.18)`, `--topbar` overlay; dark
  counterparts (`--bg #0c0f18`, `--primary #818cf8`, `--accent #38bdf8`, …). Typography tokens for Plus
  Jakarta Sans (body/UI), Space Grotesk (display + numerics), JetBrains Mono (mono). Radii scale
  `sm 8 / md 11 / lg 14 / xl 18 / pill 999`; spacing scale `xs…2xl`.
- **Motion system:** keyframe names exposed via the `motion` token (`riseIn, popIn, growX, growY, drawRing,
  floatY, blob, pulse, shimmer, slideL, fadeIn, frameIn`) with `durationMs` and `easing`; keyframes
  realized in `theme.css`. **HARD REQUIREMENT (Art. XVI):** animations suppressed under
  `prefers-reduced-motion`; a `useReducedMotion()` helper is exported from `@repo/ui-web`.
- **ThemeProvider + theming:** `ThemeProvider` sets `data-theme` on the document root and exposes
  `useTheme()` with `theme/setTheme/toggle`. CSS vars at `:root` give correct colors with zero JS
  (SSR/first-paint safe). The top-bar theme-toggle UI is built in 005/030, not here.
- **a11y primitives (Art. XVI):** focus-visible ring keyed to `--ring`, `VisuallyHidden`, and
  `useReducedMotion`. _Plan also listed focus-trap, roving-tabindex, aria-live Toast region, icon wrapper,
  skip-link; these ship with their consuming components in later slices (inferred — not in this package)._
- **Component inventory actually built in `@repo/ui-web`:** Button (variants/pill/loading), Card,
  composite cards (`cards.tsx`), Badge, Progress bar (growX), StatTile (Space Grotesk numerics), and the
  app shell (`shell.tsx`). _Table / Modal / Toast / Tabs / Input / Avatar / Skeleton from the plan
  inventory are deferred to the experience features (030–034) (inferred)._
- **infrastructure / build:** all 3 packages registered in the 000 Turborepo pipeline (build/lint/
  typecheck/test); each builds ESM + CJS + `.d.ts` via tsup; `design-tokens` additionally exports
  `theme.css` + the Tailwind preset; no circular deps (`ui-*` depend on `design-tokens`, never reverse).
- **observability:** n/a (no runtime service); consuming apps own client error reporting.
- **quickstart.md:** how an app imports `@repo/design-tokens/theme.css` + the preset, wraps in
  `ThemeProvider`, renders a Button/Card/StatTile in light + dark, toggles the theme, and verifies the
  reduced-motion path — verifiable via the package tests + the consuming apps in 005/030.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| `@repo/ui-native` is a token bridge, not RN components | Bare RN New Arch + NativeWind components need a native runtime/dev machine | Building RN components blind here would be untested; tokens shared now, components land with 032 (which owns the device build) |
| Storybook not installed | Visual review surface deferred; component contracts covered by Vitest + Testing Library and the consuming apps | Adding Storybook to the foundation added tooling weight without a consumer in this slice |
| NativeWind runtime + jest-axe/axe-core not added | NativeWind needs the native runtime (→032); a11y enforced via primitives + Testing Library role/name/keyboard assertions | Pulling axe/NativeWind here without their consumers deferred their value with no test benefit yet |
