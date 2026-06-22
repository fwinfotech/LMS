# Feature Specification: Collaborative Yjs Doc Editor over REST

**Feature Branch**: `026-web-doc-editor`

**Created**: 2026-06-20

**Status**: Built — as-built spec (backfilled 2026-06-20)

**Input**: User description: "Collaborative Yjs doc editor over REST (Frontend Art. 5) — close the report caveat 'no rich-text/collaborative doc editor.' Open a document by id in the web app, edit a text body, diff each edit into a single minimal Yjs op and commit it over the existing REST op endpoints, and poll-merge remote ops so two sessions editing the same doc converge to the same text. Uses `@novaflow/crdt/browser` (025) — the web bundle ships the full Yjs engine with no pg dependency. Live WebSocket presence/awareness is deferred (backend ws server not built)."

## User Scenarios & Testing *(mandatory)*

<!--
  NovaFlow is graph-native and CRDT-backed: collaborative content rides Yjs ops behind the
  `@novaflow/crdt` adapter, binary over the op endpoints — clients never hand-author ops. The backend
  already persists those ops (`POST /v1/docs/:docId/ops`, `GET /v1/docs/:docId`, `GET /v1/docs/:docId/ops`)
  and the api-client already wraps them (`loadDoc` / `commitOp` / `listOps`). What was missing was a human
  editor surface in the web app. This feature is that surface: a poll-based, near-realtime collaborative
  text editor that proves the diff → op → commit → pull → apply plumbing preserves Yjs convergence.
-->

### User Story 1 - Edit a document collaboratively over HTTP (Priority: P1)

A workspace member opens a document by id in the web app and edits its text in a textarea. Each local
edit is diffed into a single minimal Yjs op and committed over the existing REST op endpoint; a poll pulls
remote ops committed by other sessions and merges them into the editor, so the document stays
near-realtime across collaborators without any hand-authored ops. Before this feature the web app had no
rich-text / collaborative doc surface at all — the op endpoints existed and were exercised only by the
backend and the time-travel views, never by a human editor.

**Why this priority**: This is the headline deliverable that closes the build-report caveat "no
rich-text/collaborative doc editor." It is the first (and only) end-to-end human path that exercises the
CRDT op pipeline from a browser keystroke. Without it the collaborative-document half of the product is
invisible in the UI — the engine ships in the bundle (025) but nothing drives it.

**Independent Test**: Open a known document id in the web app, type into the body, and confirm the edit is
committed as a base64 Yjs op to `POST /v1/docs/:docId/ops`; have a second session edit the same document
concurrently and confirm both sessions, after pulling, display the same merged text.

**Acceptance Scenarios**:

1. **Given** a member on the `/docs` route, **When** they enter a document id and click **Open**, **Then**
   the session calls `GET /v1/docs/:docId`, decodes the returned base64 Yjs state, and renders the
   document's current text in the editable body (an empty doc renders an empty body, not an error).
2. **Given** an opened document, **When** the member types into the body, **Then** the change is diffed
   into one minimal Yjs update (one delete + one insert over a prefix/suffix diff) and committed via
   `POST /v1/docs/:docId/ops` as a base64-encoded op carrying the session's client id; the textarea
   retains exactly what the member typed.
3. **Given** an opened document and a remote session that has committed ops, **When** the poll fires
   (every 1.5s), **Then** the session calls `GET /v1/docs/:docId/ops?since=<throughSeq>`, applies each
   returned op to its local Yjs doc, advances its seen-sequence cursor, and merges the result into the
   editor.
4. **Given** two sessions (alice, bob) that each typed into the same empty document concurrently without
   first pulling, **When** both sessions pull each other's ops, **Then** both editors display the SAME
   merged text containing both contributions (CONVERGENCE).
5. **Given** the member is actively typing in the body (the textarea is focused), **When** a poll returns
   remote ops, **Then** the editor does not clobber the textarea contents under the user's cursor; the
   merge is applied to the doc but only reflected into the visible text when the textarea is not focused.
6. **Given** a document already containing committed ops, **When** a fresh session opens it for the first
   time, **Then** `load()` reconstructs the full accumulated text from the server state and the body shows
   the complete document.

---

### User Story 2 - Recover from a failed open or commit without a blank screen (Priority: P2)

A member opens a document id that the server rejects (not found, validation, auth, or transport error), or
a commit fails mid-edit. The editor surfaces the typed error in a banner and keeps the rest of the app
usable rather than blank-screening or crashing the SPA.

**Why this priority**: Constitution IX ("the UI never blank-screens on an error") is non-negotiable for
every web surface. It is P2 only because the happy collaborative path (US1) is the feature's reason to
exist; the error discipline is a thin, required guardrail layered on top.

**Independent Test**: Open a document id that the transport rejects and confirm an error banner renders
(no blank screen, no thrown render); trigger a failing commit while editing and confirm the banner
appears without losing the editor.

**Acceptance Scenarios**:

1. **Given** a document id the server returns an error for, **When** the member clicks **Open**, **Then**
   the editor catches the rejection, renders an `ErrorBanner` with the error, and does not mount a broken
   editor body.
2. **Given** an opened document, **When** a `setText` commit rejects, **Then** the error is caught and
   surfaced via the banner; the textarea keeps the member's local text (the local Yjs op is already
   applied locally) and the app does not crash.
3. **Given** a poll-pull rejects (e.g. transient network error), **When** the interval fires, **Then** the
   rejection is swallowed silently (no banner spam, no crash) and the next poll retries.

---

### Edge Cases

- **Empty document on open**: `loadDoc` returns an empty `state`; `load()` skips applying an update and
  returns the empty string — the body renders empty, not an error.
- **No-op edit**: an `onChange` that produces an identical text (e.g. focus churn) diffs to a zero-length
  update; `setText` returns early and commits nothing — no empty op hits the server.
- **Concurrent edit from an unpulled peer**: a local commit must NOT advance the seen-sequence cursor — an
  earlier concurrent op may still be unpulled. The fix (see Assumptions) is that only `pull()` advances
  the cursor, so a peer's op committed before the local op is never skipped. (This is the real
  op-ordering bug the convergence invariant caught.)
- **Insert / delete / replace / clear**: the prefix/suffix diff must handle pure insert, pure delete,
  mid-string replace, and full clear, each producing the minimal Yjs op.
- **No `Buffer` in the browser**: op encode/decode uses `btoa`/`atob` over a char-code loop, never
  Node `Buffer`, so the bundle stays browser-safe.
- **Poll while focused**: a remote merge arriving while the user is mid-keystroke must not yank the
  textarea contents out from under the cursor.
- **Live presence/awareness**: real-time WebSocket presence and cursor awareness are out of scope (the
  backend ws server is not built); collaboration here is poll-based near-realtime over HTTP.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The web app MUST expose a `/docs` route (linked from the app nav) that mounts a
  collaborative text-document editor.
- **FR-002**: A member MUST be able to open a document by typing its id and confirming; opening MUST load
  the document's current state via the api-client `loadDoc` (`GET /v1/docs/:docId`) and render its text in
  an editable body.
- **FR-003**: On open, the editor MUST decode the base64 Yjs state returned by the server and apply it to
  a local Yjs document, so the body reflects the full accumulated text (empty state yields empty text, not
  an error).
- **FR-004**: A local edit MUST be diffed into a single minimal Yjs op via a prefix/suffix diff (one
  delete + one insert at most) rather than re-sending the whole document; the member never hand-authors an
  op (Constitution IV).
- **FR-005**: Each non-empty local op MUST be committed via the api-client `commitOp`
  (`POST /v1/docs/:docId/ops`) as a base64-encoded Yjs update carrying the session's client id; an edit
  that produces a zero-length update MUST commit nothing.
- **FR-006**: A local commit MUST NOT advance the session's seen-sequence cursor (`throughSeq`); only a
  pull advances it, so a concurrent op committed before the local op is never skipped (the convergence
  ordering guarantee).
- **FR-007**: The editor MUST poll for remote ops on an interval (1.5s) while a document is open, calling
  `listOps` (`GET /v1/docs/:docId/ops?since=<throughSeq>`), applying each returned op, advancing the
  seen-sequence cursor to the max server sequence seen, and merging the result into the editor.
- **FR-008**: Two sessions editing the same document and exchanging ops over the REST endpoints — including
  concurrent edits made before either has pulled — MUST converge to the SAME text (CONVERGENCE), proven by
  a named safety-invariant test.
- **FR-009**: A poll merge MUST NOT clobber the textarea while the user is actively typing in it (it MUST
  only reflect merged remote text into the visible body when the textarea is not the active element).
- **FR-010**: All op encode/decode MUST use browser-safe base64 (`btoa`/`atob` over a char-code loop) and
  MUST NOT use Node `Buffer`, keeping the web bundle free of node-only dependencies.
- **FR-011**: The editor MUST source its Yjs engine from `@novaflow/crdt/browser` (the pg-free browser
  entry), so the web bundle never pulls `pg`/`@novaflow/database`.
- **FR-012**: A failed open or a failed commit MUST be caught and surfaced through an `ErrorBanner`; the
  web surface MUST NOT blank-screen or crash (Constitution IX). A failed poll-pull MUST be swallowed
  silently and retried on the next interval.
- **FR-013**: The doc-session logic MUST live in a framework-agnostic module (`apps/web/src/lib/doc-sync.ts`)
  over an injectable `DocTransport` port (the `loadDoc`/`commitOp`/`listOps` slice of `NovaFlowClient`), so
  it is testable with an in-memory fake and not coupled to React (Constitution X).

### Key Entities *(include if feature involves data)*

- **DocSession** — a per-open collaborative session wrapping one browser-safe Yjs document. Holds the
  doc id, the client id, the Yjs field name (`content`), and the seen-sequence cursor (`throughSeq`).
  Exposes `load()` (decode server state → text), `setText(next)` (diff → minimal op → commit),
  `pull()` (apply ops since `throughSeq` → merged text), `text()`, and `encoded()` (full state snapshot).
- **DocTransport** — the injectable port the session needs: `loadDoc(docId) → DocState`,
  `commitOp(docId, op, clientId) → StoredOp`, `listOps(docId, since?) → StoredOp[]`. `NovaFlowClient`
  satisfies it in production; tests pass an in-memory fake.
- **DocState** (from `@novaflow/api-client`) — `{ docId, state, throughSeq }`, where `state` is the
  base64-encoded Yjs document state and `throughSeq` is the highest server sequence reflected in it.
- **StoredOp** (from `@novaflow/api-client`) — a persisted op: `{ serverSeq, lamport, clientId, op }`,
  where `op` is a base64-encoded Yjs update. Returned by `commitOp` and listed by `listOps`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can open a document by id and edit its text from the web app, where today the
  success rate is 0% (no doc editor surface exists). Each keystroke-driven edit results in exactly one
  committed Yjs op (or zero for a no-op edit), never a whole-document resend.
- **SC-002**: Two sessions making concurrent edits to the same document and exchanging ops over the REST
  endpoints converge to identical text in 100% of cases — the named convergence invariant passes.
- **SC-003**: A fresh session opening a document with prior committed ops reconstructs the full accumulated
  text (sequential edits accumulate; a new session's `load()` returns the complete document).
- **SC-004**: 100% of error paths in this surface (failed open, failed commit) render a banner and do not
  blank-screen; a failed poll never crashes the editor and is retried on the next 1.5s interval.
- **SC-005**: The web `vite build` bundles `@novaflow/crdt/browser` with no `pg`/Node-`Buffer` dependency
  reaching the bundle (the browser-safe entry and `btoa`/`atob` encoding hold).

## Assumptions

- The doc op endpoints (`GET /v1/docs/:docId`, `POST /v1/docs/:docId/ops`,
  `GET /v1/docs/:docId/ops?since=`) and their api-client wrappers (`loadDoc`/`commitOp`/`listOps`,
  `DocState`/`StoredOp` types) already exist and are reused UNCHANGED; this feature adds no new endpoint
  and no new client method.
- The browser-safe CRDT entry `@novaflow/crdt/browser` (feature 025) already exists and exports
  `createDoc`/`applyUpdate`/`captureUpdate`/`encodeState`/`text`/`Update`; this feature consumes it and
  introduces no change to `packages/crdt`.
- Collaboration is **poll-based near-realtime over HTTP** (1.5s interval). Live WebSocket presence and
  cursor awareness are explicitly out of scope because the backend ws server is not built; this is stated
  in the editor's own doc-comment and the commit.
- The editor binds a single plain-text field (`content`) to a `<textarea>`. Rich-text formatting,
  multiple fields, and structured blocks are out of scope for v1 — the substrate is the full Yjs doc, so
  these are future layers, not rewrites.
- Workspace scoping, authentication, and authorization for the doc endpoints are enforced server-side by
  the existing sync-server routes; this client surface relies on that existing principal resolution and
  does not re-implement it.
- Real op-ordering correctness was a discovered hazard: an initial implementation advanced `throughSeq` on
  commit, which could skip a concurrent op committed before the local op. The convergence invariant caught
  it; the fix is FR-006 (only `pull()` advances the cursor; the local op is re-applied idempotently by Yjs
  on the next pull).
- Safety invariant guarding this feature: **two sessions editing the same document and exchanging ops over
  REST converge to the same text** (CONVERGENCE), proven by a named invariant test
  (`apps/web/src/lib/doc-sync.invariant.test.ts`). Yjs guarantees convergence; the test proves the
  diff → op → commit → pull → apply plumbing preserves it (Constitution Principles IV and IX).
