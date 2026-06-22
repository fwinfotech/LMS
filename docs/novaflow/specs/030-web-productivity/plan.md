# Implementation Plan: Web Productivity — My Day, Focus/Pomodoro, Wrap-up Journal

**Branch**: `030-web-productivity` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/030-web-productivity/spec.md`

**Status**: Built — as-built plan (backfilled 2026-06-20). The code described here is merged on `main`
(commit `0148e78`).

## Summary

Give the NovaFlow web app a personal-productivity landing surface (PRD §16) and close the "no productivity
surfaces on web" report caveat, with three independently useful blocks composed into one **My Day** page:

1. **My Day task bucketer (P1)** — promote the existing `myDay()` selector out of the mobile app into the
   shared `@novaflow/view-blocks` package (a pure, dependency-free data→view-model transform) and render it
   on web as four sections (Overdue / Today / Upcoming / No date) over the already-built `useNodes('tasks')`
   query. Mobile keeps its import path by re-exporting from `view-blocks`. The PARTITION property — every
   task lands in exactly one section — is carried into `view-blocks`' unit test.
2. **Focus / Pomodoro timer (P1)** — a pure `pomodoroReducer` over an explicit `PomodoroState` (focus↔break
   alternation, 25/5 defaults, session counting), with the React component supplying only a 1-second tick
   while running. The timer's safety properties are proven by the **POMODORO** named invariant test.
3. **Wrap-up journal (P2)** — a private per-day note (`Journal`) persisted to the runtime's existing local
   `KeyValueStore` under a `novaflow:journal:<date>` key. Each date is independent, overwrites in place, and
   survives reload — the **JOURNAL-PER-DATE** named invariant. The runtime now exposes `runtime.journal`.

The three blocks are combined by `MyDayPage`, mounted at a new `/myday` route that becomes the app's default
landing (`/` redirects to it, and "My Day" is the first nav item).

**Technical approach**: Frontend-only, no new package, no new server route, no migration, no graph change.
Add pure logic in `apps/web/src/lib` (`pomodoro.ts`, `journal.ts`) and one shared module in
`packages/view-blocks/src` (`my-day.ts`, promoted from mobile). Add three thin React components
(`my-day-view.tsx`, `pomodoro-timer.tsx`, `wrap-up-journal.tsx`) and the composing `my-day-page.tsx`. Wire
the route into the existing `app-shell.tsx` and expose `journal` from the existing `runtime.ts`. Reuse the
existing `useNodes` hook, `status.tsx` (Loading / ErrorBanner), theme, and `runtime-context`. The two named
safety invariants are proven by new invariant-project tests; the My Day PARTITION property is asserted in the
shared view-blocks unit test.

## Technical Context

**Language/Version**: TypeScript (strict) in the browser (web SPA) and the shared `view-blocks` package, per
the locked stack. Pure logic is framework-agnostic; React is thin presentation only.

**Primary Dependencies**: React 19 + `react-dom` + Vite + `react-router-dom` (web shell/routing); TanStack
Query via the existing `useNodes` hook; `@novaflow/view-blocks` (the promoted `myDay` bucketer, `ViewNode` /
`readDate` types — pure, dependency-free); `@novaflow/api-client` (the `KeyValueStore` /
`MemoryKeyValueStore` port the `Journal` writes to, reused unchanged). The Pomodoro reducer depends on
nothing but the standard library; the journal depends only on the `KeyValueStore` port.

**Storage**: No server storage. The wrap-up journal persists to the client's local `KeyValueStore`
(`LocalStorageKeyValueStore` over `localStorage` on web, falling back to `MemoryKeyValueStore`) — the same
store the offline queue already uses — under the `novaflow:journal:` key prefix. The Pomodoro state is
in-memory only (resets on reload). My Day reads the existing tasks query; nothing is persisted by it.

**Testing**: Vitest projects — `unit` (the shared `myDay` PARTITION test in `packages/view-blocks`; the My
Day page / Pomodoro / journal-save component tests in `apps/web` under jsdom) and `invariants` (the
**POMODORO** focus-timer state-machine invariant and the **JOURNAL-PER-DATE** independence/persistence
invariant, both in `apps/web/src/lib`). DB-backed tests are not relevant — this feature touches no database.

**Target Platform**: Modern-browser web SPA (Vite). The shared `myDay` change also benefits the bare React
Native mobile app, which re-exports it; no other mobile change ships in this feature.

**Project Type**: Web application — React SPA (`apps/web`) over shared pure packages (`packages/view-blocks`,
`packages/api-client`). No backend service is touched.

**Performance Goals**: All three blocks are local and cheap — `myDay` is a single O(n) pass over the task
list; the Pomodoro reducer is O(1) per tick; the journal is a single key-value read/write. No per-feature
perf target beyond not regressing the app shell.

**Constraints**: Pure logic stays framework-agnostic and in shared/lib modules (Principle X — shared core,
thin shells); no UI surface blank-screens on a load/error path (Principle IX — Loading / ErrorBanner /
em-dash placeholder); the journal is device-local and private by design (PRD §16). Strict TypeScript
throughout; the bucketer and timer are pure and fully deterministic (today/tick injected).

**Scale/Scope**: Small frontend surface — 2 new pure lib modules, 1 promoted shared module, 4 new components,
edits to the app shell, the runtime, the view-blocks index, and the mobile re-export. 16 files, ~514 insertions.

## Constitution Check

*GATE: re-checked against the merged code. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. This feature touches the graph only as a
  *reader* (My Day buckets existing task nodes via `useNodes('tasks')`); it denormalizes nothing and adds no
  edges. Per "every feature proves at least one safety property with a named invariant test", this feature
  ships **two** named invariant tests of its own — `apps/web/src/lib/pomodoro.invariant.test.ts` (POMODORO)
  and `apps/web/src/lib/journal.invariant.test.ts` (JOURNAL-PER-DATE) — plus the My Day PARTITION property in
  `packages/view-blocks/src/my-day.unit.test.ts`.
- **IX. API & error discipline** — PASS (the "UI never blank-screens on an error" clause). The My Day view
  renders `<Loading>` while the tasks query loads and `<ErrorBanner>` on error
  (`apps/web/src/components/my-day-view.tsx`), and empty sections render an em-dash placeholder rather than a
  blank gap. No surface in this feature blank-screens.
- **X. Clean / hexagonal architecture** — PASS. The substantive logic lives in framework-agnostic modules,
  not in components: the bucketer is promoted into the shared, dependency-free `@novaflow/view-blocks`
  (`my-day.ts`) so web and mobile share one implementation (mobile re-exports it — no duplication, satisfying
  "new client logic belongs in shared packages, not duplicated per platform"); the Pomodoro is a pure reducer
  (`apps/web/src/lib/pomodoro.ts`) with the React hook supplying only the tick; the journal is a thin wrapper
  over the existing `KeyValueStore` *port* (`apps/web/src/lib/journal.ts`), not a direct `localStorage` call.
  The React components (`my-day-view.tsx`, `pomodoro-timer.tsx`, `wrap-up-journal.tsx`, `my-day-page.tsx`)
  are thin presentation. Strict TypeScript throughout.

Not touched by this feature (no gate impact): II Multi-tenancy (My Day reads tasks via the existing
workspace-keyed query; this feature adds no new data path), III Authorization (no new protected action — it
reads the existing tasks query and writes a device-local journal), IV CRDT correctness, V Temporal /
append-only, VI Idempotency, VII Sandbox & egress, VIII Privacy & E2EE (the journal is device-local but adds
no E2EE-sensitive server path). This feature adds no collaborative ops, no audit/history mutation, no
untrusted code, and no server route.

## Project Structure

### Documentation (this feature)

```text
specs/030-web-productivity/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/: no open research question, no schema change, no server
contract — the only data shape is the local journal key and the pure in-memory `PomodoroState`/`MyDaySections`,
already documented in the spec's Key Entities.)

### Source Code (repository root) — real monorepo paths

```text
packages/view-blocks/src/
├── my-day.ts                                # NEW: promoted myDay() bucketer + MyDaySections (PARTITION),
│                                            #   shared by web + mobile (pure, dependency-free)
├── my-day.unit.test.ts                      # NEW: bucketing + PARTITION (every task in exactly one section)
├── index.ts                                 # EDIT: re-export { myDay, type MyDaySections } from './my-day'
└── types.ts                                 # REUSE: ViewNode / readDate (unchanged)

apps/mobile/src/
└── selectors/my-day.ts                      # EDIT: replace the local copy with a re-export from view-blocks
                                             #   (mobile import path + tests stay stable)

apps/web/src/
├── lib/
│   ├── pomodoro.ts                          # NEW: pure PomodoroState + pomodoroReducer + initPomodoro +
│   │                                        #   DEFAULT_POMODORO (25/5) + formatClock
│   ├── pomodoro.invariant.test.ts           # NEW: NAMED INVARIANT — POMODORO state machine
│   ├── journal.ts                           # NEW: Journal over a KeyValueStore (per-date, prefixed key)
│   ├── journal.invariant.test.ts            # NEW: NAMED INVARIANT — JOURNAL-PER-DATE
│   └── runtime.ts                           # EDIT: construct + expose runtime.journal (over the same store)
├── components/
│   ├── my-day-page.tsx                      # NEW: composes MyDayView + PomodoroTimer + WrapUpJournal
│   ├── my-day-view.tsx                      # NEW: four bucketed sections over useNodes('tasks')
│   ├── pomodoro-timer.tsx                   # NEW: useReducer(pomodoroReducer) + 1s tick while running
│   ├── wrap-up-journal.tsx                  # NEW: per-date textarea, load on mount, Save persists
│   ├── my-day-page.unit.test.tsx            # NEW: page renders all three; Pomodoro start; journal save
│   └── app-shell.tsx                        # EDIT: add /myday route + nav item; "/" → /myday default
└── app.unit.test.tsx                        # EDIT: "lands on My Day" (undated task → No date section)
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo. **No new package is
created**, no server route is added, and no migration is run. The single architectural move is *promotion*:
the `myDay` bucketer moves from a mobile-local selector into the shared `@novaflow/view-blocks` package so web
and mobile share one implementation (Principle X), with mobile reduced to a re-export to keep its import path
and tests stable. The Pomodoro and journal logic land as pure modules in `apps/web/src/lib` (reducer + port
wrapper), and the React components are thin presentation over them. Everything else is reuse: `useNodes`,
`status.tsx` (Loading / ErrorBanner), the theme, `runtime-context`, and the existing local `KeyValueStore`.

## Complexity Tracking

No constitutional deviations. This feature adds only pure logic (a reducer, a bucketer, a key-value wrapper)
and thin React presentation; it introduces no new package, no migration, no server route, and no new
architectural pattern. The one structural change — promoting `myDay` into the shared package — *reduces*
duplication. Complexity Tracking is therefore not applicable.

### Named safety invariants

This feature ships **two** named safety-invariant tests of its own (it does not rely solely on the suite
gate):

- **POMODORO** — `apps/web/src/lib/pomodoro.invariant.test.ts`: the focus-timer state machine never lies —
  `remaining` stays within `[0, phase-duration]`, focus and break strictly alternate, a focus session is
  counted exactly once (on focus→break), and a tick is a no-op unless running. (Constitution Principles I &
  X.)
- **JOURNAL-PER-DATE** — `apps/web/src/lib/journal.invariant.test.ts`: each day's wrap-up is an independent
  entry — writing one date never alters another, an overwrite replaces in place, and entries survive a
  reload (a fresh `Journal` over the same store reads them back). (Constitution Principles I & X.)

The My Day **PARTITION** property — every task lands in exactly one section — is asserted in the shared
`packages/view-blocks/src/my-day.unit.test.ts` (`unit` project), carried over from the mobile selector during
promotion. All three run under the hard gate (`pnpm turbo run typecheck lint build` + Vitest `unit` /
`integration` / `invariants`), which was green at merge (54 tasks, 160 unit/integration, 96 invariants).
