# Implementation Plan: UX Foundation — Drag-and-Drop, Design System, a11y/i18n, Onboarding

**Branch**: `061-ux-foundation` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/061-ux-foundation/spec.md`

## Summary

Epic 061 is a **pure client-surface** epic: it changes how existing node/edge data is presented and
manipulated in `apps/web`, adding **no new server route and no new table**. Five capabilities land on top
of the locked stack:

1. **Drag-and-drop** (US1) — replace the arrow-button board moves (`apps/web/src/components/board-view.tsx`
   + `board-actions.ts`) with a real DnD layer using **`@dnd-kit`** (core + sortable + accessibility),
   chosen for its first-class keyboard sensor and built-in ARIA live-region announcer (the spec mandates
   a complete keyboard equivalent and AT announcements — FR-003/FR-006). DnD targets board columns, ordered
   lists, and calendar days. A new **`reorderRank` fractional-index helper** in `@novaflow/view-blocks`
   (none exists today) computes the new `rank`/`status`/`date` attribute for a drop without renumbering
   siblings. Drops write through the **existing** offline-first `SyncEngine` / `useUpdateNode` path
   (idempotent, replay-safe) and revert optimistically on a typed server rejection (FR-004/FR-005).

2. **Design system + theming + responsive** (US2) — replace the single frozen dark inline-style token
   object (`apps/web/src/theme.ts`, `theme.bg = '#0f1115'`) with a **new framework-agnostic
   `@novaflow/design-tokens` package** (the constitution's shared-core rule, FR-013) exporting named
   tokens (color/spacing/radius/type/elevation/z-index) as **CSS custom properties** with `light`/`dark`/
   (`match-system`) variants. A thin `@novaflow/ui` web primitives layer (`Button`, `Input`, `Card`,
   `Surface`, `Stack`, `Modal`, `Dialog`, `IconButton`) consumes the tokens and is the only place style
   literals are allowed. Responsive layout is delivered via token-driven CSS (container + flex/grid, fluid
   from ≈320px). An ESLint rule plus a token-lint test forbid raw hex / fixed-pixel literals in component
   style props (SC-003).

3. **Accessibility audit pass** (US3) — focus management (visible focus ring token, focus trap +
   restore for `Modal`/`Drawer`/onboarding), skip-to-content, accessible names on icon-only controls,
   live-region status announcer, keyboard operability across every primary view. Gated by **automated
   `axe-core` scans** (via `vitest-axe` / `jest-axe` against jsdom-rendered views) asserting zero
   critical/serious violations per primary view (FR-017/SC-006).

4. **Internationalization** (US4) — a **new `@novaflow/i18n` framework-agnostic package** wrapping the
   message-catalog format + ICU formatting + locale-resolution + missing-key fallback; web binds it with
   **`react-intl` (FormatJS)** via an `<IntlProvider>`. Ships `en` (default), one additional locale
   (`es`), and a generated **pseudo-locale** for testing; date/number/relative formatting via `Intl.*`;
   RTL via `dir` attribute + logical CSS properties. A lint test asserts no hard-coded display strings
   remain in components (SC-007).

5. **Onboarding + empty states** (US5) — a dismissible, keyboard/SR-operable, localized first-run flow
   and a contextual empty-state primitive on every primary view (board, table, timeline, calendar, query
   console, conflict inbox, my-day) distinguishing "no data yet" from "no filter matches".

**Preference persistence (cross-cutting, FR-029)**: `themeMode`, `locale`, `onboardingCompleted` are
stored as **attributes on an existing-shape per-account preference node** (graph node, type
`account_preferences`, one per `(account, workspace)`), written through the **existing node-write path**
(`client.updateNode` / `SyncEngine`) — no schema change, no new route. The node obeys workspace
isolation, RBAC, and append-only audit exactly like any other node. Choices apply **client-side
immediately** (CSS variables flip synchronously) and persist idempotently in the background; a transient
persistence failure never blocks the user (SC-010). On read failure the UI falls back to system/default.

The shared packages (`design-tokens`, `i18n`, and the `view-blocks` rank helper) are written so
`apps/mobile` can consume the same source; full RN screen parity is out of scope per the spec.

## Technical Context

**Language/Version**: TypeScript (strict) everywhere; React 19; Node (Fastify) for the unchanged
sync-server.

**Primary Dependencies**: React 19 + Vite + TanStack Query + Zustand (existing `apps/web`);
**new client deps**: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/accessibility` (DnD with keyboard
sensor + ARIA announcer); `react-intl` (FormatJS) for the web i18n binding; `@axe-core/react` /
`vitest-axe` (+ `axe-core`) for automated a11y scans in test. Existing `@novaflow/api-client`
(`SyncEngine`, `useUpdateNode`/`useCreateNode`) is the unchanged write path. No new server dependency.

**Storage**: No schema change. Preferences persist as `properties` on an existing-shape graph node
(`nodes` table, type `account_preferences`) via the existing node endpoints; user-choice survival rides
the existing `nodes` + `crdt_ops` + `audit_log` machinery.

**Testing**: Vitest projects **unit / integration / invariants** (locked). New: `vitest-axe` a11y scans
run in the `unit`/`integration` web project (jsdom). Invariant tests for the rank helper (drop
determinism / single-effect), optimistic-revert, token-literal-ban, and i18n key-fallback.

**Target Platform**: Web SPA (`apps/web`) primary; shared packages (`design-tokens`, `i18n`,
`view-blocks`) framework-agnostic for future `apps/mobile` reuse.

**Project Type**: Web application within the existing pnpm + Turborepo monorepo (frontend + shared
packages; backend untouched).

**Performance Goals**: Theme toggle re-themes the whole app with **zero reload** (CSS-variable swap, no
React remount). A drag status move reflects to a second collaborator within **2s** (rides existing sync;
SC-002). DnD interactions honor `prefers-reduced-motion` (no transition animation; FR-006).

**Constraints**: No horizontal overflow from **320px → ≥1280px** (SC-005). Every shipped theme meets
**WCAG 2.1 AA** contrast (4.5:1 normal / 3:1 large + UI; FR-012/SC-004). Automated a11y scan: **zero
critical/serious** per primary view (FR-017). No component carries raw hex / fixed-pixel style literals
(SC-003). No primary view may blank-screen on error — banner/boundary only (FR-030, Principle IX).

**Scale/Scope**: ~10 primary views re-themed and made responsive + a11y-clean; ~3 DnD surfaces (board,
list, calendar); 1 new shared design-token package, 1 new i18n package, 1 web `ui` primitives layer,
1 web `i18n` binding/catalogs, 1 onboarding flow, 1 empty-state primitive; 2 message locales + 1
pseudo-locale; 1 preference-node helper.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Verdict | Justification |
|-----------|---------|---------------|
| **I. Graph integrity & invariants** | **PASS** | DnD mutates **existing** node attributes (`status`, `rank`, `date`) — no duplication, no new entity. Preferences are attributes on one `account_preferences` node, not a copy of state. Named invariants ship: **DROP-SINGLE-TARGET** (a drop resolves to exactly one `{status, rank}` — extends the spirit of the existing `board-actions.invariant.test.ts` / kanban PARTITION invariant) and **RANK-MONOTONIC** (the fractional-rank helper always returns a value strictly between its neighbors, never colliding). |
| **II. Workspace isolation** | **PASS** | The preference node carries `workspace_id` like any node and is fetched per workspace; preference reads use the workspace-scoped query keys (`['nodes', workspaceId, …]`). Theme/locale are **per-account** and survive a workspace switch (re-resolved against the new workspace's preference node), while workspace-scoped empty-state copy re-resolves — matching the spec's workspace-switch edge case and the client purge rule (`onContextChange` → cache purge). No cross-tenant style/string bleed. |
| **III. Authorization (RBAC)** | **PASS** | Server stays the **sole authority**. Theme/locale/onboarding drive UI affordances only. A drag drop is authorized server-side; a rejected drop reverts client-side with a typed banner (FR-005). Preference writes go through the same RBAC-gated node-write path; no new privileged surface. |
| **IV. CRDT correctness** | **PASS** | Drops and preference writes ride the existing `@novaflow/api-client` write path (LWW scalar attributes through `updateNode`/`SyncEngine`); the client never hand-crafts ops. A concurrent remote status change surfaces through the **existing** Conflict Card path, not a silent overwrite (FR-004, edge case). No new merge logic. |
| **V. Temporal & append-only** | **PASS** | Preference and drop writes are ordinary node updates → existing append-only `crdt_ops` + `audit_log`; nothing in this epic UPDATEs/DELETEs history. No new mutation of append-only tables. |
| **VI. Idempotency & exactly-once** | **PASS** | Drops replay through the existing idempotent `SyncEngine` (offline-queue keyed by natural/idempotency id) → a retried/replayed move = exactly one effect (FR-004). Preference persistence retries idempotently (last-writer-wins on the same node attribute) and applies client-side immediately regardless (FR-029). |
| **VII. Sandbox & egress safety** | **PASS (not touched)** | No third-party/untrusted code execution and no new network egress. Bundled message catalogs are static assets; no runtime translation fetch. |
| **VIII. Privacy & E2EE** | **PASS** | User-authored content (node titles/comments/doc bodies) is shown **verbatim and never machine-translated** (FR-024); i18n covers chrome only. No personal data added to the preference subgraph beyond UI choices. |
| **IX. API & error discipline** | **PASS** | No new route/envelope. Client maps typed `{ error: { code } }` to localized banners; **no primary view blank-screens** on any of these flows — empty states, error banners, and the existing `ErrorBoundary` cover every surface (FR-030). The 401 single-refresh rule is unchanged. |
| **X. Clean / hexagonal architecture** | **PASS** | New logic lives in **framework-agnostic shared packages** (`@novaflow/design-tokens`, `@novaflow/i18n`, the `@novaflow/view-blocks` rank helper) reusable by web + mobile; React components stay thin presentation. Strict TS; boundary-validated locale/theme inputs. No back-edges: web depends on the packages, never the reverse. |

**Result: PASS.** No principle is violated; no entry in Complexity Tracking. All five touched principles
with net-new behavior (I, II, IV, VI, X) carry the justifications above; the named invariants for the
trust spine are **DROP-SINGLE-TARGET** and **RANK-MONOTONIC** (Principle I).

## Project Structure

### Documentation (this feature)

```text
specs/061-ux-foundation/
├── plan.md              # This file (/speckit.plan output)
├── research.md          # Phase 0 output (DnD lib choice, i18n lib choice, a11y scanner, token strategy)
├── data-model.md        # Phase 1 output (account_preferences node attrs; design-token + catalog shapes)
├── quickstart.md        # Phase 1 output (toggle theme, switch locale, keyboard-drag a card)
├── contracts/           # Phase 1 output (token name contract, message-catalog key contract — client artifacts)
└── tasks.md             # Phase 2 output (/speckit.tasks — NOT created by /speckit.plan)
```

### Source Code (repository root)

```text
packages/
├── design-tokens/                      # NEW — framework-agnostic token source (FR-008/FR-013)
│   ├── package.json                    #   @novaflow/design-tokens
│   └── src/
│       ├── tokens.ts                   #   named tokens: color, space, radius, type, elevation, z-index
│       ├── themes.ts                   #   light / dark token-value maps (same names → different values)
│       ├── css-vars.ts                 #   emit tokens as CSS custom properties (:root / [data-theme])
│       ├── contrast.ts                 #   WCAG 2.1 AA ratio computation (used by the contrast test)
│       ├── index.ts
│       ├── contrast.unit.test.ts       #   every shipped theme text/UI pair ≥ AA (SC-004)
│       └── tokens.invariant.test.ts    #   light & dark expose the SAME token name set (no unstyled gap)
│
├── i18n/                               # NEW — framework-agnostic i18n core (FR-019..FR-024)
│   ├── package.json                    #   @novaflow/i18n
│   └── src/
│       ├── locales/
│       │   ├── en.ts                   #   default catalog (source of truth for keys)
│       │   ├── es.ts                   #   second bundled locale
│       │   └── pseudo.ts               #   generated pseudo-locale (testing; FR-022)
│       ├── catalog.ts                  #   catalog type + key registry
│       ├── resolve.ts                  #   active-locale resolution + missing-key → default fallback
│       ├── format.ts                   #   Intl date/number/relative formatting per locale (FR-021)
│       ├── direction.ts               #   ltr/rtl resolution for a locale (FR-023)
│       ├── index.ts
│       ├── resolve.invariant.test.ts   #   missing key NEVER yields a raw key/blank (SC-007)
│       └── format.unit.test.ts         #   date/number reformat per locale
│
└── view-blocks/                        # EXTEND — add fractional-rank reorder helper (DnD targets)
    └── src/
        ├── rank.ts                     #   NEW reorderRank(prev, next) fractional index for drops
        ├── rank.invariant.test.ts      #   NEW RANK-MONOTONIC: result strictly between neighbors
        └── (kanban.ts / calendar.ts / timeline.ts unchanged — consume rank.ts)

apps/web/src/
├── theme.ts                            # DELETE/REPLACE — frozen dark inline tokens removed
├── ui/                                 # NEW — thin web primitives over @novaflow/design-tokens
│   ├── index.ts
│   ├── primitives.tsx                  #   Button, Input, IconButton, Card, Surface, Stack, Text
│   ├── modal.tsx                       #   focus-trap + restore (FR-015)
│   ├── skip-link.tsx                   #   skip-to-main-content (FR-018)
│   ├── live-region.tsx                 #   shared AT announcer (save/sync/drag/error) (FR-016)
│   ├── empty-state.tsx                 #   contextual empty-state primitive (FR-027/FR-028)
│   ├── tokens.css                      #   CSS custom properties emitted from design-tokens
│   ├── primitives.unit.test.tsx
│   ├── modal.unit.test.tsx             #   focus trapped + restored on close
│   └── ui.axe.integration.test.tsx     #   axe scan of primitives: 0 critical/serious
├── theme/                              # NEW — theme runtime (apply + persist via preference node)
│   ├── theme-provider.tsx              #   sets [data-theme]; light/dark/system; instant, no reload
│   ├── use-theme.ts                    #   read/set themeMode (writes preference node)
│   └── theme-provider.unit.test.tsx
├── i18n/                               # NEW — web binding of @novaflow/i18n
│   ├── intl-provider.tsx               #   <IntlProvider> wired to active locale + dir attribute
│   ├── use-locale.ts                   #   read/set locale (writes preference node)
│   └── intl-provider.unit.test.tsx
├── preferences/                        # NEW — per-account preference node (FR-029)
│   ├── use-preferences.ts              #   read/write themeMode|locale|onboardingCompleted on the node
│   ├── preference-node.ts              #   resolve/create account_preferences node for (account, ws)
│   └── use-preferences.invariant.test.ts  # idempotent write; applies client-side on persist failure
├── onboarding/                         # NEW — first-run flow (FR-025/FR-026)
│   ├── onboarding-flow.tsx             #   keyboard/SR-operable, localized, advance/skip/dismiss
│   ├── use-onboarding.ts               #   shows once per account; re-openable from help affordance
│   ├── onboarding-flow.unit.test.tsx
│   └── use-onboarding.invariant.test.ts   # never reappears after completion (SC-008)
├── components/
│   ├── board-view.tsx                  # REWRITE — @dnd-kit board; remove arrow-button move
│   ├── board-actions.ts                # EXTEND — dropTarget(): drop → exactly one {status,rank}
│   ├── board-actions.invariant.test.ts # EXTEND — DROP-SINGLE-TARGET for the drop path
│   ├── calendar-view.tsx               # EXTEND — droppable days; drag updates date (FR-002)
│   ├── table-view.tsx                  # EXTEND — sortable rows (list reorder) + tokens + empty state
│   ├── timeline-view.tsx               # EXTEND — tokens + a11y + empty state
│   ├── my-day-view.tsx / my-day-page.tsx  # EXTEND — tokens + empty state
│   ├── query-console.tsx               # EXTEND — tokens + a11y + empty state (no-result vs no-data)
│   ├── conflict-card.tsx               # EXTEND — tokens + a11y (modal focus trap)
│   ├── node-inspector.tsx              # EXTEND — tokens + a11y (drawer focus trap)
│   ├── app-shell.tsx                   # EXTEND — responsive nav collapse, skip-link, theme+locale+help controls
│   ├── insights-view.tsx / status.tsx / sync-indicator.tsx / workspace-switcher.tsx / sign-in.tsx
│   │                                   # EXTEND — tokens + a11y + (where applicable) localized strings
│   ├── board-view.unit.test.tsx        # EXTEND — keyboard-drag move + optimistic revert
│   ├── views.axe.integration.test.tsx  # NEW — axe scan per primary view: 0 critical/serious (SC-006)
│   └── responsive.unit.test.tsx        # NEW — no horizontal overflow 320→1280 (SC-005)
└── eslint-rules/ (or eslint config)    # NEW — ban raw hex / fixed-pixel literals in style props (SC-003)

apps/mobile/                            # OUT OF SCOPE this epic — packages authored for future reuse
apps/sync-server/                       # UNCHANGED — no route/schema/auth change (client-surface epic)
packages/database/                      # UNCHANGED — no migration (preference is an existing-shape node)
```

**Structure Decision**: This is a **web-application + shared-package** layout inside the existing pnpm +
Turborepo monorepo. **Three shared, framework-agnostic locations carry the reusable core** per Principle X
and FR-013: a **new `@novaflow/design-tokens`** (single token source), a **new `@novaflow/i18n`** (catalog
+ formatting + fallback), and an **extension to the existing `@novaflow/view-blocks`** (the fractional-rank
reorder helper). The web app (`apps/web/src`) gets thin presentation layers — a `ui/` primitives library,
`theme/`, `i18n/`, `preferences/`, and `onboarding/` directories — and every existing `components/*` view
is migrated off `apps/web/src/theme.ts` (deleted) onto tokens. **The backend is entirely untouched**:
`apps/sync-server/src` adds no route, `packages/database` adds no migration; preferences persist as a node
through the existing write path. `apps/mobile` is explicitly deferred but consumes the same shared packages
later.

**Created**: `packages/design-tokens`, `packages/i18n`, `apps/web/src/ui`, `apps/web/src/theme`,
`apps/web/src/i18n`, `apps/web/src/preferences`, `apps/web/src/onboarding`, the `view-blocks` `rank.ts`
helper, the axe + responsive + token-lint test suites, and the ESLint no-literal rule.
**Extended**: `packages/view-blocks` (rank helper), every `apps/web/src/components/*` view (tokens + a11y
+ empty states + DnD where applicable), `apps/web/src/components/app-shell.tsx` (responsive nav, skip-link,
theme/locale/help controls), `board-actions.ts` + its invariant test (drop path).
**Deleted/replaced**: `apps/web/src/theme.ts` (the frozen dark inline-style token object).
**Unchanged**: `apps/sync-server`, `packages/database`, `@novaflow/api-client` write path, and the
dev-header auth stand-in.

## Complexity Tracking

> No constitutional deviations. The new packages (`design-tokens`, `i18n`) are not added complexity but
> the **required** expression of Principle X / FR-013 (shared, framework-agnostic core consumed by web and
> future mobile). All five touched principles pass without justification debt; this table is intentionally
> empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| _(none)_ | — | — |
