# Tasks: UX Foundation — Drag-and-Drop, Design System, a11y/i18n, Onboarding

**Feature Branch**: `061-ux-foundation`

**Created**: 2026-06-20

**Status**: Draft

**Input**: Design documents from `/specs/061-ux-foundation/` (spec.md, plan.md)

**Tests**: INCLUDED — the constitution mandates ≥1 named safety-invariant test per feature plus unit/integration
coverage. Vitest projects are `unit` / `integration` / `invariants` (locked). Named invariants for this epic:
**DROP-SINGLE-TARGET** (a drop resolves to exactly one `{status, rank}`), **RANK-MONOTONIC** (the fractional-rank
helper returns a value strictly between its neighbors), plus preference-idempotence, i18n key-fallback, token-name
parity, and onboarding-shown-once.

**Organization**: Tasks are grouped by user story (US1–US5) so each story is independently implementable and testable.
Setup → Foundational (shared, blocking) → per-story (P1, P1, P2, P2, P3) → Polish.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story (US1–US5); shared/unlabeled tasks are setup or cross-cutting foundation
- All paths are exact NovaFlow monorepo paths

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the new packages, web directories, and client dependencies the rest of the epic builds on.

- [ ] T001 Create the `@novaflow/design-tokens` package skeleton: `packages/design-tokens/package.json`,
  `packages/design-tokens/tsconfig.json`, `packages/design-tokens/src/index.ts` (empty barrel), and register it in
  the root `pnpm-workspace.yaml` / Turborepo pipeline.
- [ ] T002 [P] Create the `@novaflow/i18n` package skeleton: `packages/i18n/package.json`,
  `packages/i18n/tsconfig.json`, `packages/i18n/src/index.ts` (empty barrel), and register it in the workspace.
- [ ] T003 [P] Add web client dependencies in `apps/web/package.json`: `@dnd-kit/core`, `@dnd-kit/sortable`,
  `@dnd-kit/accessibility`, `react-intl`, plus dev deps `@axe-core/react`, `vitest-axe`, `axe-core`; add
  `@novaflow/design-tokens` and `@novaflow/i18n` as workspace deps. Run `pnpm install`.
- [ ] T004 [P] Create empty web feature directories with barrels: `apps/web/src/ui/index.ts`,
  `apps/web/src/theme/` , `apps/web/src/i18n/`, `apps/web/src/preferences/`, `apps/web/src/onboarding/`.
- [ ] T005 [P] Add the no-literal lint rule + config: `apps/web/eslint-rules/no-style-literals.js` (ban raw hex
  colors and fixed-pixel layout literals in component style props) and wire it into the web ESLint config
  (`apps/web/.eslintrc.cjs` or flat config). Rule is authored here; the asserting test lands in Polish (T056).

**Checkpoint**: Packages and directories exist, deps installed, lint rule registered. No behavior yet.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The shared, framework-agnostic core every user story consumes — design tokens, the i18n core, the
fractional-rank helper, and the per-account preference-node read/write path. **No user story can begin until this
phase is complete** (every view migration, every persisted choice, and every drop depends on it).

**⚠️ CRITICAL**: Blocks all of Phases 3–7.

### Design-token source (feeds US2/US3/US4/US5)

- [ ] T006 [P] Define named tokens in `packages/design-tokens/src/tokens.ts`: color, space, radius, typography,
  elevation, z-index token names (FR-008).
- [ ] T007 [P] Define `light` and `dark` token-value maps (same names → different values) in
  `packages/design-tokens/src/themes.ts` (FR-009).
- [ ] T008 Emit tokens as CSS custom properties (`:root` / `[data-theme=...]`) in
  `packages/design-tokens/src/css-vars.ts` (depends on T006, T007).
- [ ] T009 [P] Implement WCAG 2.1 AA contrast-ratio computation in `packages/design-tokens/src/contrast.ts`
  (used by the contrast gate; FR-012).
- [ ] T010 Export the token API from `packages/design-tokens/src/index.ts` (depends on T006–T009).
- [ ] T011 [P] **Invariant test (token-name parity)**: `packages/design-tokens/src/tokens.invariant.test.ts` —
  `light` and `dark` expose the IDENTICAL token-name set (no unstyled gap on theme switch; SC-004).
- [ ] T012 [P] **Unit test (contrast)**: `packages/design-tokens/src/contrast.unit.test.ts` — every shipped theme's
  text/UI foreground-background pair meets AA (4.5:1 normal, 3:1 large/UI; FR-012/SC-004).

### i18n core (feeds US4 + all localized strings in US1/US3/US5)

- [ ] T013 [P] Define the catalog type + key registry in `packages/i18n/src/catalog.ts` (FR-019/FR-022).
- [ ] T014 [P] Author the default `en` catalog (key source of truth) in `packages/i18n/src/locales/en.ts`.
- [ ] T015 [P] Author the second locale `es` in `packages/i18n/src/locales/es.ts` (FR-022).
- [ ] T016 Generate the pseudo-locale in `packages/i18n/src/locales/pseudo.ts` from the `en` keys (testing; FR-022)
  (depends on T014).
- [ ] T017 Implement active-locale resolution + missing-key → default fallback in `packages/i18n/src/resolve.ts`
  (depends on T013, T014).
- [ ] T018 [P] Implement `Intl` date/number/relative-time formatting per locale in `packages/i18n/src/format.ts`
  (FR-021).
- [ ] T019 [P] Implement ltr/rtl direction resolution in `packages/i18n/src/direction.ts` (FR-023).
- [ ] T020 Export the i18n API from `packages/i18n/src/index.ts` (depends on T013–T019).
- [ ] T021 [P] **Invariant test (key-fallback)**: `packages/i18n/src/resolve.invariant.test.ts` — a missing key NEVER
  yields a raw key or blank; it falls back to the default-locale string (FR-022/SC-007).
- [ ] T022 [P] **Unit test (formatting)**: `packages/i18n/src/format.unit.test.ts` — dates/numbers/relative times
  reformat correctly per locale (FR-021).

### Fractional-rank reorder helper (feeds US1)

- [ ] T023 Add `reorderRank(prev, next)` fractional-index helper in `packages/view-blocks/src/rank.ts` (computes a
  drop's new `rank` between two neighbors without renumbering siblings) and export it from
  `packages/view-blocks/src/index.ts`.
- [ ] T024 [P] **Invariant test (RANK-MONOTONIC)**: `packages/view-blocks/src/rank.invariant.test.ts` — the result is
  always strictly between its neighbors and never collides, for boundary (head/tail/empty) and dense cases.

### Per-account preference node (cross-cutting persistence, feeds US2/US4/US5)

- [ ] T025 Implement `account_preferences` node resolve/create for `(account, workspace)` in
  `apps/web/src/preferences/preference-node.ts` — uses the existing `@novaflow/api-client` node-write path; no new
  route, no schema change (FR-029).
- [ ] T026 Implement `use-preferences.ts` in `apps/web/src/preferences/use-preferences.ts` — read/write
  `themeMode` | `locale` | `onboardingCompleted` on the preference node; applies client-side immediately and
  persists idempotently in the background, using workspace-scoped TanStack Query keys (FR-029) (depends on T025).
- [ ] T027 [P] **Invariant test (preference-idempotence)**: `apps/web/src/preferences/use-preferences.invariant.test.ts` —
  a retried/replayed preference write produces exactly one effect (LWW on the same attribute) AND the chosen value
  still applies client-side when persistence fails (FR-029/SC-010).

**Checkpoint**: Tokens, i18n core, rank helper, and preference persistence exist and are green. User stories US1–US5
can now proceed (in priority order, or in parallel by separate developers).

---

## Phase 3: User Story 1 — Drag a task across a board, list, or calendar (Priority: P1) 🎯 MVP

**Goal**: Replace arrow-button board moves with real pointer/touch/keyboard drag-and-drop on board, list, and
calendar; drops write through the existing idempotent collaborative path and revert optimistically on rejection.

**Independent Test**: Load a board with cards in two columns; drag a card from "Open" to "In progress" (and via
keyboard: focus card, grab key, arrow to target, drop key); confirm the card renders in the new column, `status`
updates, persists across reload, a second session sees the move, and a rejected drop reverts within the gesture.

### Tests for User Story 1 (write first; ensure they FAIL before implementation)

- [ ] T028 [P] [US1] **Invariant test (DROP-SINGLE-TARGET)**: extend
  `apps/web/src/components/board-actions.invariant.test.ts` — a drop resolves to exactly one `{status, rank}` (no
  card in two columns, no double-effect) for board, list, and calendar drop paths (FR-001/FR-002/FR-005).
- [ ] T029 [P] [US1] Unit test: extend `apps/web/src/components/board-view.unit.test.tsx` — keyboard-drag completes a
  status move identically to pointer drop, AND a server-rejected drop reverts the card to origin with a typed,
  localized error banner (FR-003/FR-005).
- [ ] T030 [P] [US1] Integration test: `apps/sync-server/src/board-drop.integration.test.ts` — a drop write replayed
  through the idempotent path produces exactly one effect, and a concurrent remote status change surfaces a Conflict
  Card rather than a silent overwrite (FR-004; rides the existing write/conflict path, no new route).

### Implementation for User Story 1

- [ ] T031 [US1] Extend `apps/web/src/components/board-actions.ts` — add `dropTarget()` resolving a drop to exactly
  one `{status, rank}` using `reorderRank` (from T023); keep/relabel the legacy arrow logic only as the keyboard
  equivalent (FR-001/FR-007).
- [ ] T032 [US1] Rewrite `apps/web/src/components/board-view.tsx` with `@dnd-kit` (core + sortable + accessibility):
  pointer/touch + keyboard sensors, droppable columns, sortable cards, ARIA live-region announcer for pickup / target /
  drop / cancel; remove the arrow-button move affordance; honor `prefers-reduced-motion` (FR-001/FR-003/FR-006/FR-007)
  (depends on T031, T023, and the live-region from T040 if shared — otherwise a local announcer).
- [ ] T033 [US1] Wire drops to the existing `useUpdateNode` / `SyncEngine` write path with optimistic update +
  revert-on-rejection and a typed localized error banner (never blank-screen, never duplicate card) (FR-004/FR-005)
  (depends on T032).
- [ ] T034 [P] [US1] Extend `apps/web/src/components/calendar-view.tsx` — make days droppable; a drag updates the
  node's `date` attribute via the same write path (FR-002) (depends on T023, T033 pattern).
- [ ] T035 [P] [US1] Extend `apps/web/src/components/table-view.tsx` — sortable rows for ordered-list reorder updating
  the `rank` attribute via the same write path (FR-002) (depends on T023, T033 pattern).

**Checkpoint**: Board/list/calendar drag works by pointer, touch, and keyboard; drops persist via the existing path,
revert on rejection, and announce to AT. US1 is independently demoable (MVP).

---

## Phase 4: User Story 2 — Switch theme and use NovaFlow at any screen size (Priority: P1)

**Goal**: Replace the frozen dark inline-token object with the shared design-token system; provide light/dark/match-
system theming that re-themes instantly without reload and persists per account; make every primary view responsive
from ≈320px to ≥1280px with no horizontal overflow.

**Independent Test**: Toggle the theme control — background/surface/text/accent all change coherently and survive
reload; switch to "Match system" and change OS appearance — app follows without reload; resize desktop → phone — no
horizontal scrollbar, nav collapses, content reflows to one column.

### Tests for User Story 2 (write first; ensure they FAIL before implementation)

- [ ] T036 [P] [US2] Unit test: `apps/web/src/theme/theme-provider.unit.test.tsx` — selecting Light/Dark/System sets
  `[data-theme]` instantly with no remount and no unstyled element; choice round-trips through the preference node
  (FR-009/FR-010/SC-004).
- [ ] T037 [P] [US2] Unit test: `apps/web/src/components/responsive.unit.test.tsx` — every primary view renders with no
  horizontal overflow from 320px to ≥1280px and nav collapses on narrow viewports (FR-011/SC-005).

### Implementation for User Story 2

- [ ] T038 [US2] Emit the design-token CSS custom properties into the web app at
  `apps/web/src/ui/tokens.css` (sourced from `@novaflow/design-tokens` css-vars; `:root` + `[data-theme=light|dark]`)
  and import it once at app root (FR-008/FR-013).
- [ ] T039 [P] [US2] Build the web primitives over tokens in `apps/web/src/ui/primitives.tsx`
  (`Button`, `IconButton`, `Input`, `Card`, `Surface`, `Stack`, `Text`) — the only place style values live; consume
  tokens, never literals (FR-008) and `apps/web/src/ui/index.ts` re-export.
- [ ] T040 [P] [US2] Add the responsive/layout primitives + container queries (token-driven flex/grid, fluid from
  ≈320px) within `apps/web/src/ui/primitives.tsx` / a `layout.tsx` so views reflow to a single readable column
  (FR-011).
- [ ] T041 [US2] Implement `apps/web/src/theme/theme-provider.tsx` (sets `[data-theme]`; light/dark/system; instant,
  no reload; listens to `prefers-color-scheme` for system mode) and `apps/web/src/theme/use-theme.ts` (read/set
  `themeMode` via `use-preferences`) (FR-009/FR-010) (depends on T026, T038).
- [ ] T042 [US2] Delete `apps/web/src/theme.ts` (frozen dark inline tokens) and migrate `apps/web/src/app.tsx` /
  `apps/web/src/main.tsx` to mount `ThemeProvider` + import `tokens.css` (FR-008) (depends on T038, T041).
- [ ] T043 [P] [US2] Migrate `apps/web/src/components/app-shell.tsx` off `theme.ts` onto tokens + responsive nav
  collapse + a theme toggle control (FR-008/FR-009/FR-011) (depends on T039, T041).
- [ ] T044 [P] [US2] Migrate the remaining primary views off `theme.ts` onto tokens + responsive layout:
  `apps/web/src/components/{board-view,calendar-view,table-view,timeline-view,my-day-view,my-day-page,query-console,
  conflict-card,node-inspector,insights-view,status,sync-indicator,workspace-switcher,sign-in}.tsx`
  (FR-008/FR-011) (depends on T039, T040, T042).

**Checkpoint**: The whole app re-themes instantly with zero unstyled elements, persists per account, and is responsive
320→1280 with no horizontal overflow. `theme.ts` is gone and no view reads literals.

---

## Phase 5: User Story 3 — Use NovaFlow with assistive technology (a11y audit pass) (Priority: P2)

**Goal**: Keyboard-only and screen-reader users complete the core journeys; every interactive element is reachable,
announced, and operable; modals/drawers trap and restore focus; skip-to-content exists; automated axe scans report
zero critical/serious violations per primary view.

**Independent Test**: Tab through each primary view — visible focus everywhere, logical order, no trap, working
skip-to-content, AT announces role/name/state; run the automated axe scan per view — zero critical/serious.

### Tests for User Story 3 (write first; ensure they FAIL before implementation)

- [ ] T045 [P] [US3] Integration (axe) test: `apps/web/src/components/views.axe.integration.test.tsx` — axe-core scan
  of each primary view (board, table, timeline, calendar, node inspector, query console, conflict inbox, my-day, app
  shell) reports zero critical/serious violations (FR-017/SC-006).
- [ ] T046 [P] [US3] Unit test: `apps/web/src/ui/modal.unit.test.tsx` — focus moves into the modal on open, is
  trapped while open, and returns to the trigger on close (FR-015).
- [ ] T047 [P] [US3] Integration (axe) test: `apps/web/src/ui/ui.axe.integration.test.tsx` — axe scan of the UI
  primitives reports zero critical/serious (FR-016/FR-017).

### Implementation for User Story 3

- [ ] T048 [US3] Implement the focus-trap + restore `Modal`/`Drawer` in `apps/web/src/ui/modal.tsx` (FR-015) and add a
  visible focus-ring token usage across primitives in `apps/web/src/ui/primitives.tsx` (FR-014).
- [ ] T049 [P] [US3] Implement `apps/web/src/ui/skip-link.tsx` (skip-to-main-content ahead of nav) and wire it into
  `apps/web/src/components/app-shell.tsx` (FR-018).
- [ ] T050 [P] [US3] Implement the shared live-region announcer in `apps/web/src/ui/live-region.tsx` for async
  outcomes (save/sync/drag-result/error); have `board-view.tsx` (T032) and the error banners use it (FR-016).
- [ ] T051 [US3] Accessibility pass across primary views — accessible names on icon-only buttons, logical focus order,
  no keyboard traps, applied modal focus-trap to `apps/web/src/components/conflict-card.tsx` and drawer focus-trap to
  `apps/web/src/components/node-inspector.tsx`, and keyboard operability across
  `apps/web/src/components/{board-view,calendar-view,table-view,timeline-view,my-day-view,query-console,app-shell}.tsx`
  (FR-014/FR-015/FR-016) (depends on T048, T049, T050).

**Checkpoint**: All core journeys are keyboard-only completable with visible focus; modals/drawers trap+restore;
skip-link works; axe scans are zero-critical/serious per primary view.

---

## Phase 6: User Story 4 — Use NovaFlow in another language (internationalization) (Priority: P2)

**Goal**: All interface chrome sources from message catalogs; users select a language that persists per account;
dates/numbers/relative times format per locale; missing keys fall back to default; RTL layout mirrors; user-authored
content is shown verbatim.

**Independent Test**: Switch to `es` (and the pseudo-locale + an RTL check) — chrome strings change, dates/numbers
reformat, layout mirrors for RTL, choice persists across reload, user content unchanged, no raw keys visible.

### Tests for User Story 4 (write first; ensure they FAIL before implementation)

- [ ] T052 [P] [US4] Unit test: `apps/web/src/i18n/intl-provider.unit.test.tsx` — selecting a locale renders chrome
  from that catalog, reformats dates/numbers, sets the `dir` attribute for RTL, falls back to default on missing
  keys, and the choice round-trips through the preference node (FR-019/FR-020/FR-021/FR-022/FR-023).

### Implementation for User Story 4

- [ ] T053 [US4] Implement `apps/web/src/i18n/intl-provider.tsx` (`react-intl` `<IntlProvider>` wired to the active
  locale + `dir` attribute from `@novaflow/i18n`) and `apps/web/src/i18n/use-locale.ts` (read/set `locale` via
  `use-preferences`) (FR-019/FR-020/FR-023) (depends on T020, T026).
- [ ] T054 [US4] Mount `<IntlProvider>` in `apps/web/src/app.tsx`, add a language-select control to
  `apps/web/src/components/app-shell.tsx`, and apply `dir`/logical-CSS to the layout primitives for RTL
  (FR-020/FR-023) (depends on T053).
- [ ] T055 [US4] Replace hard-coded display strings with catalog lookups across primary views — register every chrome
  string used in
  `apps/web/src/components/{app-shell,board-view,calendar-view,table-view,timeline-view,my-day-view,my-day-page,
  query-console,conflict-card,node-inspector,insights-view,status,sync-indicator,workspace-switcher,sign-in}.tsx`
  in `packages/i18n/src/locales/en.ts` (+ `es.ts`) and read them via `react-intl`; keep user-authored node
  titles/comments verbatim (FR-019/FR-024) (depends on T053).

**Checkpoint**: 100% of chrome resolves from catalogs; switching to `es`/pseudo/RTL changes chrome, reformats
dates/numbers, mirrors layout, persists, and shows zero raw keys; user content unchanged.

---

## Phase 7: User Story 5 — First-run onboarding and empty states (Priority: P3)

**Goal**: A new/empty user is guided — a dismissible, keyboard/SR-operable, localized first-run flow shown once per
account (re-openable from help), and a contextual empty state on every primary view distinguishing "no data yet" from
"no filter matches".

**Independent Test**: Sign in as an account that never completed onboarding — the flow appears, advances, skips,
dismisses, and does not reappear; re-open it from the help affordance. Open each primary view with no matching nodes —
a contextual empty state with an explanation + primary action renders (not a blank panel).

### Tests for User Story 5 (write first; ensure they FAIL before implementation)

- [ ] T056 [P] [US5] **Invariant test (onboarding-shown-once)**:
  `apps/web/src/onboarding/use-onboarding.invariant.test.ts` — once `onboardingCompleted` is set, the flow NEVER
  reappears on re-entry, and is re-openable on demand (FR-026/SC-008).
- [ ] T057 [P] [US5] Unit test: `apps/web/src/onboarding/onboarding-flow.unit.test.tsx` — the flow is keyboard- and
  SR-operable (focus trapped, advance/skip/dismiss reachable) and localized (FR-025).

### Implementation for User Story 5

- [ ] T058 [US5] Implement `apps/web/src/onboarding/use-onboarding.ts` — shows once per account via
  `onboardingCompleted` on the preference node; exposes re-open from a help affordance (FR-025/FR-026)
  (depends on T026).
- [ ] T059 [US5] Implement `apps/web/src/onboarding/onboarding-flow.tsx` — keyboard/SR-operable (uses the `Modal`
  focus-trap from T048), localized (react-intl from T053), advanceable/skippable/dismissible; wire a persistent help
  affordance into `apps/web/src/components/app-shell.tsx` (FR-025/FR-026) (depends on T058, T048, T053).
- [ ] T060 [US5] Implement the contextual empty-state primitive in `apps/web/src/ui/empty-state.tsx` — explanation +
  primary action, localized, distinguishing "no data yet" from "no matches for current filter/search"
  (FR-027/FR-028) (depends on T039, T053).
- [ ] T061 [US5] Render the empty state on every primary view with no matching nodes:
  `apps/web/src/components/{board-view,table-view,timeline-view,calendar-view,query-console,conflict-card,my-day-view}.tsx`
  — each offers the correct primary action (create/import vs. clear filter) (FR-027/FR-028) (depends on T060).

**Checkpoint**: New account sees onboarding exactly once and can re-open it; every primary view shows a contextual
empty state (never a bare blank panel), correctly distinguishing empty-dataset from empty-filter-result.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story gates and final hardening.

- [ ] T062 [P] Token-literal-ban test: `apps/web/src/ui/no-style-literals.unit.test.ts` asserting the ESLint rule
  (T005) finds zero raw hex colors or fixed-pixel layout literals in component style props across `apps/web/src`
  (FR-008/SC-003).
- [ ] T063 [P] i18n no-hardcoded-strings test: `apps/web/src/i18n/no-hardcoded-strings.unit.test.ts` asserting no
  hard-coded display strings remain in components (every chrome string resolves from a catalog) (FR-019/SC-007).
- [ ] T064 Error-discipline pass: confirm no primary view blank-screens on any of these flows — drop rejection, theme/
  locale persistence failure, and load errors all render an inline banner or the existing `ErrorBoundary`
  (`apps/web/src/components/error-boundary.tsx`) with a typed, localized message (FR-030; verify against
  `apps/web/src/components/error-boundary.invariant.test.tsx`).
- [ ] T065 [P] Author the Phase 1 design docs referenced by the plan:
  `specs/061-ux-foundation/research.md`, `data-model.md`, `quickstart.md`, and `contracts/` (token-name contract +
  message-catalog key contract).
- [ ] T066 Run the full gate green: `pnpm turbo run typecheck lint build` + Vitest `unit` + `integration` +
  `invariants` projects; fix any failures.
- [ ] T067 Run `specs/061-ux-foundation/quickstart.md` validation end-to-end (toggle theme, switch locale,
  keyboard-drag a card, see onboarding + an empty state) and confirm SC-001..SC-010.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Setup. **BLOCKS all user stories** — design tokens, i18n core, rank helper,
  and preference persistence are consumed by every story.
- **User Stories (Phases 3–7)**: All depend on Foundational completion. After that:
  - US1 (P1, Phase 3) and US2 (P1, Phase 4) are the MVP pair and can run in parallel (different files).
  - US3 (P2, Phase 5) layers on US2 primitives (focus ring, modal) but is independently testable.
  - US4 (P2, Phase 6) is independent of US1/US3; it touches the same view files as US2 (sequence after US2 to avoid
    conflicts).
  - US5 (P3, Phase 7) reuses US2's `Modal` (T048) and US4's i18n (T053); naturally last.
- **Polish (Phase 8)**: Depends on all desired user stories being complete.

### User Story Dependencies

- **US1 (P1)**: Needs Foundational `rank.ts` (T023) + preference path not required; otherwise standalone.
- **US2 (P1)**: Needs Foundational tokens (T006–T012) + preference path (T025–T027). Establishes the `ui/` primitives,
  `tokens.css`, and `ThemeProvider` that US3/US4/US5 reuse.
- **US3 (P2)**: Best after US2 (uses the focus-ring token and `Modal`); axe tests can be authored independently.
- **US4 (P2)**: Needs Foundational i18n core (T013–T022) + preference path (T025–T027). Best sequenced after US2 since
  both edit the primary-view files (T044 vs. T055).
- **US5 (P3)**: Needs preference path (T026), US2 `Modal` (T048), US4 i18n (T053).

### Within Each User Story

- Tests (the `### Tests for User Story N` block) are written first and must FAIL before implementation.
- Shared helpers/primitives before the views that consume them.
- Core implementation before integration/wiring; story complete before moving to the next priority.

### Parallel Opportunities

- **Setup**: T002, T003, T004, T005 run in parallel (T001 sets up the workspace registration both packages share).
- **Foundational**: the three lanes are independent and parallelizable — design-tokens (T006–T012), i18n (T013–T022),
  rank helper (T023–T024). The preference-node lane (T025–T027) is independent of those three. Within each lane, the
  `[P]` tasks (T006/T007/T009; T013/T014/T015; T011/T012; T018/T019; T021/T022) run together.
- **MVP in parallel**: once Foundational is green, US1 (Phase 3) and US2 (Phase 4) can be built by two developers
  simultaneously.
- **Per-story tests**: all `[P]`-marked test tasks in a story (e.g., T028/T029/T030; T036/T037; T045/T046/T047) run
  together.
- **View migrations**: US2's T043 and T044 touch distinct files from each other; US1's T034 and T035 are parallel
  (`calendar-view` vs `table-view`).
- **Polish**: T062, T063, T065 are parallel; T066/T067 are the final serial gate.

---

## Notes

- `[P]` = different files, no dependencies. `[USn]` maps a task to its story for traceability.
- Named safety invariants for the trust spine: **DROP-SINGLE-TARGET** (T028), **RANK-MONOTONIC** (T024), plus
  preference-idempotence (T027), i18n key-fallback (T021), token-name parity (T011), and onboarding-shown-once (T056).
- Backend is untouched: `apps/sync-server` adds no route, `packages/database` adds no migration. The only sync-server
  test (T030) exercises the EXISTING idempotent write/conflict path against a drop.
- Verify each test FAILS before implementing; commit after each task or logical group.
