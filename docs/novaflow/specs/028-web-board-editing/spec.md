# Feature Specification: Web Board Editing — Inline Status Moves & Per-Column Quick-Add

**Feature Branch**: `028-web-board-editing`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Make the web Kanban board editable, not read-mostly. Cards must move between status columns and each column must be able to quick-add a task, with every write going through the offline-capable engine. Closes the frontend report caveat 'board is read-mostly' (Frontend Art. 3)."

## User Scenarios & Testing *(mandatory)*

<!--
  Before this feature the web Kanban board (`BoardView`, from 024-web-surfaces) was display-only: it
  grouped Task nodes into status columns and rendered an empty state when there were none — there was
  no way to change a card's status or create a task from the board. The autonomous frontend build
  flagged this as "board is read-mostly." This feature turns the board into a real editing surface:
  inline left/right status moves per card, and a per-column quick-add input that creates a task already
  set to that column's status. All writes reuse the already-built node hooks (create flows through the
  offline-capable SyncEngine from 027; update PATCHes the node).
-->

### User Story 1 - Move a card to an adjacent status column (Priority: P1)

A workspace member looking at the Kanban board wants to advance (or pull back) a task without leaving
the board — drag-free, with two explicit controls. Each card carries a "move left" (◀) and "move
right" (▶) control that sends the task to the adjacent declared status (`open` ⇄ `in_progress` ⇄
`blocked` ⇄ `done`). At the ends, the control that would slide the card off the board is disabled. The
move issues exactly one `status` update for that one card.

**Why this priority**: This is the headline unlock that closes the "board is read-mostly" caveat. A
Kanban board on which you cannot change a card's column is not a working board. The move is the single
most-used board edit, and the safety property of the whole feature (a move resolves to exactly one
adjacent status, never two columns and never off the ends) lives here.

**Independent Test**: Render the board with a task in the `open` column, click its ▶ control, and
confirm exactly one `PATCH /v1/nodes/{id}` is issued with `{ properties: { status: 'in_progress' } }`;
confirm the ◀ control on an `open` card and the ▶ control on a `done` card are disabled.

**Acceptance Scenarios**:

1. **Given** a task in the `open` column, **When** the member clicks the card's ▶ (move right) control,
   **Then** exactly one `PATCH /v1/nodes/{id}` is sent with `{ properties: { status: 'in_progress' } }`
   (the next declared status), and no other write is issued.
2. **Given** a task in the `in_progress` column, **When** the member clicks the card's ◀ (move left)
   control, **Then** the task is updated to `open` (the previous declared status).
3. **Given** a task in the leftmost column (`open`), **When** the member looks at the card, **Then** the
   ◀ (move left) control is disabled and clicking it produces no update.
4. **Given** a task in the rightmost column (`done`), **When** the member looks at the card, **Then** the
   ▶ (move right) control is disabled and clicking it produces no update.
5. **Given** the move handler computes the target, **When** the current column is a non-declared / off-board
   value, **Then** the target resolves to `null` and no move is possible (neither control fires an update).

---

### User Story 2 - Quick-add a task into a column (Priority: P1)

A workspace member wants to capture a new task directly into the column it belongs to — e.g. type a
title under the `blocked` column and have it created already marked `blocked`. Every declared status
column carries a "+ Add task" input; submitting it creates a `Task` node with the typed title and that
column's status, then clears the field. Creation goes through the offline-capable engine, so a quick-add
made while offline is queued and replayed on reconnect (027).

**Why this priority**: The board is only a complete editing surface once you can both move cards and
create them in place. Per-column quick-add removes the round-trip of creating a task elsewhere and then
moving it to the right column; the status is set correctly at creation. It is co-equal P1 with the move:
together they are the "board is editable" deliverable.

**Independent Test**: Render the board (even with zero tasks), find the `blocked` column's "Add task to
blocked" input, type a title and submit, and confirm one `POST /v1/nodes` is issued whose body is
`{ type: 'Task', properties: { title: <typed title>, status: 'blocked' } }`.

**Acceptance Scenarios**:

1. **Given** the `blocked` column's quick-add input, **When** the member types "Fix it" and submits,
   **Then** one create is issued for a `Task` with `properties: { title: 'Fix it', status: 'blocked' }`.
2. **Given** a quick-add input with text, **When** the member submits, **Then** the input field is cleared
   after the create is dispatched (ready for the next entry).
3. **Given** an empty quick-add input, **When** the member submits, **Then** no create is issued (the empty
   value is rejected before dispatch).
4. **Given** the client is offline when the member submits a quick-add, **When** connectivity returns,
   **Then** the task is created exactly once on the server, because the create flows through the
   offline-capable `SyncEngine` (027) and not a raw fetch.

---

### Edge Cases

- **Card in an unknown / off-board status**: a card whose status is not one of the declared statuses
  (e.g. an ad-hoc value, or one bucketed under the kanban "unassigned" column) yields `moveTarget(...)
  === null` for both directions, so both move controls are disabled — the card is not movable rather than
  slid into a wrong column.
- **Boundary columns**: in the leftmost column only the ▶ control is enabled; in the rightmost only ◀.
  Neither end can slide a card off the board.
- **Empty board**: with zero tasks the board still renders every declared column header (count `0`) and
  each declared column's quick-add input, so the board is usable from empty — there is no blanket "no
  tasks" empty state anymore.
- **Quick-add only on declared columns**: the quick-add input renders only for the four declared
  `TASK_STATUSES` columns; non-declared / unassigned columns (which the kanban view-model may append) do
  not get a quick-add, so a task can't be created into a column with no canonical status.
- **Blank quick-add submit**: submitting an empty title is a no-op (guarded before dispatch); no empty
  `Task` is created.
- **Load / error states**: while the task list is loading the board shows a loading indicator; on a query
  error it renders an error banner (never a blank screen), reusing the existing status components.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each task card on the web board MUST render two inline move controls — move-left (◀) and
  move-right (▶) — that move the card to the adjacent declared status.
- **FR-002**: A move MUST resolve to exactly one target status: the immediately adjacent declared status
  in the configured order, or no move at all. A card MUST NOT be sendable to two columns or off the ends
  of the declared status order (the BOARD-MOVE safety invariant).
- **FR-003**: The move-target computation MUST be a pure function (`moveTarget(current, dir, statuses)`)
  returning the adjacent status or `null`, kept separate from the React handler so it is deterministic and
  directly testable; a companion `canMove(...)` MUST mirror it as a boolean.
- **FR-004**: The move-left control MUST be disabled in the leftmost declared column and the move-right
  control MUST be disabled in the rightmost declared column; a disabled control MUST NOT issue any update.
- **FR-005**: A card whose current status is not a declared status (off-board / unknown) MUST have both
  move controls disabled (`moveTarget` returns `null` for both directions).
- **FR-006**: Activating an enabled move control MUST issue exactly one node update setting the card's
  `status` property to the resolved adjacent status, via the existing `useUpdateNode` hook
  (`PATCH /v1/nodes/{id}` with `{ properties: { status } }`).
- **FR-007**: Each declared status column MUST render a per-column quick-add input that creates a new
  `Task` node with the typed `title` and that column's status as `status`.
- **FR-008**: Quick-add submission MUST be rejected when the input is empty (no create dispatched), and the
  input MUST be cleared after a successful submit.
- **FR-009**: Quick-add creation MUST go through the offline-capable `useCreateNode` hook, which routes to
  `SyncEngine.createNode` (027), so a quick-add made offline is queued and replayed to exactly one server
  effect on reconnect — it MUST NOT use a raw non-queued create path.
- **FR-010**: The quick-add input MUST render only for declared `TASK_STATUSES` columns; non-declared /
  unassigned columns MUST NOT get a quick-add.
- **FR-011**: The board MUST render every declared status column (header + count) and its quick-add even
  when there are zero tasks; the previous blanket "no tasks yet" empty state MUST be removed so an empty
  board remains immediately editable.
- **FR-012**: While the task list is loading the board MUST show a loading indicator, and on a query error
  it MUST render an error banner — it MUST NOT blank-screen (reusing the existing `Loading`/`ErrorBanner`
  status components).
- **FR-013**: Each move control MUST carry an accessible label identifying the action and the card
  (`Move "<title>" left` / `Move "<title>" right`), and each quick-add input MUST carry an accessible label
  identifying its column (`Add task to <status>`).

### Key Entities *(include if feature involves data)*

- **Task node**: a graph node of type `Task` whose `properties.status` is one of the declared statuses
  (`open`, `in_progress`, `blocked`, `done`) and whose `properties.title` is the displayed label. The
  board reads Task nodes via the `tasks` NovaQL collection, groups them by `status`, moves a card by
  updating its `status`, and quick-adds by creating a Task with a column-pinned `status`.
- **Status column**: a Kanban column produced by `buildKanban(..., { groupBy: 'status', columns:
  TASK_STATUSES })`. Declared columns render in order even when empty; a card's position is its `status`.
  The declared status order is the single source of truth for which moves and quick-adds are valid.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From the web board, a member can change a task's status without leaving the board, in one
  click, where the previous success rate was 0% (the board was display-only).
- **SC-002**: Every enabled move click results in exactly one `PATCH` to the correct adjacent status —
  100% of moves resolve to exactly one column, 0% to two columns or off the ends (BOARD-MOVE invariant).
- **SC-003**: A member can create a task into any declared column in one input, with the created task's
  status equal to that column's status in 100% of quick-adds.
- **SC-004**: An empty board is fully usable: 100% of declared columns render with a working quick-add and
  no blanket empty state blocks editing.
- **SC-005**: A quick-add submitted while offline results in exactly one task on the server after reconnect
  (no duplicates), because creation flows through the offline-capable engine (027).

## Assumptions

- The declared status set and order are the existing `TASK_STATUSES` (`['open', 'in_progress', 'blocked',
  'done']`) shared by the board; "adjacent" and "boundary" are defined by this order. A configurable or
  per-workspace status set is out of scope for this feature.
- Card movement is implemented as two explicit ◀/▶ controls, not drag-and-drop; drag-and-drop is out of
  scope for this slice.
- Status moves use `useUpdateNode` (a direct authenticated `PATCH /v1/nodes/{id}`), matching the existing
  update path; routing the move through the offline queue is out of scope here (the create is the
  offline-capable write in this feature).
- Quick-add creates only the title and status; richer task fields (assignee, due date, description) are
  out of scope and can be edited after creation via the existing node surfaces.
- The board reuses the pure `buildKanban` view-model from `@novaflow/view-blocks` (022) and the existing
  `useNodes` / `useCreateNode` / `useUpdateNode` hooks; this feature adds no new HTTP route, no new client
  method, and no new persistence.
- Mobile (React Native) board editing is out of scope for this slice; the web SPA is the target surface.
- Safety invariant guarding this feature: **BOARD-MOVE** — a board move resolves to exactly one adjacent
  status or `null` at a boundary / for an off-board card, proven by a named invariant test over the pure
  `moveTarget`/`canMove` functions (constitution Principle I; the board is a graph-editing surface).
