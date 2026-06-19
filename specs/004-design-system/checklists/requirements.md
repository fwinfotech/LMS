# Checklist: BOOTSTRAP — Design system (Lumen)

**Feature ID:** `004-design-system`

> A quality gate, not a task list. Bootstrap / presentation-only slice: many domain-oriented constitution
> articles are **N/A** and marked so. Each applicable item is traceable to the plan or a constitution article.

## Requirements coverage
- [x] Token set (light + dark) implemented and matches `references/design-system.md` (`tokens.ts` / `theme.css`).
- [x] Named motion keyframes exposed (`motion` token + `theme.css` keyframes).
- [x] Component inventory built covers the foundation needs (Button, Card/cards, Badge, Progress, StatTile,
      shell, ThemeProvider, a11y primitives). Remaining inventory deferred to 030–034 and tracked in tasks.md.
- [x] No `[NEEDS CLARIFICATION]` markers remain; deviations recorded in plan Complexity Tracking.

## Constitution compliance
- [N/A] Multi-tenancy (Art. IV): no data/tenant path — presentation-only.
- [N/A] Security & authz (Art. V): no routes or resources.
- [N/A] Privacy/consent (Art. VI): no personal data.
- [N/A] Async/events (Art. VII/XIV): no jobs or events.
- [N/A] API semantics (Art. X): no API surface.
- [N/A] Contract-first (Art. XI): no OpenAPI routes (no `contracts/`).
- [N/A] Clean/Hexagonal (Art. XII): no domain/infra layers; instead enforced **no circular deps**
      (`ui-*` → `design-tokens`, never reverse).
- [x] Frontend/a11y (Art. XVI/XIX): single token source, no forked styles; light + dark themes; WCAG 2.1 AA
      intent via a11y primitives (focus-visible ring, `VisuallyHidden`); `prefers-reduced-motion` honored on
      web (`theme.css` + `useReducedMotion()`); consumed only as `@repo/design-tokens` + `@repo/ui-web` /
      `@repo/ui-native`; React 19. _Native concrete components + reduced-motion hook land with 032 (inferred)._
- [x] Strict TS (Art. XVII): compiles under strict mode, no `any`, all flags on.
- [N/A] Audit (Art. II/IX): no sensitive actions.

## Tests (Art. XX)
- [x] Token-contract test present and passing (`design-tokens/src/tokens.test.ts`).
- [x] Component unit test present and passing (`ui-web/src/button.test.tsx`).
- [x] Native token-bridge test present and passing (`ui-native/src/native-theme.test.ts`).
- [N/A] Safety-invariant test (Art. II): none apply to a presentation-only slice.

## Gates
- [x] `pnpm turbo run typecheck lint build` green across all 3 packages.
- [x] `pnpm turbo run test` green; each package emits ESM + CJS + `.d.ts`; `theme.css` + Tailwind preset exported.

## Known deferrals (documented, not gate failures)
- [ ] Storybook visual-contract surface — not installed (plan Complexity Tracking).
- [ ] NativeWind runtime + jest-axe/axe-core a11y tests — deferred with their consumers.
- [ ] RN New Arch concrete components — feature 032.
