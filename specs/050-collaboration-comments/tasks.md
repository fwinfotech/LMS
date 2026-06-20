# Tasks: Collaboration — Comments, @Mentions, Reactions, Followers

**Input**: Design documents from `/specs/050-collaboration-comments/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by the NovaFlow constitution (Art. I "every feature proves at least one safety
property with a named invariant test"; Development Workflow "invariant-first"). Every user story below
ships unit + integration coverage, and the epic proves the named safety invariants listed under
"Safety Invariants This Epic Proves".

**Organization**: Tasks are grouped by user story (US1…US4) to enable independent implementation and
testing of each story. Phases run Setup → Foundational → per-user-story (P1→P3) → Polish.

## Safety Invariants This Epic Proves

These are the named invariant tests this epic must ship (constitution trust spine). Each maps to a
real Vitest `invariants`-project file created below:

- **INV-1 Tenant isolation** (Art. II, SC-001): no Comment node or `mentions`/`reacted_to`/`subscribed_to`
  edge is readable, listable, or traversable across workspace boundaries.
  → `apps/sync-server/src/collaboration-tenant-scope.invariant.test.ts`
- **INV-2 Authz-before-effect** (Art. III, SC-006): no comment/mention/react/follow succeeds for a
  principal who cannot read the target node; comment edit/delete enforce author-or-admin ownership.
  → `apps/sync-server/src/collaboration-authz.invariant.test.ts`
- **INV-3 Exactly-once** (Art. VI, SC-002): a retried follow/reaction/mention yields exactly one edge
  and exactly one notification event.
  → `apps/sync-server/src/collaboration-idempotency.invariant.test.ts`
- **INV-4 OR-set convergence** (Art. IV, SC-005): concurrent offline add/remove of the same reaction
  converge to a byte-identical reaction set (add-wins observed-remove), order-independent.
  → `packages/collaboration/src/reactions.convergence.invariant.test.ts`
- **INV-5 Thread-root integrity** (Art. I): every reply's thread resolves to exactly one non-Comment
  root target node via `part_of`.
  → `packages/collaboration/src/followers.invariant.test.ts` (root-resolution + cascade) and asserted
  in `apps/sync-server/src/routes-collaboration.integration.test.ts`
- **INV-6 Self-notification suppression** (SC-007): a member who authors an activity event is never
  notified of it even when following / mentioned.
  → covered by `packages/collaboration/src/followers.invariant.test.ts`
- **INV-7 Append-only audit** (Art. V, SC-008): each collaboration action produces exactly one
  append-only `audit_log` row; deletes tombstone, never overwrite history.
  → asserted in `apps/sync-server/src/routes-collaboration.integration.test.ts`

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on uncompleted tasks)
- **[Story]**: Which user story this task serves (US1/US2/US3/US4), or shared for Setup/Foundational/Polish
- All paths are absolute under the repo root `/Users/fwinfotech/NovaFlow/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Scaffold the new `@novaflow/collaboration` package and register it in the workspace so
all later logic has a home. No behavior yet.

- [ ] T001 Create the `@novaflow/collaboration` package scaffold: `packages/collaboration/package.json`
  (name `@novaflow/collaboration`, `type: module`, `exports`/`main`/`types` → `dist`, scripts
  `typecheck`/`lint`/`build` mirroring `packages/notifications/package.json`; deps `@novaflow/shared-kernel`,
  `@novaflow/graph-core` workspace:*), `packages/collaboration/tsconfig.json` (extends
  `../../tsconfig.base.json`, `include: ["src"]`), and an empty `packages/collaboration/src/index.ts`.
- [ ] T002 [P] Add Phase-0/1 design notes: `specs/050-collaboration-comments/research.md` (mention
  syntax/resolution, OR-set fold strategy, cascade bound, outbox-vs-051 decision) and
  `specs/050-collaboration-comments/data-model.md` (Comment node + `mentions`/`reacted_to`/`subscribed_to`
  edge shapes, natural keys, indexes).
- [ ] T003 [P] Author `/v1` route contracts under `specs/050-collaboration-comments/contracts/`
  (`comments.json`, `mentions.json`, `reactions.json`, `followers.json`) — request/response shapes in the
  `{ data, meta }` envelope with machine-readable error codes — and the
  `specs/050-collaboration-comments/quickstart.md` comment→mention→follow→react walkthrough.

**Checkpoint**: Package resolves in the workspace; `pnpm -w install` + `pnpm turbo run typecheck`
recognize `@novaflow/collaboration`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Type registrations, the additive migration, the durable outbox + rate-limit ports, and
the route module mount point — the spine every user story writes through. **No user story can begin
until this phase is complete.**

- [ ] T004 [shared] Register collaboration types in `@novaflow/graph-core`:
  add `'reacted_to'` and `'subscribed_to'` to `SYSTEM_EDGE_TYPES` in
  `packages/graph-core/src/domain/edge-types.ts`, and add `def('Comment', { resolved: { type: 'boolean',
  default: false }, bodyDocId: { type: 'string' }, parentId: { type: 'string' } })` to `SYSTEM_NODE_TYPES`
  in `packages/graph-core/src/domain/node-types.ts` (FR-001, FR-028).
- [ ] T005 [P] [shared] Extend the type-registry tests to assert the new registrations in
  `packages/graph-core/src/domain/node-types.unit.test.ts` (Comment validates `resolved`/`bodyDocId`,
  rejects empty body marker) and add an edge-type registry assertion test
  `packages/graph-core/src/domain/edge-types.unit.test.ts` (`reacted_to`/`subscribed_to` present).
- [ ] T006 [shared] Append the additive migration in `packages/database/src/migrations.ts`: a
  `COLLABORATION` SQL const plus `{ name: '0004_collaboration', sql: COLLABORATION }` in `MIGRATIONS` —
  unique partial index on live `reacted_to` natural key `(workspace_id, from_id, to_id, (properties->>'emoji'))
  WHERE deleted IS NULL`; unique partial index on live `subscribed_to` `(workspace_id, from_id, to_id)
  WHERE deleted IS NULL`; a `mentions` reverse-traversal index `(workspace_id, to_id) WHERE type='mentions'
  AND deleted IS NULL` (SC-003); and a durable `notification_outbox` table guarded by `IF NOT EXISTS`
  (FR-014, FR-020, FR-024).
- [ ] T007 [P] [shared] Add a migration/schema invariant test in
  `packages/database/src/schema.integration.test.ts` (extend) asserting the 0004 indexes exist and the
  `reacted_to`/`subscribed_to` unique partial indexes reject a duplicate live natural-key insert (gated on
  `TEST_DATABASE_URL`, skips cleanly when unset).
- [ ] T008 [P] [shared] Implement the durable notification outbox port + pg adapter in
  `packages/notifications/src/outbox.ts` (`enqueue(event)` idempotent on a dedup key; reused if Epic 051
  already provides it) and export it from `packages/notifications/src/index.ts` (FR-008, durable-state
  requirement). Add `packages/notifications/src/outbox.unit.test.ts` for dedup-key idempotency.
- [ ] T009 [P] [shared] Implement the per-principal durable rate-limit port + Postgres counter in
  `apps/sync-server/src/rate-limit.ts` (`check(principal, surface)` → allow/deny; over-limit signals a 429,
  never a 500) (FR-027, SC-009). Add `apps/sync-server/src/rate-limit.unit.test.ts`.
- [ ] T010 [shared] Create the thin route module `apps/sync-server/src/routes-collaboration.ts` with an
  empty `registerCollaborationRoutes(app, pool)` that constructs/reuses GraphService, CrdtService,
  PolicyService, AuditService, the outbox (T008), and the rate limiter (T009); mount it from
  `apps/sync-server/src/routes.ts` (call `registerCollaborationRoutes(app, pool)` inside `registerRoutes`).
- [ ] T011 [P] [shared] Add a shared authorization helper `assertCanReadTarget(policy, principal, node)`
  in `apps/sync-server/src/routes-collaboration.ts` (or a small `collab-guards.ts`) that loads the target
  node, enforces `canReadNode`, and enforces author-or-admin ownership for edit/delete via the `created_by`
  edge — the single chokepoint every collaboration write passes through (FR-025, Art. III).

**Checkpoint**: Migration runs; types registered; outbox + rate-limit + empty route module mounted and
typecheck-green. User stories can now proceed (in parallel if staffed).

---

## Phase 3: User Story 1 — Comment on any node (Priority: P1) 🎯 MVP

**Goal**: A member can post, reply to, edit, list, and delete comments on any readable node; bodies
ride CRDT docs; deletion tombstones without destroying history; cross-workspace reads return nothing.

**Independent Test**: Create a node, POST a comment, list the node's comments and see it (chronological),
have a second same-workspace member read it, and confirm a member of another workspace cannot read/list/
traverse it.

### Tests for User Story 1

> Write these FIRST; ensure they FAIL before implementation.

- [ ] T012 [P] [US1] Comment domain unit tests in `packages/collaboration/src/comments.unit.test.ts`:
  empty-body rejection, oversize-body rejection (configured max), reply→root resolution, deterministic
  chronological ordering (FR-004, FR-006).
- [ ] T013 [P] [US1] Integration test scaffold for comments in
  `apps/sync-server/src/routes-collaboration.integration.test.ts`: create/reply/edit/list/delete round-trips
  vs Postgres, `part_of` to target + `created_by` to author asserted, tombstone-not-destroy asserted, and
  INV-7 exactly-one-audit-row per action (gated on `TEST_DATABASE_URL`).
- [ ] T014 [P] [US1] INV-1 tenant-isolation invariant in
  `apps/sync-server/src/collaboration-tenant-scope.invariant.test.ts`: workspace-B principal cannot read,
  list, or traverse a workspace-A comment (SC-001).
- [ ] T015 [P] [US1] INV-2 authz invariant (comment surface) in
  `apps/sync-server/src/collaboration-authz.invariant.test.ts`: comment on an unreadable target is rejected
  with a typed error and creates no node/edge; non-author/non-admin edit/delete is forbidden (SC-006).

### Implementation for User Story 1

- [ ] T016 [US1] Implement comment domain logic in `packages/collaboration/src/comments.ts`: body
  validation (empty/oversize → typed error data, never throw a 500-shaped error), reply-thread root
  resolution following `part_of` to the first non-Comment node (INV-5), and chronological list ordering;
  export from `packages/collaboration/src/index.ts` (FR-002, FR-003, FR-004, FR-006).
- [ ] T017 [US1] Implement `POST /v1/nodes/:id/comments` in
  `apps/sync-server/src/routes-collaboration.ts`: authorize read-target (T011), allocate a `bodyDocId`,
  create the `Comment` node, link `part_of`→target (or parent comment for replies) and `created_by`→author,
  apply the initial body as a CRDT op via CrdtService, write one audit row, rate-limit (T009), honor
  `Idempotency-Key` (FR-002, FR-003, FR-006, FR-026, FR-027).
- [ ] T018 [US1] Implement `GET /v1/nodes/:id/comments` (threaded, chronological, workspace-scoped,
  read-filtered) in `apps/sync-server/src/routes-collaboration.ts` (FR-004, FR-024).
- [ ] T019 [US1] Implement `PATCH /v1/comments/:id` (author-or-admin; edit body as a CRDT op, history
  recoverable; toggle `resolved` via LWW + Conflict Card on unresolvable concurrent intent through
  `@novaflow/conflicts`) and `DELETE /v1/comments/:id` (tombstone soft-delete, orphan rule keeps thread
  root) in `apps/sync-server/src/routes-collaboration.ts` (FR-005, edge cases).
- [ ] T020 [P] [US1] api-client comment methods in `packages/api-client/src/client.ts`
  (`listComments`/`createComment`/`editComment`/`deleteComment`) and `Comment` type in
  `packages/api-client/src/types.ts`; typed-error + envelope-unwrap test in
  `packages/api-client/src/collaboration.unit.test.ts` (Art. IX).
- [ ] T021 [P] [US1] Web `use-comments` hook in `apps/web/src/hooks/use-comments.ts` (TanStack Query
  list + create/edit/delete mutations via api-client).
- [ ] T022 [P] [US1] Web `comment-thread` component in `apps/web/src/components/comment-thread.tsx`
  (threaded render, post/reply/edit/delete, error banner — never blank-screen, Art. IX) with
  `apps/web/src/components/comment-thread.unit.test.tsx`.
- [ ] T023 [US1] Embed `comment-thread` in `apps/web/src/components/node-inspector.tsx` and update its
  test `apps/web/src/components/node-inspector.unit.test.tsx`.

**Checkpoint**: US1 fully functional and independently testable — comments work end to end with tenant
isolation, authz, and audit invariants green. MVP deliverable.

---

## Phase 4: User Story 2 — @Mention a teammate and find everything I'm mentioned in (Priority: P1)

**Goal**: Mentions in a comment body create one `mentions` edge per resolved member, enqueue exactly
one notification event each (suppressed when the recipient can't read the target), reconcile on edit,
and power a reverse-traversal "mentions inbox".

**Independent Test**: Post a comment referencing member B, confirm one `mentions` edge Comment→B, one
enqueued notification for B, and that B's mentions-inbox reverse query returns that comment; edit to
remove B and confirm the edge and inbox entry disappear.

### Tests for User Story 2

> Write these FIRST; ensure they FAIL before implementation.

- [ ] T024 [P] [US2] Mention parsing/reconcile unit tests in
  `packages/collaboration/src/mentions.unit.test.ts`: parse `@`-refs, resolve to account ids, de-dup
  multiple refs to one edge per member, compute add/remove sets on edit, unresolved-ref reporting
  (FR-007, FR-011, FR-012).
- [ ] T025 [P] [US2] Notification-event build unit tests in
  `packages/collaboration/src/events.unit.test.ts`: one event per resolved mention, stable dedup key,
  self-mention suppressed (FR-008, FR-017).
- [ ] T026 [P] [US2] INV-3 exactly-once invariant in
  `apps/sync-server/src/collaboration-idempotency.invariant.test.ts`: retried mention processing yields
  exactly one `mentions` edge and exactly one outbox event (SC-002).
- [ ] T027 [P] [US2] Mentions integration coverage appended to
  `apps/sync-server/src/routes-collaboration.integration.test.ts`: mention edge created, event enqueued,
  inbox reverse-traversal returns it newest-first and workspace-scoped, unauthorized-recipient suppression
  recorded in audit (FR-009, FR-010, SC-003).

### Implementation for User Story 2

- [ ] T028 [US2] Implement mention parse/resolve/reconcile in `packages/collaboration/src/mentions.ts`
  (extract refs from collaborative body text, resolve to workspace member account ids, compute add/remove
  edge sets vs current `mentions` edges, surface unresolved refs) and export it (FR-007, FR-011, FR-012).
- [ ] T029 [US2] Implement notification-event construction in `packages/collaboration/src/events.ts`
  (build mention `NotificationEvent`s with stable dedup keys feeding Epic 051 `decide()`; self-suppression)
  and export it (FR-008, FR-017).
- [ ] T030 [US2] Wire mention reconciliation into the comment create/edit handlers in
  `apps/sync-server/src/routes-collaboration.ts`: on commit, run mention reconcile (T028), create/remove
  `mentions` edges, enqueue one outbox event per new resolved mention (T029) with read-access suppression
  (audit the suppression), and return unresolved refs in response `meta` (FR-007, FR-008, FR-010, FR-011,
  FR-012, Art. IX).
- [ ] T031 [US2] Implement `GET /v1/mentions/inbox` reverse-traversal in
  `apps/sync-server/src/routes-collaboration.ts`: all Comment nodes with a `mentions` edge → requester,
  newest-first, workspace-scoped, backed by the 0004 reverse index (FR-009, SC-003).
- [ ] T032 [P] [US2] api-client mention methods in `packages/api-client/src/client.ts`
  (`mentionsInbox`) + `MentionRef` type in `packages/api-client/src/types.ts`; extend
  `packages/api-client/src/collaboration.unit.test.ts`.
- [ ] T033 [P] [US2] Web `use-mentions-inbox` hook in `apps/web/src/hooks/use-mentions-inbox.ts` and
  `mention-input` (@-autocomplete over workspace members) in `apps/web/src/components/mention-input.tsx`.
- [ ] T034 [P] [US2] Web `mentions-inbox` page/panel in `apps/web/src/components/mentions-inbox.tsx`
  (newest-first list, links to source comment) with rendering test
  `apps/web/src/components/mentions-inbox.unit.test.tsx`.

**Checkpoint**: US1 and US2 both work independently — comments + mentions + inbox + exactly-once events.

---

## Phase 5: User Story 3 — Follow/subscribe to a node and get its activity (Priority: P2)

**Goal**: A member can follow/unfollow a readable node (idempotent), is notified of tracked activity
on it, is notified of descendant activity via the `part_of` cascade (bounded, off the request path),
is never self-notified, and can list their subscriptions.

**Independent Test**: Follow a node, generate a comment on it, confirm the follower is notified; then
follow a parent epic, generate activity on a child task, confirm the follower is notified via cascade;
unfollow and confirm notifications stop.

### Tests for User Story 3

> Write these FIRST; ensure they FAIL before implementation.

- [ ] T035 [P] [US3] Follower-resolution + cascade + self-suppression unit tests in
  `packages/collaboration/src/followers.unit.test.ts`: direct followers, `part_of` ancestor cascade,
  bounded fan-out, self-notification suppression (FR-015, FR-016, FR-017).
- [ ] T036 [P] [US3] INV-5/INV-6 invariant in `packages/collaboration/src/followers.invariant.test.ts`:
  thread/cascade root resolves to exactly one root target; the event author is never in the recipient set
  even when following/mentioned (SC-007).
- [ ] T037 [P] [US3] INV-3 follow idempotency appended to
  `apps/sync-server/src/collaboration-idempotency.invariant.test.ts`: retried/rapid re-follow collapses to
  one live `subscribed_to` edge with no notification storm (FR-014).
- [ ] T038 [P] [US3] Follower integration coverage appended to
  `apps/sync-server/src/routes-collaboration.integration.test.ts`: follow/unfollow round-trip, activity →
  notification, ancestor-follow → descendant-activity cascade, subscriptions list workspace-scoped
  (SC-004).

### Implementation for User Story 3

- [ ] T039 [US3] Implement subscriber resolution + cascade + self-suppression in
  `packages/collaboration/src/followers.ts` (resolve direct `subscribed_to` followers of a target plus
  ancestors reached via `part_of`, dedup recipients, drop the activity author) and export it (FR-015,
  FR-016, FR-017).
- [ ] T040 [US3] Implement `POST /v1/nodes/:id/follow` (idempotent `subscribed_to` edge via the 0004
  unique index + `Idempotency-Key`) and `DELETE /v1/nodes/:id/follow` (tombstone the edge) in
  `apps/sync-server/src/routes-collaboration.ts`, authorized read-target (T011) (FR-013, FR-014, FR-026).
- [ ] T041 [US3] Implement `GET /v1/subscriptions` (the requester's outbound `subscribed_to` edges,
  workspace-scoped) in `apps/sync-server/src/routes-collaboration.ts` (FR-018).
- [ ] T042 [US3] Wire follower fan-out into the activity path: when a comment/reaction/property-change
  fires, resolve recipients (T039) and enqueue outbox events off the request path with bounded fan-out
  (FR-015, FR-016, FR-017). Implemented in `apps/sync-server/src/routes-collaboration.ts` reusing the outbox.
- [ ] T043 [P] [US3] api-client follower methods in `packages/api-client/src/client.ts`
  (`follow`/`unfollow`/`listSubscriptions`) + `Subscription` type in `packages/api-client/src/types.ts`;
  extend `packages/api-client/src/collaboration.unit.test.ts`.
- [ ] T044 [P] [US3] Web `use-followers` hook in `apps/web/src/hooks/use-followers.ts` and a follow
  toggle wired into `apps/web/src/components/node-inspector.tsx` (and its test update).

**Checkpoint**: US1–US3 work independently — comments, mentions, follows + cascade.

---

## Phase 6: User Story 4 — React to a comment or node with an emoji (Priority: P3)

**Goal**: A member can add/remove an emoji reaction (at most one per member/emoji/target, idempotent),
view reactions grouped by emoji with counts and reactors, and concurrent offline add/remove converge
deterministically (add-wins observed-remove OR-set).

**Independent Test**: Two clients concurrently add and remove the same emoji on the same target while
offline, then sync; the converged reaction set is byte-identical on both and matches add-wins
observed-remove.

### Tests for User Story 4

> Write these FIRST; ensure they FAIL before implementation.

- [ ] T045 [P] [US4] OR-set fold + group-by-emoji unit tests in
  `packages/collaboration/src/reactions.unit.test.ts`: dedup one per (member,emoji,target), remove
  decrements, group-by-emoji with counts + reactor list (FR-019, FR-020, FR-021, FR-023).
- [ ] T046 [P] [US4] INV-4 convergence invariant in
  `packages/collaboration/src/reactions.convergence.invariant.test.ts`: randomized concurrent offline
  add/remove of the same reaction reaches a byte-identical, order-independent set on both clients (SC-005).
- [ ] T047 [P] [US4] INV-3 reaction idempotency appended to
  `apps/sync-server/src/collaboration-idempotency.invariant.test.ts`: re-adding the same emoji is a no-op
  (one live edge) under retry (FR-020).
- [ ] T048 [P] [US4] Reaction integration coverage appended to
  `apps/sync-server/src/routes-collaboration.integration.test.ts`: add/remove round-trip, grouped
  aggregate response, workspace-scoped reactors (FR-023).

### Implementation for User Story 4

- [ ] T049 [US4] Implement the OR-set add-wins observed-remove fold + group-by-emoji aggregation in
  `packages/collaboration/src/reactions.ts` (fold live/tombstoned `reacted_to` edges → converged set;
  aggregate by emoji with count + reactors) and export it (FR-019–FR-023).
- [ ] T050 [US4] Implement `POST /v1/nodes/:id/reactions` (add emoji as `reacted_to` edge property,
  idempotent via 0004 unique index + `Idempotency-Key`, rate-limited), `DELETE /v1/nodes/:id/reactions`
  (tombstone the edge), and `GET /v1/nodes/:id/reactions` (grouped aggregate via T049) in
  `apps/sync-server/src/routes-collaboration.ts`, authorized read-target (T011) (FR-019, FR-020, FR-021,
  FR-023, FR-027).
- [ ] T051 [US4] Enqueue a follower notification event on reaction-on-node activity (reuse T042 fan-out)
  in `apps/sync-server/src/routes-collaboration.ts` (FR-015).
- [ ] T052 [P] [US4] api-client reaction methods in `packages/api-client/src/client.ts`
  (`addReaction`/`removeReaction`/`listReactions`) + `Reaction` type in `packages/api-client/src/types.ts`;
  extend `packages/api-client/src/collaboration.unit.test.ts`.
- [ ] T053 [P] [US4] Web `use-reactions` hook in `apps/web/src/hooks/use-reactions.ts` (uses the
  collaboration fold) and `reaction-bar` component in `apps/web/src/components/reaction-bar.tsx` with
  `apps/web/src/components/reaction-bar.unit.test.tsx`; embed the bar in
  `apps/web/src/components/node-inspector.tsx` and on comments in `comment-thread.tsx`.

**Checkpoint**: All four user stories independently functional.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Cross-story hardening, observability, docs, and gate validation.

- [ ] T054 [P] [shared] Add structured request-id logging and a metrics counter
  (events-enqueued / mentions-suppressed / rate-limit-denied) on the collaboration routes in
  `apps/sync-server/src/routes-collaboration.ts` (observability requirement).
- [ ] T055 [P] [shared] SC-009 burst/over-limit integration check appended to
  `apps/sync-server/src/routes-collaboration.integration.test.ts`: 1000 reactions/mentions from one
  principal → 429 (machine-readable), never a 500, fan-out capped.
- [ ] T056 [P] [shared] Update `apps/web/src/components/app-shell.tsx` to surface the mentions-inbox
  entry point (navigation), with its test if present.
- [ ] T057 [shared] Run `specs/050-collaboration-comments/quickstart.md` end-to-end against a live
  sync-server (run-app) and fix any gaps; confirm the comment→mention→follow→react walkthrough passes.
- [ ] T058 [shared] Run the full gate: `pnpm turbo run typecheck lint build` plus Vitest `unit` +
  `integration` + `invariants` projects; ensure all INV-1…INV-7 invariant tests are green.

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies — start immediately.
- **Foundational (Phase 2)**: depends on Setup. **BLOCKS all user stories.** (Type registrations T004,
  migration T006, outbox T008, rate-limit T009, and the mounted route module T010 + read-target guard
  T011 are prerequisites for every story handler.)
- **User Stories (Phases 3–6)**: all depend on Foundational. US1 (P1) is the MVP and should land first;
  US2 (P1) depends only on Foundational but its mention reconcile is wired into US1's comment handlers, so
  it integrates after US1's create/edit exist. US3 (P2) and US4 (P4) depend on Foundational and reuse the
  US3 fan-out (T042) for activity events.
- **Polish (Phase 7)**: depends on all targeted user stories being complete.

### User Story Dependencies

- **US1 (Comments, P1)**: after Foundational. No dependency on other stories. The MVP.
- **US2 (Mentions, P1)**: after Foundational. Reconciliation hooks into US1's comment create/edit
  handlers (T017/T019), so T030 follows T017/T019; the domain logic (T028/T029) and inbox (T031) are
  independent and can be built in parallel with US1.
- **US3 (Followers, P2)**: after Foundational. Independent of US1/US2 structurally; T042 fan-out is the
  shared activity sink reused by US4.
- **US4 (Reactions, P3)**: after Foundational. Reaction-on-node activity reuses US3's fan-out (T051→T042);
  otherwise independent.

### Within Each User Story

- Tests (the "Tests for User Story N" block) are written FIRST and must FAIL before implementation.
- Domain logic in `@novaflow/collaboration` before the route handlers that call it.
- Route handlers before api-client methods before web hooks before web components.
- Story complete and its invariants green before moving to the next priority.

### Critical Path

T001 → T004 → T006 → T010/T011 → T016 → T017 → (T030 mentions wiring) → T042 (fan-out) → T058 (gate).

### Parallel Opportunities

- **Setup**: T002 and T003 run in parallel with each other (T001 first to create the package).
- **Foundational**: after T004/T006, the [P] tasks T005, T007, T008, T009 run in parallel (different
  files); T010 then T011 are sequential (same route module).
- **Across stories**: once Foundational completes, US1, US3, and US4 domain+UI tracks can proceed in
  parallel by different developers; US2 domain (T028/T029/T031) is parallel-safe immediately, with only
  T030 gated on US1's handlers.
- **Within a story**: all `[P]` test tasks run together; all `[P]` client/hook/component tasks (different
  files) run together — e.g. US1: T020 ∥ T021 ∥ T022; US4: T052 ∥ T053.
- **Invariant files**: INV-1 (T014), INV-2 (T015), INV-4 (T046) live in distinct files and are
  parallel-safe; INV-3 (T026/T037/T047) all append to one file, so they serialize.

### Parallel Example: User Story 1 tests

```bash
# Launch all US1 tests together (they must fail first):
Task: "Comment domain unit tests in packages/collaboration/src/comments.unit.test.ts"
Task: "Comment integration round-trips in apps/sync-server/src/routes-collaboration.integration.test.ts"
Task: "INV-1 tenant isolation in apps/sync-server/src/collaboration-tenant-scope.invariant.test.ts"
Task: "INV-2 authz in apps/sync-server/src/collaboration-authz.invariant.test.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 only)

1. Phase 1 Setup → 2. Phase 2 Foundational (CRITICAL — blocks all stories) → 3. Phase 3 US1 →
4. **STOP and VALIDATE** US1 independently (comments + tenant isolation + authz + audit) → 5. demo.

### Incremental Delivery

Foundation → US1 (MVP) → US2 → US3 → US4, each tested independently and adding value without breaking
prior stories, then Polish + full gate (T058).

## Notes

- `[P]` = different files, no dependency on an uncompleted task.
- `[Story]` maps each task to its user story for traceability; `[shared]` marks Setup/Foundational/Polish.
- DB-backed integration/invariant tests skip cleanly when `TEST_DATABASE_URL` is unset (gate rule).
- The notification outbox + rate-limit counter are durable (Postgres-backed), not in-memory
  (constitution durable-state requirement); the limiter port is swappable for Redis later.
- Mention/follow notification events are produced and enqueued here; transport/delivery is owned by
  Epic 051 (this epic owns idempotent enqueue, not the engine).
- Adversarial review (constitution) targets the authz, idempotency, OR-set convergence, and append-only
  slices: INV-2, INV-3, INV-4, INV-7.
