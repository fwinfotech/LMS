# Implementation Plan: Web Board Editing — Inline Status Moves & Per-Column Quick-Add

**Branch**: `028-web-board-editing` | **Date**: 2026-06-20 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/028-web-board-editing/spec.md`

**Note**: As-built plan — backfilled 2026-06-20 from the merged code (commit `a401088`). It describes
what was actually built, not an aspiration.

## Summary

Turn the web Kanban board from display-only into an editing surface, closing the frontend report caveat
"board is read-mostly" (Frontend Art. 3). Two co-equal P1 slices, both confined to `apps/web` over
already-built foundations:

1. **Inline status moves (P1)** — every task card grows two controls, ◀ (move left) and ▶ (move right),
   that move the card to the adjacent declared status (`open` ⇄ `in_progress` ⇄ `blocked` ⇄ `done`). The
   target is computed by a new **pure** function `moveTarget(current, dir, statuses)` (with a `canMove`
   mirror) extracted into `board-actions.ts` so it is deterministic and directly testable. The control
   that would slide a card off the ends is disabled; an off-board status yields `null` (not movable). A
   move issues exactly one `PATCH /v1/nodes/{id}` with `{ properties: { status } }` via the existing
   `useUpdateNode` hook.
2. **Per-column quick-add (P1)** — each declared status column renders a "+ Add task" input that creates a
   `Task` node with the typed title and that column's status, via the existing `useCreateNode` hook —
   which routes through the offline-capable `SyncEngine.createNode` (027), so an offline quick-add replays
   to exactly one server effect. The board also drops its blanket "no tasks" empty state: declared columns
   and their quick-adds render even when the board is empty.

**Technical approach**: extend one component (`board-view.tsx`) and add one tiny pure-logic module
(`board-actions.ts`) plus its invariant test; reuse the existing `useNodes`/`useCreateNode`/`useUpdateNode`
hooks (from 021/023/027), the `buildKanban` view-model (022), and the theme primitives. No new package, no
new hook, no new HTTP route, no new client method, no migration. The named safety invariant —
**BOARD-MOVE** — is proven by `board-actions.invariant.test.ts` over the pure `moveTarget`/`canMove`.

## Technical Context

**Language/Version**: TypeScript (strict) targeting the browser (React 19 + Vite SPA), per the locked stack.

**Primary Dependencies**: React 19 + Vite + TanStack Query + Zustand (web); `@novaflow/view-blocks`
(`buildKanban`, `ViewNode` — reused unchanged from 022); `@novaflow/api-client` (`CreateNodeInput`,
`GraphNode`, `Properties`, `Transport`; `SyncEngine.createNode`, `NovaFlowClient.updateNode` — reused
unchanged); the existing web hooks `useNodes` (021/023), `useCreateNode` (027 offline-capable) and
`useUpdateNode` (`PATCH /v1/nodes/{id}`); the web theme (`card`, `input`, `STATUS_COLOR`, `theme`).

**Storage**: None added. Reads Task nodes via the existing `tasks` NovaQL collection
(`client.query('tasks')`); moves PATCH the node's `status`; quick-adds POST a `Task`. No schema change, no
migration, no new persistence logic.

**Testing**: Vitest projects — `unit` (the `BoardView` component under `jsdom` + Testing Library: groups
cards into columns, renders declared columns with a quick-add even when empty, a move issues one correct
PATCH, a quick-add posts with the column status) and `invariants` (the named **BOARD-MOVE** test over the
pure `moveTarget`/`canMove`). No DB-backed integration test is added by this feature — it is pure client
logic + component behavior, exercised with a capturing in-memory `Transport`.

**Target Platform**: Modern-browser web SPA (Vite). Mobile (React Native) board editing is out of scope
for this slice (spec Assumptions).

**Project Type**: Web application — React SPA (`apps/web`) over shared client/view packages
(`packages/api-client`, `packages/view-blocks`). This feature touches only `apps/web`.

**Performance Goals**: No per-feature perf target. Move/quick-add are local interactions issuing a single
request each; the move-target computation is O(n) over the four declared statuses.

**Constraints**: A move resolves to exactly one adjacent status or `null` (BOARD-MOVE); quick-add creation
flows through the offline-capable engine so it replays to exactly one server effect (no raw create); the
board never blank-screens (loading indicator / error banner via the existing status components); writes
reuse the existing typed hooks (no hand-rolled fetch). React components stay thin presentation; the
move-target logic lives in a framework-agnostic pure module.

**Scale/Scope**: Very small surface — one new pure-logic file (20 lines) + its invariant test, and a
rework of one component (`board-view.tsx`, +71/−30). No backend, no package, no migration.

## Constitution Check

*GATE: re-checked against the merged code. All touched principles PASS.*

- **I. Graph integrity & invariants (NON-NEGOTIABLE)** — PASS. The board edits the graph (it moves and
  creates Task nodes); the named safety invariant guarding the feature is **BOARD-MOVE** — a move resolves
  to exactly one adjacent status, or `null` at a boundary / for an off-board card, so a card can never be
  sent to two columns or slid off the ends. It is proven by the real invariant test
  `apps/web/src/components/board-actions.invariant.test.ts` over the pure `moveTarget`/`canMove`
  (`board-actions.ts`). Quick-add creates a node (the only relationship model is still nodes/edges); no
  denormalization is introduced.
- **II. Multi-tenancy — workspace isolation (NON-NEGOTIABLE)** — PASS. The board reads through the existing
  `useNodes('tasks')`, whose query key is scoped by `workspaceId` (so each tenant caches separately and a
  workspace switch purges cache); moves and quick-adds go through `useUpdateNode`/`useCreateNode`, which
  invalidate the workspace-scoped `['nodes']` cache. This feature adds no new data path that could bypass
  that scoping.
- **VI. Idempotency & exactly-once** — PASS. Quick-add creation routes through `useCreateNode` →
  `SyncEngine.createNode` → the offline queue (027), which keys by a natural/idempotency id and replays to
  exactly one server effect on reconnect (spec SC-005, FR-009). The board introduces no new write that
  bypasses that queue for creates.
- **IX. API & error discipline** — PASS. The board reuses the typed client hooks (which unwrap `.data` and
  map `{ error: { code } }` to typed errors) rather than hand-rolling requests; while loading it renders a
  `Loading` indicator and on a query error an `ErrorBanner` (existing `status.tsx` components) — it never
  blank-screens (FR-012, SC-004). The move PATCH and quick-add POST hit the existing `/v1` node routes.
- **X. Clean / hexagonal architecture** — PASS. The move-target decision is extracted into a pure,
  framework-agnostic module (`board-actions.ts`) — `moveTarget`/`canMove` take `(current, dir, statuses)`
  and return a status or `null`, with no React dependency — so the React component stays thin presentation
  and the safety property is unit-tested in isolation. All write logic reuses shared client packages
  (`api-client`, `view-blocks`); nothing is duplicated per platform.

Not touched by this feature (no gate impact): III Authorization (no new role/permission; reuses the
existing authenticated node read/create/update paths), IV CRDT correctness (scalar `status`/`title`
updates ride the existing node write paths; no new collaborative ops are authored here), V Temporal /
append-only (no audit/history mutation), VII Sandbox & egress (no untrusted code), VIII Privacy & E2EE (no
E2EE-sensitive path).

## Project Structure

### Documentation (this feature)

```text
specs/028-web-board-editing/
├── spec.md              # Feature spec (as-built, backfilled)
├── plan.md              # This file (as-built, backfilled)
└── tasks.md             # As-built task list (backfilled)
```

(No research.md / data-model.md / contracts/: no open research question, no schema change, no new HTTP
contract — the node read/create/update contracts already exist and the board reuses them.)

### Source Code (repository root) — real monorepo paths

```text
apps/web/src/
├── components/
│   ├── board-actions.ts                       # NEW: pure move-target logic — moveTarget(current, dir,
│   │                                           #   statuses) → adjacent status | null; canMove mirror.
│   ├── board-actions.invariant.test.ts        # NEW: NAMED SAFETY INVARIANT "BOARD-MOVE" — exactly one
│   │                                           #   adjacent status, null at boundaries / off-board,
│   │                                           #   canMove mirrors moveTarget.
│   ├── board-view.tsx                          # EDIT: BoardCard (◀/▶ move controls, disabled at bounds)
│   │                                           #   + QuickAdd (per-column create) + drop blanket empty
│   │                                           #   state; quick-add only on declared TASK_STATUSES.
│   └── board-view.unit.test.tsx                # EDIT: capturing Transport — groups cards, declared
│                                               #   columns + quick-add when empty, move issues one
│                                               #   correct PATCH, quick-add posts with column status.
├── components/status.tsx                       # REUSE: Loading / ErrorBanner (board never blank-screens).
├── hooks/
│   ├── use-nodes.ts                            # REUSE: useNodes('tasks') — workspace-scoped task list.
│   └── use-node.ts                             # REUSE: useCreateNode (offline-capable, 027) +
│                                               #   useUpdateNode (PATCH /v1/nodes/{id}).
├── theme.ts                                    # REUSE: card / input / STATUS_COLOR / theme primitives.
└── lib/runtime-context.tsx, lib/runtime.ts     # REUSE (tests): RuntimeProvider / createRuntime to mount
                                                #   BoardView with a capturing Transport.

packages/view-blocks/src/
└── kanban.ts                                   # REUSE: buildKanban / ViewNode — declared columns render
                                                #   even when empty; every node lands in exactly one column.
```

**Structure Decision**: Web-application layout over the existing NovaFlow monorepo, confined to `apps/web`.
**No new package, no new hook, no new HTTP route, no new client method, no migration.** The only new files
are `board-actions.ts` (pure logic) and its invariant test; `board-view.tsx` is reworked to render the
move controls and the per-column quick-add and to drop the blanket empty state. Everything else — the task
read, the create (offline-capable), the update (PATCH), the kanban view-model, the theme, the status
components — is reused unchanged, in line with Principle X (shared core, thin shells).

## Complexity Tracking

No constitutional deviations. This feature adds one pure function module and reworks one component; it
introduces no new package, no migration, no new architectural pattern, and no deviation from the locked
stack. Complexity Tracking is therefore not applicable.
