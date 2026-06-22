# Phase 0 Research — UX Foundation (061)

## Drag-and-drop library
**Decision: `@dnd-kit` (core + sortable + accessibility + utilities).**
- First-class keyboard sensor (`KeyboardSensor` + `sortableKeyboardCoordinates`) → satisfies the
  mandatory complete keyboard equivalent (FR-003) without bespoke code.
- Built-in ARIA live-region announcer hooks (pickup/over/drop/cancel) → FR-006.
- Pointer + touch sensors with an activation distance to avoid accidental drags.
- Rejected: `react-dnd` (HTML5 backend has no keyboard story); native HTML5 DnD (poor a11y/touch).

## Fractional-rank strategy
**Decision: a base-62 lexicographic fractional-index helper (`@novaflow/view-blocks/rank`).**
- A drop computes a new `rank` strictly between its two neighbors → a single-attribute write, no
  sibling renumbering, replay-safe. RANK-MONOTONIC invariant guards strict-betweenness + no collision.
- Rejected: integer gap renumbering (O(n) rewrites, conflict-prone under concurrency).

## Theming
**Decision: CSS custom properties emitted from `@novaflow/design-tokens`, switched via `[data-theme]`.**
- A theme toggle flips one attribute → the whole app re-themes with no reload and no React remount.
- `light`/`dark` map the same token names to different values; token-name parity invariant prevents
  unstyled gaps. WCAG AA contrast is computed + asserted per theme (contrast unit test).
- Rejected: a CSS-in-JS theme object passed via context (forces remounts, re-themes are not instant).

## i18n
**Decision: framework-agnostic `@novaflow/i18n` core + `react-intl` (FormatJS) web binding.**
- Catalog + key registry + missing-key→default fallback live in the shared core (web + future mobile).
- `Intl.*` for date/number/relative-time per locale; `dir` attribute + structural RTL.
- Ships `en` (default/source of truth), `es`, and a generated pseudo-locale for testing.
- Rejected: i18next (heavier; FormatJS ICU + `Intl` is sufficient and tree-shakes well).

## a11y scanning
**Decision: `axe-core` via `vitest-axe` against jsdom-rendered views.**
- Asserts zero critical/serious violations per primary view + per UI primitive.
- `color-contrast` is disabled in jsdom (no canvas); AA contrast is gated separately by the
  design-tokens contrast unit test.

## Preference persistence
**Decision: an `account_preferences` node per (account, workspace) via the EXISTING node-write path.**
- No new route, no schema change. Choices apply client-side immediately; persist idempotently (LWW on
  the same attribute); a transient persistence failure never blocks the user.
