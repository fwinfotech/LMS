# 004 — Design system (Lumen) · BOOTSTRAP `/speckit.plan`

Foundation slice. TECH setup governed by the constitution (Articles XVI accessibility/design-system,
XIX frontend, XVII strict TS). No `/speckit.specify` — this is the shared UI substrate features
005 and 030–032 consume. Paste the block below into `/speckit.plan`.

```
Implement per .specify/memory/constitution.md; run the Constitution Check before Phase 0 research and
re-check after Phase 1 design (record any deviation in Complexity Tracking). This is a foundation
slice: scaffold the Lumen design system as shared packages, pixel-faithful to references/design-system.md
(source: Lumen LMS.dc.html + support.js at /Users/fwinfotech/Downloads/animation-design-system/project/).
Read the source HTML/CSS for exact values; recreate the visual output, not the prototype's DOM.

Technical Context (fill all nine):
- Language/Version: TypeScript 5.9 strict (Node.js 24 LTS); React 19 (@repo/ui-web), React Native New
  Arch + NativeWind (@repo/ui-native). All Article-XVII flags on; no `any`.
- Primary Dependencies: React 19, React Native (New Arch), NativeWind, the workspace build tooling from
  000 (Turborepo + pnpm + tsup/Vite library builds), Storybook (web) for component review, fonts
  Plus Jakarta Sans / Space Grotesk / JetBrains Mono.
- Storage: none (no persistence — pure presentation packages).
- Testing: Vitest + Testing Library (web components), jest-axe / axe-core (a11y), RN Testing Library
  (native), visual/snapshot tests for tokens and motion; reduced-motion behavior tests.
- Target Platform: shared libraries consumed by web SPA, admin SPA, RN mobile (no runtime service).
- Project Type: SpecKit "monorepo / multi-package" — packages-only addition to the 000 Turborepo
  (4-app monorepo extension: these packages are consumed by apps/web, apps/admin, apps/mobile in 005).
  No apps/ or mobile dir created here.
- Performance Goals: token + base CSS bundle ≤ 15KB gzip; tree-shakeable component exports (per-import,
  no barrel-forced bundling); theme switch (light↔dark) repaints ≤ 1 frame with no layout shift.
- Constraints (Art. XVI/XIX): WCAG 2.1 AA / GIGW; light + dark themes; every animation disabled under
  prefers-reduced-motion; no forked styles (single token source); strict TS, no `any`; ships only
  presentation primitives — no API, tenant, or PII concerns in this slice.
- Scale/Scope: ~3 packages, the full Lumen token set, the 9 named motion keyframes, and the component
  inventory below (buttons, cards, nav, stat tiles, progress, tables, modals, toasts) + theming
  provider + a11y primitives.

Design notes (route detail to the artifacts):
- packages to scaffold (under packages/, registered in the 000 pnpm workspace + Turborepo pipeline):
  - @repo/design-tokens — framework-agnostic source of truth. Emits: (a) CSS custom properties for
    light (:root) and dark ([data-theme="dark"]); (b) a typed TS token object (colors/space/radii/
    shadows/typography/motion) for RN + JS consumers; (c) a NativeWind/tailwind preset so web and
    native resolve identical tokens. Build outputs: .css, .js/.d.ts, tailwind-preset.
  - @repo/ui-web — React 19 component library (the inventory below), a ThemeProvider, and a11y
    primitives. Library build (ESM + types), tree-shakeable, "use client" boundaries marked.
  - @repo/ui-native — React Native (New Arch) + NativeWind mirror of the same primitives where they
    apply (buttons, cards, nav, stat tiles, progress, modals/sheets, toasts; tables→list equivalents),
    sharing tokens via the tailwind preset.
- tokens (from references/design-system.md — verify exact hex/rgba against the source):
  - Light: --bg #f5f7fc, --surface #ffffff, --surface-2 #f3f5fb, --inset #eef1f8, --border #e8eaf3,
    --text #161a27, --muted #5d6478, --faint #969db2, --primary #4f46e5, --primary-2 #6366f1,
    --primary-weak #eef0ff, --on-primary #ffffff, --accent #0ea5e9, --success #15a34a, --warn #d97706,
    --danger #e11d48 (each status color with a -weak variant), --ring rgba(79,70,229,.18), layered
    --shadow / --frame-shadow.
  - Dark ([data-theme="dark"]): --bg #0c0f18, --surface #151a26, --text #eef1fa, --primary #818cf8,
    --accent #38bdf8, plus the dark counterparts of every light token.
  - Typography: Plus Jakarta Sans (body/UI 400–800), Space Grotesk (display headings + numeric stats
    500–700), JetBrains Mono (code/metrics/timers/URLs). Self-host fonts in the tokens package with
    font-display: swap; expose font-family + weight tokens.
  - Shape: radii ~11–18px scale; pill controls; multi-layer soft shadows.
- motion system (the 9 named keyframes from the roadmap, ported faithfully from support.js / source CSS):
  riseIn, popIn, growX, drawRing, blob, pulse, shimmer, slideL, frameIn. Transitions ~.28–.4s ease.
  Expose as CSS keyframes + utility classes (web) and as RN Animated/Reanimated-compatible motion
  tokens (native). HARD REQUIREMENT (Art. XVI): wrap every keyframe/animation under
  @media (prefers-reduced-motion: reduce) → animation: none / transition: none on web, and gate native
  animations behind a reduce-motion hook (AccessibilityInfo.isReduceMotionEnabled). Provide a
  useReducedMotion() helper exported from both ui packages.
- ThemeProvider + theming: a provider that sets data-theme (web) / theme context (native), reads the
  initial theme from system preference + persisted choice, and exposes a useTheme()/toggle. Document
  the top-bar theme-toggle contract (built in 005/030, not here). Tokens MUST work with zero JS (CSS
  vars present at :root) so SSR/first-paint has correct colors.
- a11y primitives (Art. XVI): focus-visible ring (uses --ring), VisuallyHidden, focus-trap for modals,
  roving-tabindex helpers for nav/menus, accessible Toast region (aria-live polite/assertive), an icon
  wrapper requiring aria-label, and a skip-link. Every interactive primitive ships role + name + state
  and a documented keyboard model. Color pairings verified ≥ 4.5:1 (text) / 3:1 (large/UI) in both
  themes.
- component inventory (build in @repo/ui-web; mirror applicable ones in @repo/ui-native):
  Button (primary/secondary/ghost/danger + pill + loading + icon), Card (surface, elevation,
  interactive), Navigation (top bar with org chip, side/segmented nav, the per-role nav shells from
  references/design-system.md — Learn / Teach / Administer), StatTile (Space Grotesk numerics +
  growX/popIn entrance), Progress (bar via growX + ring via drawRing), Table (sortable header,
  zebra, density, empty/loading states), Modal/Dialog (focus-trap, Esc, overlay, frameIn entrance),
  Toast (queue + aria-live + auto-dismiss), plus supporting primitives the screens need
  (Badge/Chip, Avatar, Input/Field, Skeleton via shimmer, Tabs). Do NOT assemble screens here.
- Storybook (web): a story per component + a tokens/theme overview story + a reduced-motion toggle
  addon, serving as the visual contract and the review surface for pixel-fidelity vs the source.
- infrastructure / build: register all 3 packages in the 000 Turborepo pipeline (build, lint,
  typecheck, test); each package builds ESM + .d.ts; design-tokens additionally emits its .css +
  tailwind preset; no circular deps (ui-* depend on design-tokens, never the reverse).
- observability: n/a (no runtime service); note that consuming apps own any client error reporting.
- quickstart.md: how an app imports @repo/design-tokens CSS + tailwind preset, wraps in ThemeProvider,
  renders a Button/Card/StatTile in light+dark, toggles the theme, and verifies reduced-motion + an
  axe pass — runnable end-to-end against Storybook.

Constitution Check (run at BOTH gates): Art. XVI — single token source, no forked styles, WCAG 2.1
AA, light/dark, prefers-reduced-motion honored on web AND native; Art. XIX — packages consumed only as
@repo/design-tokens + @repo/ui-web/@repo/ui-native, React 19 / RN New Arch; Art. XVII — strict TS, no
`any`, all flags. No domain/tenant/consent/persistence concerns enter this slice (none apply).

Assumes feature 000 (Monorepo & tooling) is already delivered (provides the Turborepo + pnpm workspace,
strict tsconfig base, ESLint/Prettier, Vitest, and CI pipeline these packages plug into). This slice
provides @repo/design-tokens + @repo/ui-web + @repo/ui-native for 005 (frontend foundation) and the
030–032 experience features.

Per Article XX, enumerate the tests this slice ships: token-contract tests (every documented CSS var
present in light + dark; contrast assertions); component unit tests (render, variants, keyboard +
role/name/state) via Vitest + Testing Library; a11y tests (jest-axe/axe-core zero-violation per
component, both themes); reduced-motion tests (animations/transitions suppressed when
prefers-reduced-motion / RN reduce-motion is set); RN Testing Library tests for native primitives;
build/export tests (tree-shakeable, types resolve, tailwind preset loads). No safety-invariant (Art. II)
tests apply to this presentation-only slice.

Backend per references/backend-stack.md, frontend per references/frontend-stack.md, UI per references/design-system.md (@repo/design-tokens + @repo/ui-web/@repo/ui-native). OpenAPI-first (XI), clean/hexagonal (XII), strict TS (XVII), Zod for external payloads (XVIII). Per Article XX enumerate the tests this feature ships (incl. safety-invariant tests, Art. II). Run the constitution compliance check at both gates.
```
