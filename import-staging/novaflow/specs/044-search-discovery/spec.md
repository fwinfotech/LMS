# Feature Specification: Search & Discovery

**Feature Branch**: `044-search-discovery`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-3 search + Bucket-1 substring search + Bucket-2 search port: a SearchPort with a Postgres full-text (tsvector + GIN) adapter (Meilisearch/pgvector as later adapters); a find-node-by-title endpoint to close the discovery dead-end (today /inspect is unreachable without the UUID); wire a free-text search box (NovaQL already has contains→ILIKE); a command palette for global navigation."

## User Scenarios & Testing *(mandatory)*

<!--
  IMPORTANT: User stories are PRIORITIZED user journeys. Each is INDEPENDENTLY TESTABLE
  and delivers a usable MVP slice on its own.
-->

### User Story 1 - Find a node by typing part of its title (Priority: P1)

A member who knows roughly what a node is called — but not its UUID — types a fragment of the title into a single free-text box and gets back a ranked list of matching nodes in their current workspace, each one openable. Today this is impossible: the inspector (`/inspect`) requires a UUID the user has no way to obtain, so the graph is effectively un-discoverable from the surface.

**Why this priority**: This is the minimum slice that closes the discovery dead-end. Without it, every other discovery feature (command palette, semantic search) is moot because there is no way to turn human intent into a node reference. It is the smallest end-to-end value: type text, get nodes, open one.

**Independent Test**: Seed a workspace with nodes titled "Quarterly Roadmap", "Roadmap Review", "Budget". Submit the query "roadmap" against the find/search surface. Verify both roadmap nodes are returned (the budget node is not), each carries an id, type, and title, and that selecting a result navigates to that node's inspector — all without the caller knowing any UUID.

**Acceptance Scenarios**:

1. **Given** a workspace with nodes whose titles contain "roadmap" (any case), **When** the member searches for "Roadmap", **Then** the response contains exactly those matching nodes, each with id, type, and a human-readable title, and excludes non-matching nodes.
2. **Given** a search term that matches no node title, **When** the member searches, **Then** the system returns an empty result set with a success envelope (not an error and not a 500).
3. **Given** a node that has been soft-deleted (`deleted` is set), **When** the member searches for its title, **Then** that node does not appear in results.
4. **Given** a member of workspace A and a node titled "Secret" that lives only in workspace B, **When** the member of A searches "Secret", **Then** no workspace-B node is returned.
5. **Given** a search result, **When** the member selects it, **Then** the inspector for that node opens using the id from the result, with no manual UUID entry.

---

### User Story 2 - Search box in the web client (Priority: P1)

A member uses an always-available free-text search box in the web client. As they type a term, the client issues a search and renders the ranked results live; clicking a result opens that node. This wires the existing NovaQL `contains`→`ILIKE` capability and the new find-by-title surface into a usable control instead of leaving them callable only by raw API.

**Why this priority**: A backend find capability that nothing in the UI calls delivers no user value. The search box is the user-facing half of P1 and the entry point most users will actually reach for; it must ship alongside the endpoint to count as "search exists".

**Independent Test**: In the running web client, type "budget" into the search box, observe results populate from the live API, click a result, and confirm the inspector for that node opens. Confirm that clearing the box clears results and that an error from the API renders a banner rather than a blank screen.

**Acceptance Scenarios**:

1. **Given** the search box is focused and empty, **When** the member types a term of at least the minimum query length, **Then** results appear ordered by relevance without a full page reload.
2. **Given** results are displayed, **When** the member clicks a result, **Then** the client navigates to that node's view.
3. **Given** the member clears the search box, **When** the box becomes empty, **Then** displayed results are cleared.
4. **Given** the search request fails or returns an error code, **When** the response arrives, **Then** the client renders an inline error/empty state and never blank-screens.
5. **Given** the member switches workspace, **When** they search again, **Then** results reflect only the newly active workspace and no stale cross-workspace results remain.

---

### User Story 3 - SearchPort with a swappable Postgres full-text adapter (Priority: P1)

The platform exposes search through a single `SearchPort` interface in the domain layer, with a Postgres full-text (`tsvector` + GIN) adapter as the first concrete implementation. The roadmap claims a "search port + in-memory adapter" that does not exist in source; this story builds it for real so later adapters (Meilisearch for scale, pgvector for semantic) can be swapped in without touching routes, NovaQL, or the UI.

**Why this priority**: Clean/hexagonal architecture is a non-negotiable constitution principle ("ports before runtimes"). Building the substring box directly against `ILIKE` with no port would bake an infrastructure choice into the surface and block the documented Meilisearch/pgvector future. The port is what makes the P1 slice forward-compatible, so it ships in the first cut.

**Independent Test**: Implement the in-memory test adapter and the Postgres adapter against the same `SearchPort` contract test suite; verify both pass the identical behavior tests (ranking, workspace scoping, soft-delete exclusion). Verify the route/NovaQL layer references only the port type, not a concrete adapter.

**Acceptance Scenarios**:

1. **Given** the `SearchPort` interface, **When** any adapter is asked to search a term within a workspace, **Then** it returns ranked node summaries scoped to that workspace and excludes soft-deleted nodes — identical contract regardless of adapter.
2. **Given** the Postgres full-text adapter, **When** a node title contains the term as a word or prefix, **Then** the node is returned and ranked above weaker matches.
3. **Given** the service wiring, **When** the active adapter is swapped (e.g. in-memory ↔ Postgres), **Then** no route handler, NovaQL planner, or client code changes.
4. **Given** a malformed or empty search term reaches the port, **When** it is handled, **Then** the port returns a defined result (empty set or a typed validation error code), never an unhandled exception or a 500.

---

### User Story 4 - Command palette for global navigation (Priority: P2)

A member presses a keyboard shortcut to open a command palette overlay, types a fragment, and sees a unified, ranked list of nodes (and, where applicable, navigation targets) drawn from the same search service. Selecting an entry jumps directly to it. This is the fast keyboard-first path to anything in the graph.

**Why this priority**: The palette is a productivity multiplier built on top of P1/P3 — it adds reach and speed but is not the minimum viable discovery slice. The discovery dead-end is already closed by the search box; the palette is the polished accelerator and depends on the search service existing first.

**Independent Test**: With the search service live, open the palette via its shortcut, type "road", confirm matching nodes appear ranked, navigate the list with the keyboard, press Enter on a result, and confirm the app navigates to that node. Confirm Escape closes the palette and restores focus.

**Acceptance Scenarios**:

1. **Given** the web client is open, **When** the member presses the command-palette shortcut, **Then** the palette overlay opens with the input focused.
2. **Given** the palette is open, **When** the member types a fragment, **Then** ranked matching nodes from the active workspace appear, updating as they type.
3. **Given** results are listed, **When** the member moves the selection with arrow keys and presses Enter, **Then** the app navigates to the highlighted node.
4. **Given** the palette is open, **When** the member presses Escape, **Then** the palette closes and keyboard focus returns to where it was.
5. **Given** no results match the fragment, **When** typing settles, **Then** the palette shows an explicit empty state, not a blank list.

---

### Edge Cases

- **No term / whitespace-only term**: search returns an empty result set with a success envelope; it does not run an unbounded scan or error.
- **Very long term**: terms beyond a defined maximum length are rejected with a machine-readable validation error (a typed code), never a 500.
- **Special / reserved full-text characters** (e.g. `&`, `|`, `:`, quotes) in the term must be treated as literal user text, not as full-text query operators that could error or inject.
- **Case and accent**: "Roadmap", "roadmap", and "ROADMAP" return the same matches; accent-folding behavior is defined and consistent.
- **Title stored in `properties` jsonb**: nodes have no dedicated title column (title lives in `properties`); search must resolve the title from there and handle nodes that lack a title gracefully (excluded or shown with a typed fallback, never crashing).
- **Soft-deleted nodes** (`deleted IS NOT NULL`) never appear in results.
- **Cross-workspace isolation**: a term that matches nodes in another workspace returns nothing for that term in the caller's workspace.
- **Result volume**: a term matching thousands of nodes returns a bounded, paginated/limited result set within the latency budget, not every match at once.
- **Pagination boundary**: requesting a page beyond the last returns an empty page, not an error.
- **Permission scoping**: results never include nodes the caller is not permitted to read; a search must not become a side channel that reveals the existence of nodes hidden by authorization.
- **Adapter unavailable**: if a future external search engine adapter (Meilisearch/pgvector) is selected but unreachable, the system surfaces a typed error and (where configured) falls back to the Postgres adapter rather than blank-screening.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: System MUST provide a `SearchPort` interface in the domain layer that accepts a workspace context, a free-text term, and pagination/limit parameters, and returns a ranked list of node summaries (id, type, title) plus result metadata (e.g. total/limit).
- **FR-002**: System MUST provide a Postgres full-text adapter for `SearchPort` backed by a `tsvector` representation of node titles with a GIN index, as the first concrete implementation.
- **FR-003**: System MUST provide a second `SearchPort` adapter usable in tests (in-memory) that satisfies the identical port contract, proving the port is genuinely swappable.
- **FR-004**: System MUST keep all route handlers, the NovaQL planner, and client code dependent only on the `SearchPort` abstraction, never on a concrete adapter, so Meilisearch/pgvector adapters can be added later without changing those layers.
- **FR-005**: System MUST expose an HTTP endpoint under `/v1` that finds nodes by a title fragment within the caller's workspace and returns node summaries (id, type, title) usable to open the inspector — closing the dead-end where `/inspect` is unreachable without a UUID.
- **FR-006**: Search results MUST be scoped to the caller's active workspace; no node from any other workspace may ever appear in results.
- **FR-007**: Search results MUST exclude soft-deleted nodes (`deleted IS NOT NULL`).
- **FR-008**: Search results MUST exclude nodes the caller is not authorized to read; search MUST NOT reveal the existence of nodes hidden by authorization or workspace isolation.
- **FR-009**: System MUST rank results by relevance to the term (e.g. exact/prefix/word matches ranked above weaker matches) and return them in that order.
- **FR-010**: System MUST treat the search term as literal user text: special full-text/operator characters MUST NOT cause errors and MUST NOT be interpreted as query operators or enable injection.
- **FR-011**: System MUST match titles case-insensitively, with a defined and consistent accent-folding behavior.
- **FR-012**: System MUST return a bounded result set per request via a default limit and pagination, and a page request beyond the last page MUST return an empty page (not an error).
- **FR-013**: System MUST return an empty result set with a success envelope for an empty or whitespace-only term, without scanning unbounded data.
- **FR-014**: System MUST reject a term exceeding a defined maximum length with a machine-readable validation error code and MUST never return a 500 for bad search input.
- **FR-015**: All search responses MUST use the standard `{ data, meta }` envelope and machine-readable error codes consistent with the existing API discipline.
- **FR-016**: System MUST continue to support NovaQL substring matching (`contains`→`ILIKE`, planner.ts:60-63) so a `type(filter:{title:{contains:"..."}})` query remains valid; the free-text search box MUST be expressible in terms of the search service and/or this NovaQL path.
- **FR-017**: Users MUST be able to enter a free-text term in a search box in the web client and see ranked, live-updating results without a full page reload.
- **FR-018**: Users MUST be able to select a search result and have the client navigate to that node's view using the id from the result, with no manual UUID entry.
- **FR-019**: The web client MUST clear displayed results when the search box is emptied, and MUST purge/replace results when the active workspace changes so no stale cross-workspace results remain.
- **FR-020**: The web client MUST render an inline error or empty state on a failed or error search response and MUST never blank-screen.
- **FR-021**: Users MUST be able to open a command palette via a keyboard shortcut, type a fragment, see ranked node results from the active workspace, navigate them by keyboard, and select one to navigate to it.
- **FR-022**: The command palette MUST close on Escape and restore keyboard focus, and MUST show an explicit empty state when nothing matches.
- **FR-023**: The command palette and the search box MUST draw from the same search service so ranking and scoping behavior are consistent across both surfaces.
- **FR-024**: System MUST maintain the title `tsvector` (and any search index) consistently with node create, update, and soft-delete so results never reference stale titles or omit live nodes.

### Key Entities *(graph model)*

- **Node (searchable subject)**: the only searchable entity in this epic. A node carries `id` (uuid), `workspace_id`, `type`, and a human-readable **title** stored within its `properties` jsonb (there is no dedicated title column). Search reads the title from `properties`; soft-delete is the `deleted` timestamp. No new node type is introduced.
- **Search index entry (derived, not a node)**: a derived, workspace-scoped representation of a node's title (e.g. a `tsvector`) used by the Postgres adapter to rank matches. It is infrastructure detail behind `SearchPort`, kept consistent with the node lifecycle (create/update/soft-delete) and never exposed in the graph or API as an entity.
- **Search result (transport shape, not a node)**: a node summary returned to callers — `{ id, type, title }` plus a relevance signal — sufficient to open the inspector and rank the list. No edge types are created or traversed by this epic; discovery is over node titles, not relationships.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member who knows only a title fragment can locate and open the intended node with zero knowledge of any UUID — a journey that is impossible today.
- **SC-002**: For a workspace of at least 10,000 live nodes, a title-fragment search returns its first page of ranked results within 300 ms at the service boundary (excluding network).
- **SC-003**: 100% of search results are within the caller's active workspace and authorized for them to read; cross-workspace and unauthorized leakage rate is 0 in the isolation invariant test.
- **SC-004**: 0% of soft-deleted nodes appear in any search result across the test corpus.
- **SC-005**: Both the in-memory and Postgres adapters pass the same `SearchPort` contract test suite with identical observable behavior (ranking order, scoping, soft-delete exclusion).
- **SC-006**: No search input — empty, whitespace, oversized, or containing full-text special characters — produces a 5xx; every bad-input case returns a typed error or an empty success result.
- **SC-007**: From the web client, a user can go from keypress in the search box to an open node inspector in at most 3 interactions (type, see result, click), and the same via the command palette using only the keyboard.
- **SC-008**: Adding a hypothetical new adapter requires changes only within the search infrastructure layer; a diff touching routes, the NovaQL planner, or client components to swap adapters is rejected in review (verified by the port-isolation invariant test asserting no concrete-adapter import in those layers).

## Assumptions

- **Title source**: node titles live in `properties` jsonb (no dedicated column); the spec assumes a conventional `properties.title` field as the searched text. Nodes lacking a title are excluded from results by default.
- **First adapter only**: only the Postgres `tsvector`+GIN adapter ships in this epic. Meilisearch (scale) and pgvector (semantic/graph-RAG) are explicitly later adapters behind the same port and out of scope here; the in-memory adapter exists for tests, not production.
- **Title-only scope for v1**: search covers node titles. Full-text over doc/body content and semantic search are deferred to later adapters; this epic does not index CRDT document bodies.
- **Authorization source**: read-scoping reuses the existing permissions layer (workspace isolation + node read checks); this epic does not change the auth model and inherits whatever principal-resolution is in place. It assumes the server remains the sole authority over which nodes are returnable.
- **Envelope & errors**: responses use the existing `{ data, meta }` envelope and machine-readable error codes; this epic adds search-specific error codes (e.g. invalid/oversized term) but does not change the envelope contract.
- **Index maintenance**: the Postgres adapter keeps its search representation current via node create/update/soft-delete hooks or generated columns/triggers; the exact mechanism is a plan-stage decision, but consistency with the node lifecycle is required (FR-024).
- **Safety invariant (constitution gate)**: this feature's named safety invariant is **search workspace-and-read isolation** — a search executed in workspace A with a given principal never returns a node outside A nor a node the principal cannot read, and never returns a soft-deleted node. This invariant has a dedicated invariant test.
- **Web first**: the search box and command palette are delivered in the web client (`apps/web`); the mobile shell may consume the same `SearchPort`/endpoint later but its UI is out of scope for this epic.
- **Reuse of NovaQL substring path**: the existing `contains`→`ILIKE` planner path remains valid and is not removed; the new search service is the primary, indexed path while NovaQL substring filtering continues to serve in-query filtering.
