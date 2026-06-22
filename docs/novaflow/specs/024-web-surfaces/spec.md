# Feature Specification: Web Surfaces — Node CRUD, NovaQL Console, Time-Travel, Conflict Cards

**Feature Branch**: `024-web-surfaces`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "024-web-surfaces: the interactive web surfaces over the existing endpoints — node CRUD UI, a NovaQL console, a time-travel surface, and conflict cards — every screen built to the frontend NEVER-500-UI rule (banners, boundaries, honest empty states; never a blank/white screen)."

## User Scenarios & Testing *(mandatory)*

<!--
  023-web-foundation shipped the React 19 + Vite SPA shell, the runtime/session wiring, the typed
  api-client bridge, and the read-only view blocks (Board/Table/Timeline/Calendar). What it did NOT
  ship was any way to *act* on the graph from the browser: no create/edit/delete of a node, no way to
  run a NovaQL query, no view of a document's history, no conflict surface. This feature adds those
  four interactive surfaces — each a thin React presentation over endpoints the api-client already
  exposes — and adds the UI half of the frontend NEVER-500 guarantee (an error boundary around every
  route plus a banner that renders ANY thrown value), so a bad server response or a component bug
  degrades to a readable message instead of a white screen.
-->

### User Story 1 - Create, inspect, edit, and delete a node (Priority: P1)

A workspace member opens the web app and needs to work with a single node directly: create a new node
of a chosen type, load any node by id, edit its properties, see what it impacts, and delete it. Before
this feature the SPA was read-only — the only mutating path was a raw API call. This story wires a
human-usable node CRUD surface (the Inspect screen) to the existing `client.createNode` /
`client.getNode` / `client.updateNode` / `client.deleteNode` / `client.impact` methods.

**Why this priority**: This is the headline interactive unlock — a graph platform whose users cannot
create or edit a node from the app is not usable in practice. It is the largest of the four surfaces
and exercises the create, read, update, delete, and impact paths together, so it is the MVP slice.

**Independent Test**: Open the Inspect screen, create a `Task` with a title, confirm the new node's id
appears in the inspect field; load it, edit the properties JSON and save; view its impact counts;
delete it and confirm the panel clears — all without leaving the app and without a page reload.

**Acceptance Scenarios**:

1. **Given** the Inspect screen, **When** the member picks a type, types a title, and clicks Create,
   **Then** a node of that type is created with `{ title }` properties and its id is loaded into the
   inspect field so the new node is immediately inspectable.
2. **Given** a valid node id in the inspect field, **When** the panel loads, **Then** the node's type
   and id are shown and its `properties` are rendered as pretty-printed JSON in an editable textarea.
3. **Given** the loaded node, **When** the member edits the properties JSON to valid JSON and clicks
   Save, **Then** the node is updated via the existing update path and the panel reflects the saved
   value (the draft is cleared on success).
4. **Given** the member edits the properties textarea to malformed JSON, **When** they click Save,
   **Then** an inline "Invalid JSON — fix before saving" message is shown, NO update request is sent,
   and the screen does not crash.
5. **Given** an id that does not resolve (e.g. a deleted/missing node), **When** the panel loads,
   **Then** an error banner with the machine-readable code (e.g. `NOT_FOUND`) is shown — never a crash
   or blank screen.
6. **Given** a loaded node, **When** the member clicks Delete, **Then** the node is deleted via the
   existing delete path and the inspect field clears.
7. **Given** a loaded node, **When** its impact resolves, **Then** the panel shows upstream and
   downstream counts (and a cycles count when the node participates in one).

---

### User Story 2 - Run a NovaQL query from a console (Priority: P1)

A workspace member wants to run an ad-hoc NovaQL query against their workspace and see the result —
either a list of nodes or an aggregate. Critically, a malformed query must NOT crash the screen: the
server returns a `PARSE_ERROR` carrying a line/column, and the console renders that inline. This is the
UI realization of the server's "never a 500 for bad input" guarantee.

**Why this priority**: The NovaQL console makes the query engine — already built on the backend —
directly usable from the browser, and it is the cleanest demonstration of NEVER-500-UI: an error code
with a position rendered inline rather than thrown. It is small and independently shippable.

**Independent Test**: Type a valid query, click Run, and confirm node (or aggregate) results render;
type a malformed query, click Run, and confirm a `PARSE_ERROR` with its line and column renders inline
in an alert region without the screen going blank.

**Acceptance Scenarios**:

1. **Given** the console with a valid NovaQL query, **When** the member clicks Run query, **Then** the
   matching nodes are listed (each showing its type and `title`/id), preceded by a result count.
2. **Given** a query whose result is an aggregate, **When** it runs, **Then** the aggregate rows are
   rendered as a group/count table.
3. **Given** a malformed query, **When** it runs and the server returns a `PARSE_ERROR` with a
   position, **Then** the error code and `line N, column N` and the message render inline in an alert
   region — never a thrown error, never a blank screen.
4. **Given** a query is in flight, **When** the member waits, **Then** the Run button is disabled and
   shows a running state, preventing a concurrent re-run.
5. **Given** any non-position error (a raw error or unknown throw) on run, **When** it occurs, **Then**
   a readable message still renders in the alert region rather than crashing.

---

### User Story 3 - Time-travel: view a document's history and restore a version (Priority: P2)

A workspace member wants to load a document's version history and restore a past version. Per the
backend temporal invariant, a restore is NON-destructive — it appends a new op, leaving history intact.
This story surfaces the version log (server-seq, lamport, client, created) and a per-version Restore
action against the existing `client.history` and `client.restore` endpoints.

**Why this priority**: It makes the already-built time-travel backend visible and usable from the
browser. It is P2 because rendering historical *content* requires the CRDT editor (deferred); this
surface delivers the version log and the restore action — the high-value, low-effort slice — without
that editor.

**Independent Test**: Enter a document id, click Load history, confirm the version rows render; click
Restore on a version and confirm the history refetches (the new restore op appears) — proving the
non-destructive restore against the real endpoint.

**Acceptance Scenarios**:

1. **Given** a document id, **When** the member clicks Load history, **Then** the document's version
   history loads and renders as a table of version / lamport / client / created rows.
2. **Given** the loaded history, **When** the member clicks Restore on a version, **Then** the restore
   is requested (appending a new op, never destructive) and the history list is refetched so the new
   state is reflected; history stays intact.
3. **Given** a document with no history, **When** it loads, **Then** an explicit "No history for this
   document." empty state is shown — not a blank area.
4. **Given** the history load fails, **When** the error returns, **Then** an error banner with the
   machine-readable message is shown rather than a crash.
5. **Given** no document id has been entered, **When** the member views the screen, **Then** the Load
   history button is disabled.

---

### User Story 4 - Conflict cards and an honest conflict inbox (Priority: P3)

A workspace member needs to resolve a field whose concurrent edits could not be merged automatically —
a Conflict Card showing the competing candidate values and a way to keep one. This feature ships the
presentational Conflict Card (mirroring `@novaflow/conflicts`) with its resolve action, tested in
isolation, plus a Conflicts route that shows an HONEST deferred/empty state because the live inbox
needs a backend conflict-inbox endpoint that is not yet wired.

**Why this priority**: It is P3 and deliberately partial: the card component is real, tested, and
ready, but the live feed depends on a backend endpoint that does not exist yet. Rather than fake a
feed, the route states the deferral plainly — the NEVER-blank-screen rule applied to a not-yet-wired
feature (an honest empty state, not a stub crash).

**Independent Test**: Render a Conflict Card with two candidate values; confirm the field and both
values render; click "Keep this" on a candidate and confirm `onResolve` is called with the chosen
candidate and choice; render a resolved card and confirm no resolve buttons appear. Navigate to the
Conflicts route and confirm the honest deferred empty state renders.

**Acceptance Scenarios**:

1. **Given** an open Conflict Card with competing candidate values for a field, **When** it renders,
   **Then** the field name, the owning node (abbreviated), the owner, and each candidate value with its
   author are shown, each with a "Keep this" action.
2. **Given** an open Conflict Card, **When** the member clicks "Keep this" on a candidate, **Then**
   `onResolve` is invoked with the resolve choice (`mine`/`theirs`) and the chosen candidate.
3. **Given** a resolved Conflict Card, **When** it renders, **Then** no "Keep this" buttons are shown
   and a "resolved" marker is displayed (the card reads as dimmed/closed).
4. **Given** the Conflicts route, **When** the member opens it, **Then** an honest empty/deferred state
   is shown stating the live conflict inbox is pending a backend endpoint — never a blank screen and
   never a fabricated feed.

---

### Edge Cases

- **Malformed properties JSON on save**: flagged inline ("Invalid JSON — fix before saving"); no
  update request is sent; the screen does not crash (US1-4).
- **Missing / deleted node id**: the inspect panel renders an error banner with the machine-readable
  code, not a crash (US1-5).
- **Malformed NovaQL query**: a `PARSE_ERROR` renders inline with line/column; a non-position error
  still renders a readable message (US2-3, US2-5).
- **Empty document history**: an explicit empty state, not a blank table (US3-3).
- **A render-time throw inside any route** (a component bug, an unexpected server payload): the
  surrounding `ErrorBoundary` catches it and shows a banner fallback instead of a white screen.
- **Any thrown value type** — an `ApiError` (with or without a position), a raw `Error`, or a
  non-Error value (a bare string) — must be rendered safely by `ErrorBanner` without itself throwing.
- **Live conflict inbox not yet available**: the Conflicts route shows an honest deferred state rather
  than a fake feed or a crash.
- **Concurrent re-run of a query**: the Run button is disabled while a query is in flight.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The web app MUST provide a node CRUD surface (the Inspect screen) that lets a member
  create a node of a chosen type with an optional title, via the existing `client.createNode` path.
- **FR-002**: On a successful create, the new node's id MUST be loaded into the inspect field so the
  node is immediately inspectable, without a page reload.
- **FR-003**: The Inspect screen MUST load a node by id via the existing `client.getNode` path and
  render its type, id, and `properties` as pretty-printed, editable JSON.
- **FR-004**: The Inspect screen MUST update a node's properties via the existing `client.updateNode`
  path when the member saves valid JSON, clearing the local draft on success.
- **FR-005**: The Inspect screen MUST validate the edited properties as JSON before saving; malformed
  JSON MUST surface an inline message, MUST NOT send an update request, and MUST NOT crash the screen.
- **FR-006**: The Inspect screen MUST delete a node via the existing `client.deleteNode` path and clear
  the inspect field on success.
- **FR-007**: The Inspect screen MUST render a node's impact (upstream / downstream counts, and a
  cycles count when present) via the existing `client.impact` path.
- **FR-008**: A failed node load (e.g. a missing/deleted node) MUST render an error banner with the
  machine-readable code, never a crash or blank screen.
- **FR-009**: The web app MUST provide a NovaQL console that runs a query via the existing
  `client.query` path and renders node results (type + title/id, with a count) or aggregate rows
  (group / count table).
- **FR-010**: When a query returns a `PARSE_ERROR` carrying a position, the console MUST render the
  error code and `line N, column N` and the message inline in an alert region — never a thrown error,
  never a blank screen.
- **FR-011**: The console MUST render a readable message for any non-position error (raw `Error` or
  unknown throw) rather than crashing, and MUST disable the Run control while a query is in flight.
- **FR-012**: The web app MUST provide a time-travel surface that loads a document's version history via
  the existing `client.history` path and renders the version log (server-seq, lamport, client, created).
- **FR-013**: The time-travel surface MUST restore a chosen version via the existing `client.restore`
  path (a non-destructive append, never a destructive overwrite) and MUST refetch the history on
  success so the new state is reflected and the prior history stays intact.
- **FR-014**: The time-travel surface MUST show an explicit empty state for a document with no history
  and an error banner on a failed load; the Load control MUST be disabled until a document id is entered.
- **FR-015**: The web app MUST provide a presentational Conflict Card that renders a field's competing
  candidate values (each with its author) and invokes an `onResolve` callback with the resolve choice
  (`mine`/`theirs`) and the chosen candidate when a candidate is kept.
- **FR-016**: A resolved Conflict Card MUST hide its resolve actions and indicate the resolved state.
- **FR-017**: The Conflicts route MUST show an HONEST deferred/empty state stating the live conflict
  inbox is pending a backend endpoint — it MUST NOT fabricate a feed and MUST NOT blank-screen.
- **FR-018**: An `ErrorBoundary` MUST wrap all SPA routes so a render-time throw anywhere in the route
  subtree degrades to a banner fallback rather than a blank/white screen (NEVER-500-UI).
- **FR-019**: The shared `ErrorBanner` MUST render ANY thrown value — an `ApiError` (with or without a
  position), a raw `Error`, or a non-Error value — into a readable `role="alert"` message without
  itself throwing.
- **FR-020**: The app shell MUST add navigation entries for the four surfaces (Inspect / Query /
  History / Conflicts) and route each to its component.
- **FR-021**: All new node/impact queries MUST be keyed by workspace id (alongside node id), consistent
  with the existing client query keying, so a workspace switch does not surface stale data.

### Key Entities *(include if feature involves data)*

- **Node** (graph node): the unit the Inspect screen creates, loads, edits, and deletes. Identified by
  an id, scoped by `workspace_id`, with a `type` and a `properties` JSON object. Rendered as editable
  JSON; its impact is shown alongside.
- **Impact result**: a derived (not stored) view of a node — `upstream` ids, `downstream` ids, and
  `cycles` groups. The Inspect screen renders their counts.
- **Query result**: the result of a NovaQL query, either a `nodes` list (each node with type +
  properties) or an `aggregate` (group/count rows). Rendered by the console; a parse failure carries a
  line/column position.
- **History entry**: one document version in the time-travel log — server-seq, lamport, client id, and
  a created timestamp. Restoring one appends a new op (history is append-only / non-destructive).
- **Conflict Card data** (local presentational type, mirroring `@novaflow/conflicts`): a field-level
  conflict with an id, node id, field, owner, status (`open`/`resolved`), and a list of competing
  candidates (value, author, device, at). Kept as a local type so the browser bundle does not pull the
  pg-backed conflicts package.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A workspace member can create, inspect, edit, and delete a node entirely from the web app
  without leaving it or using an external tool, where today (pre-024) the success rate is 0% (the SPA
  was read-only).
- **SC-002**: 100% of malformed-properties-JSON saves are blocked with an inline message and send zero
  update requests; 0% crash the screen.
- **SC-003**: 100% of NovaQL `PARSE_ERROR` results render inline with the error code and line/column;
  0% throw or blank-screen.
- **SC-004**: A member can load a document's version history and restore a version from the web app,
  with the restore being non-destructive (history length is preserved or grows, never shrinks) in 100%
  of cases.
- **SC-005**: No surface in this feature blank-screens on error: 100% of error paths (invalid JSON,
  not-found, parse error, failed history load, render throw, deferred inbox) render a banner, boundary
  fallback, or explicit empty state — proven by the NEVER-500-UI invariant test covering every thrown
  value type plus a render-time throw.
- **SC-006**: The Conflict Card resolves a chosen candidate (invokes `onResolve` with the correct
  choice and candidate) in 100% of open-card interactions, and a resolved card exposes zero resolve
  actions.

## Assumptions

- These surfaces are thin React presentation over endpoints the api-client already exposes
  (`createNode` / `getNode` / `updateNode` / `deleteNode` / `impact` / `query` / `history` /
  `restore`); this feature adds NO new server route, NO new client method, and NO migration — it
  consumes the existing typed client built in 021/023.
- The session and runtime plumbing from 023-web-foundation is reused unchanged: `RuntimeProvider`,
  `useClient`, `useSession`, the TanStack Query client, and the Zustand session store. New node/impact
  reads are keyed by workspace id like the existing queries.
- Rendering historical document *content* requires the CRDT editor, which is deferred; the time-travel
  surface intentionally shows the version log and the restore action only, against the real endpoints.
- The live conflict inbox requires a backend conflict-inbox endpoint that does not exist yet; the
  Conflicts route therefore shows an honest deferred state rather than a fabricated feed. The Conflict
  Card type is kept LOCAL (mirroring `@novaflow/conflicts`) so the browser bundle does not pull the
  pg-backed conflicts package.
- The Conflict Card is presentational only in this feature — wiring its `onResolve` to a real
  resolution call awaits the same backend inbox endpoint; it is built and tested in isolation now.
- The web role still drives only UI affordances; the server remains the sole authority (per the
  constitution). This feature adds no new authorization surface.
- Mobile (React Native) equivalents of these surfaces are out of scope for this feature; web is the
  target surface.
- Safety invariant guarding this feature: **NEVER-500-UI** — `ErrorBanner` renders ANY thrown value
  (ApiError variants, raw Error, unknown) and `ErrorBoundary` catches render-time throws, so the app
  never goes to a blank/white screen — proven by a named invariant test (constitution Principle IX,
  the frontend NEVER-500 rule).
