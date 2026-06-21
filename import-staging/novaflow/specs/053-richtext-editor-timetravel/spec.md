# Feature Specification: Rich-Text Collaborative Editor & Document Time-Travel

**Feature Branch**: `053-richtext-editor-timetravel`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-2 rich-text + historical content: a real WYSIWYG collaborative editor over Yjs (doc-editor.tsx is a plain `<textarea>` today), and document time-travel that PREVIEWS historical content (time-travel currently restores BLIND — it shows a version log + restore button but never the document content at that version)."

## Context & Problem

NovaFlow documents are nodes whose body is collaborative content carried as Yjs operations behind the `@novaflow/crdt` adapter and persisted in the append-only `crdt_ops` log. The correctness engine is already built and tested: ops commit and converge over `POST/GET /v1/docs/:docId/ops`, the full document state at any version is reachable via `GET /v1/docs/:docId/at/:version`, history is enumerable via `GET /v1/docs/:docId/history`, and `POST /v1/docs/:docId/restore` writes a *new* op that re-creates a prior version non-destructively (proven by the time-travel invariant).

The product surface, however, is a stub. The document editor (`apps/web/src/components/doc-editor.tsx`) is a single plain `<textarea>` that can only hold unformatted plain text — there is no formatting (headings, bold/italic, lists, links, code), so a "document" today is indistinguishable from a comment box. Document time-travel (`apps/web/src/components/time-travel.tsx`) is worse: it lists versions and offers a **Restore** button, but it **never shows the document's content at the chosen version**. A user must restore *blind* — overwrite the current document with a past version just to find out what that version contained, then restore again to undo. The historical-content endpoint that would make this safe (`GET /v1/docs/:docId/at/:version`, already wired in the client as `docAt()`) is implemented and reachable but has **zero UI call sites**.

This feature delivers (1) a true rich-text WYSIWYG collaborative editor over the existing Yjs op plumbing, and (2) a time-travel experience that **previews** the rendered content of any historical version *before* the user decides to restore, and shows what changed between versions.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Read and write a formatted document (Priority: P1)

A team member opens a document node and authors a structured page — a heading, a couple of paragraphs, a bulleted list, an inline link, some bold text and an inline code span — using a visual editor where formatting is applied and rendered immediately. The formatting persists: when they reopen the document (or another member opens it), the structure renders identically, not as raw text or markup symbols.

**Why this priority**: This is the headline gap. Without rich formatting a "document" is just a textarea and the feature does not exist as a product. Every other story builds on documents having real structured content. This story alone — even with no concurrency and no time-travel — is a usable, demonstrable document editor and a viable MVP.

**Independent Test**: Open a fresh document, apply each supported formatting type through the editor toolbar/shortcuts, reload the page, and confirm the rendered structure survives a round-trip through the op endpoints (i.e. it is the persisted document state, not local component state).

**Acceptance Scenarios**:

1. **Given** an empty document is open in the editor, **When** the author types a line, selects it, and applies "Heading 1", **Then** the line renders as a level-1 heading in the editor immediately.
2. **Given** the author has applied bold to a word and created a bulleted list, **When** they reload the page and reopen the same document, **Then** the bold word and the list render with the same structure (no raw markup symbols, no loss of formatting).
3. **Given** the author selects text and inserts a hyperlink with a URL, **When** the document is rendered, **Then** the text shows as a link pointing to that URL.
4. **Given** the author applies an unsupported paste (e.g. pasted rich content with styles the editor does not support), **When** the paste lands, **Then** the content is coerced to the nearest supported formatting and never corrupts the document or leaves unparseable markup.

---

### User Story 2 - Preview a historical version before restoring (Priority: P1)

A user investigating a document's past selects a version from the history log and immediately sees the **rendered content of the document as it existed at that version**, side-stepping the need to restore-to-inspect. They can scan the historical content, confirm it is the version they want, and only then choose to restore — restoration remains a non-destructive new op, exactly as today.

**Why this priority**: Today restore is *blind* — the user cannot see a version's content without overwriting the live document, which is a data-loss-adjacent footgun and the explicit gap this epic names. Previewing turns time-travel from a dangerous guess into a safe, confident action. It is independently valuable even without rich formatting (it can preview plain content) and is testable in isolation against the already-built `at/:version` endpoint.

**Independent Test**: Build a document with several distinct versions through the op endpoints, open time-travel, click each version, and confirm the previewed content matches the document state returned by `GET /v1/docs/:docId/at/:version` for that version — with no write occurring during preview.

**Acceptance Scenarios**:

1. **Given** a document with at least three versions in its history, **When** the user selects a version row, **Then** the rendered document content as of that version is displayed in a preview pane.
2. **Given** the user is previewing version N, **When** they select a different version M, **Then** the preview updates to show the content as of M.
3. **Given** the user is previewing a historical version, **When** they have taken no restore action, **Then** the live document and its op history are unchanged (preview is strictly read-only).
4. **Given** the user is satisfied with the previewed version, **When** they choose Restore, **Then** a new op is appended that makes the current document equal to the previewed version and the prior history remains intact and reversible.
5. **Given** the user selects the current (latest) version, **When** the preview renders, **Then** it matches what the live editor shows.

---

### User Story 3 - Edit the same document concurrently and converge (Priority: P2)

Two members open the same document and edit near-simultaneously — one adds a paragraph at the top while the other formats a word lower down. Both edits survive, the document converges to the same rendered result for both clients, and neither edit silently clobbers the other.

**Why this priority**: Collaboration is the reason content rides Yjs ops rather than a scalar field. It is high-value but depends on Story 1 existing first (you cannot collaboratively edit formatting that the editor cannot produce), so it is P2 rather than P1. Near-real-time convergence over the poll-based op endpoints already exists for plain text; this story extends that guarantee to rich content.

**Independent Test**: Drive two editor sessions against one document, apply disjoint rich edits in each, let ops exchange, and assert both sessions render byte-identical structured content — and that the convergence holds regardless of the order ops are applied.

**Acceptance Scenarios**:

1. **Given** two members editing the same document, **When** each makes a non-overlapping rich edit, **Then** after ops exchange both clients render the same merged document containing both edits.
2. **Given** a member is actively typing, **When** a remote op arrives, **Then** the remote change is merged without discarding or scrambling the local in-progress edit.
3. **Given** two members apply ops in different relative orders, **When** all ops have been exchanged, **Then** the converged document state is identical on both clients (order-independent merge).
4. **Given** a member made edits while offline/disconnected, **When** connectivity returns, **Then** their edits replay and merge to exactly one effect each (no duplication, no loss).

---

### User Story 4 - Compare a historical version against the current document (Priority: P3)

A user previewing an older version wants to understand *what changed* between then and now. The time-travel view shows a readable difference — which content was added and which was removed — between the selected historical version and the current document, so they can decide whether a restore is warranted.

**Why this priority**: A diff materially improves the time-travel decision but is an enhancement on top of preview (Story 2); preview alone already removes the blind-restore footgun. Lower priority and independently testable.

**Independent Test**: Construct two known versions with a specific delta, select the older one in time-travel, and confirm the rendered diff highlights exactly the added and removed content relative to the current version.

**Acceptance Scenarios**:

1. **Given** a document whose current version differs from a chosen historical version, **When** the user views the comparison, **Then** added content and removed content are visually distinguished.
2. **Given** the chosen historical version is identical to the current document, **When** the comparison renders, **Then** it indicates there are no differences.

---

### Edge Cases

- **Empty / never-edited document**: Opening a document id with no ops shows an empty editable canvas (not an error), and time-travel shows an explicit "no history" empty state rather than a blank table.
- **Unknown / malformed document id**: A non-existent or malformed id surfaces a typed error banner via the standard error envelope, never a blank screen and never a 500.
- **Out-of-range version**: Requesting a preview for a version that does not exist (too high, negative, or non-integer) returns a precise, machine-readable error and the preview pane shows that error rather than silently rendering the current document.
- **Very large document**: A document far larger than a typical note still opens, renders, and previews within the performance budget; the editor degrades gracefully (e.g. virtualized/streamed rendering) rather than freezing the tab.
- **Concurrent restore vs live edit**: If one user restores while another is actively editing, restore is a new op and merges deterministically; the live editor reflects the converged result without crashing.
- **Unsupported pasted content**: Pasting from external rich sources (Word, web pages) is sanitized and coerced to supported formatting; no script, no remote-content injection, no document corruption.
- **Workspace isolation on preview/history**: A user cannot preview, diff, list history of, or restore a document that belongs to another workspace, even with a guessed document id.
- **Permission boundary on restore**: A user whose role cannot modify the document can still *preview* historical content (read) but cannot *restore* it (write); the restore action is unavailable/blocked server-side.
- **Preview never mutates**: Repeatedly selecting versions to preview produces zero new ops and zero history entries.

## Requirements *(mandatory)*

### Functional Requirements

#### Rich-text editor

- **FR-001**: The system MUST present documents in a WYSIWYG editor that renders formatting visually, replacing the plain `<textarea>` surface in `doc-editor.tsx`.
- **FR-002**: Users MUST be able to apply, at minimum, these block formats: paragraph, heading levels 1–3, bulleted list, numbered list, and code block.
- **FR-003**: Users MUST be able to apply, at minimum, these inline formats: bold, italic, inline code, and hyperlink (with a URL).
- **FR-004**: The editor MUST apply formatting via both a visible affordance (toolbar) and common keyboard shortcuts.
- **FR-005**: The system MUST persist a document's structured (formatted) content as Yjs ops committed through the existing document op endpoints; document content MUST NOT be stored as a hand-built scalar field and clients MUST NOT invent ops by hand.
- **FR-006**: The system MUST round-trip structured content: content authored, persisted, and re-loaded (by the same or another client) MUST render with identical structure, with no raw markup leakage and no formatting loss.
- **FR-007**: The editor MUST sanitize and coerce pasted/imported external content to the supported formatting set, never persisting executable or remote-loading markup.
- **FR-008**: When a document has no ops, the editor MUST present an empty editable canvas without error.

#### Collaborative editing & convergence

- **FR-009**: The system MUST merge concurrent rich-text edits from multiple clients into a single converged document state that is identical across clients and independent of op-application order.
- **FR-010**: The system MUST merge an incoming remote op without discarding or corrupting a local in-progress edit.
- **FR-011**: The system MUST apply offline/queued edits to exactly one server effect each on reconnect (no duplicate ops, no lost edits), consistent with the existing offline replay mechanism.
- **FR-012**: The system MUST keep collaborative content edits as binary Yjs ops over the op endpoints (no scalar back-channel for document body).

#### Time-travel preview, diff & restore

- **FR-013**: The system MUST list a document's version history (version/seq, lamport, originating client, timestamp) for any document the user may read.
- **FR-014**: Users MUST be able to select any historical version and see the document's **rendered content as of that version** in a read-only preview, sourced from the historical-content endpoint (`GET /v1/docs/:docId/at/:version`).
- **FR-015**: Previewing a historical version MUST be strictly read-only: it MUST NOT append any op, MUST NOT alter the live document, and MUST NOT add any history entry.
- **FR-016**: The system MUST render the previewed historical content using the same formatting renderer as the live editor, so structure (headings, lists, links, code) appears identically.
- **FR-017**: Users MUST be able to compare a selected historical version against the current document and see a readable added/removed difference (P3 scope).
- **FR-018**: Users MUST be able to restore a previewed version; restore MUST append a new op that makes the current document equal to the selected version and MUST leave all prior history intact and reversible (non-destructive, per the temporal invariant).
- **FR-019**: The system MUST require a write-capable role for restore and MUST allow preview/history/diff for any read-capable role; a read-only user MUST be able to preview but MUST NOT be able to restore.
- **FR-020**: For an out-of-range, non-integer, or otherwise invalid version request, the system MUST return a precise machine-readable error (never a 500, never a silent fallback to the current version) and the UI MUST surface it without blank-screening.

#### Cross-cutting (constitution-derived)

- **FR-021**: Every document operation — load, op commit, history, version preview, diff, restore — MUST be scoped to the caller's workspace; a document in workspace A MUST be unreachable from workspace B across all of these paths.
- **FR-022**: The server MUST be the sole authority for whether a caller may read or restore a document; client role only drives UI affordances (e.g. hiding the Restore button), never enforcement.
- **FR-023**: All endpoints used by this feature MUST return the `{ data, meta }` envelope and machine-readable error codes; the editor and time-travel views MUST render an error banner/boundary rather than blank-screening on failure.

### Key Entities *(include if feature involves data)*

- **Document node** (`node`, type `doc`): The unit being edited. A graph node like any other; its formatted body is collaborative content carried by Yjs ops keyed by the document id, not a duplicated scalar. Lives in exactly one workspace.
- **Document op** (`crdt_ops` entry): An append-only Yjs update that mutates a document's content. Carries originating client id, Lamport timestamp, and server sequence. History is the ordered set of these ops; it is never rewritten.
- **Document version / snapshot**: A point-in-time document state identified by a server-sequence/version, reconstructable from the op log (and accelerated by periodic snapshots). The unit a user previews, diffs, and restores to.
- **Restore op**: A normal document op (not a destructive overwrite) that re-creates a prior version's content as the new latest state, preserving full history and remaining itself reversible.
- **Edges (context, unchanged by this feature)**: A document node relates to the rest of the graph via existing edges (e.g. `part_of` a project, `mentions`, attachments); this feature edits a document's body and does not change its edges.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A user can produce a document containing a heading, a bulleted list, a hyperlink, bold text, and an inline code span, and after a full reload that exact structure renders — measured as a 0% formatting-loss rate across a defined formatting matrix.
- **SC-002**: 100% of supported formatting types survive a persist-and-reload round-trip through the op endpoints with no raw markup visible to the user.
- **SC-003**: Two clients making disjoint concurrent rich edits converge to byte-identical document state in 100% of trials, regardless of op-application order.
- **SC-004**: A user can determine the content of any historical version **without performing a restore** — i.e. blind restore is eliminated; 100% of history versions are previewable.
- **SC-005**: Previewing historical versions produces zero new ops and zero new history entries (read-only verified) in 100% of preview interactions.
- **SC-006**: A restore leaves prior history fully intact and reversible in 100% of trials (matches the existing time-travel invariant), and is rejected for read-only roles in 100% of attempts.
- **SC-007**: A selected version's preview renders within 1 second for a typical document (a few pages) under normal local conditions.
- **SC-008**: Invalid version requests (out-of-range/non-integer) return a typed error and never a 500 and never a silent current-version fallback in 100% of cases.
- **SC-009**: Cross-workspace access to any document load/op/history/preview/diff/restore path fails in 100% of attempts.

## Assumptions

- **Endpoints are sufficient and reused**: The existing CRDT/temporal endpoints (`GET /v1/docs/:docId`, `GET/POST /v1/docs/:docId/ops`, `GET /v1/docs/:docId/history`, `GET /v1/docs/:docId/at/:version`, `POST /v1/docs/:docId/restore`) and the `@novaflow/crdt` adapter cover this feature's data needs; no new persistence model is required. The chief gap is UI/rendering plus a structured-content representation over Yjs, not new backend storage.
- **Structured content over Yjs**: Rich content is represented in the Yjs document (e.g. a shared rich-text type) such that the existing op endpoints and version-reconstruction continue to work unchanged; the historical-content endpoint returns enough state to render formatting at that version. The exact rich-text Yjs binding is a plan/HOW decision; default is the standard Yjs rich-text representation paired with a single shared renderer used by both the live editor and the preview.
- **Near-real-time, not live sockets**: Collaboration continues over the current poll-based op exchange (the backend `ws` server remains deferred); convergence guarantees are evaluated under that model. Live presence/cursors are out of scope for this feature.
- **Shared renderer in shared package**: The formatting model and renderer live in a framework-agnostic location (e.g. `view-blocks`/shared) so the live editor, the historical preview, and the diff share one rendering path; web is the primary target. Mobile parity is out of scope for v1 (mobile may keep plain rendering until a later epic).
- **Diff is a P3 enhancement**: Stories 1–3 deliver the core value; the version-comparison diff (Story 4 / FR-017) may ship after and does not block the editor or preview.
- **Authorization reuses existing policy**: Read vs. restore enforcement uses the server's existing policy/principal mechanism (today the dev header stand-in, later real auth); this feature does not introduce its own auth and benefits automatically when real auth lands.
- **Sanitization scope**: Paste sanitization targets common external sources (word processors, web pages); exotic embeds (tables, images, mentions) beyond the supported block/inline set are coerced or dropped, not faithfully imported, in v1.
