# Tasks: Notifications — Delivery, Inbox & Routing

**Input**: Design documents from `/specs/051-notifications-delivery/`

**Prerequisites**: plan.md (required), spec.md (required for user stories)

**Tests**: REQUIRED by the NovaFlow constitution (§I "every feature proves at least one safety property
with a named invariant test"; §Quality Gates "invariant-first"). This epic proves **two** named safety
invariants:

- **INV-051-A (no-leak / self-notify)** — a notification is created for a recipient only if (a) the
  recipient is not the actor, (b) the recipient `canReadNode` the source node, and (c) the row carries the
  recipient's own `workspace_id`. Guards Principles II (workspace isolation) and III (authorization).
- **INV-051-B (exactly-once)** — producing the same logical event twice, and retrying a delivery, each
  yield exactly one notification per recipient and one effect per channel. Guards Principle VI
  (idempotency & exactly-once).

Both ship as `*.invariant.test.ts` with real paths (T013, T014 below) and are re-asserted at the route
boundary (T030).

**Organization**: Tasks are grouped by user story to enable independent implementation and testing of each
story. Phases run Setup → Foundational → US1 → US2 → US3 → US4 → US5 → Polish.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on other unfinished tasks)
- **[Story]**: Which user story this task serves (US1…US5), or `—` for cross-cutting Setup/Foundational/Polish
- All paths are absolute-from-repo-root NovaFlow paths

## Path Conventions

- Domain logic: `packages/notifications/src/`, `packages/graph-core/src/domain/`
- Durable schema: `packages/database/src/`
- Server (routes, repo, service, worker, transports): `apps/sync-server/src/`
- Shared client logic: `packages/api-client/src/`
- Web UI: `apps/web/src/`
- Vitest projects: `unit` (`*.unit.test.ts(x)`), `integration` (`*.integration.test.ts`), `invariants` (`*.invariant.test.ts`)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Establish the new module folders and exports the rest of the epic builds on. No behavior yet.

- [ ] T001 [P] [—] Create the server notifications module folder `apps/sync-server/src/notifications/` with an `index.ts` barrel (empty exports) so later modules have a stable home.
- [ ] T002 [P] [—] Confirm `packages/notifications/src/index.ts` re-exports `decide` and the `UserRules`/decision types from `rules.ts` (the routing brain is reused untouched); add placeholder exports for `producer`, `channel`, `digest` to be filled in later phases.
- [ ] T003 [P] [—] Add `notifications` to the contracts dir `specs/051-notifications-delivery/contracts/` as a JSON-schema stub for the `{ data, meta }` request/response shapes of the 7 `/v1/notifications*` routes (list, unread-count, mark-read, mark-all-read, prefs GET, prefs PATCH, subscribe/unsubscribe) so route tasks code against a fixed contract.

**Checkpoint**: Module skeletons exist; `decide()` is exported and untouched.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Graph type registries, durable schema, the producer, the channel port, and the notification
service/repository — everything every user story depends on. **No user story can begin until this phase
is complete.**

**⚠️ CRITICAL**: BLOCKS all of US1–US5.

### Graph model (Principle I)

- [ ] T004 [P] [—] Extend `SYSTEM_NODE_TYPES` with `notification` in `packages/graph-core/src/domain/node-types.ts`; assert it in `packages/graph-core/src/domain/node-types.unit.test.ts`.
- [ ] T005 [P] [—] Extend `SYSTEM_EDGE_TYPES` with `notified_about` (notification→node) only in `packages/graph-core/src/domain/edge-types.ts` (the `subscribed_to` edge type is owned by Epic 050 — do not re-register it); add unit assertions in a sibling `packages/graph-core/src/domain/edge-types.unit.test.ts` (cardinality/direction).

### Durable schema (Principle II durability; FR-010/011/012/013)

- [ ] T006 [—] Add migration `0004_notifications` to `packages/database/src/migrations.ts`: `notification_preferences` (PK `(workspace_id, account_id)`; quiet start/end hour, digest hour, urgent-bypass bool, per-category channel jsonb) and `notification_deliveries` (PK natural key `(notification_id, channel)`; attempt_count, last_error, terminal status) — both carrying `workspace_id`. Add polling indexes on notification nodes for `(workspace_id, status, scheduled_for)` to back the due-notification query.
- [ ] T007 [—] Extend `packages/database/src/schema.integration.test.ts` to assert the new tables, the natural-key unique constraint on `notification_deliveries`, and the due-poll index exist after migration (depends on T006).

### Domain — producer, channel port, digest (Principle X; FR-001..005, FR-016)

- [ ] T008 [P] [—] Implement the producer in `packages/notifications/src/producer.ts`: a pure function mapping a graph-activity event (mention / assignment / follower change) to per-recipient `NotificationEvent[]`, resolving candidate recipients, **excluding the actor**, computing the natural event key (actor+subject+kind+source-change), and carrying workspace/recipient/actor/kind/importance/source-ref/timestamp/summary (FR-001/002/004/005).
- [ ] T009 [P] [—] Unit-test the producer in `packages/notifications/src/producer.unit.test.ts`: self-notify exclusion, candidate-set resolution per source kind, and dedup-key stability across identical inputs.
- [ ] T010 [P] [—] Implement the channel port + registry in `packages/notifications/src/channel.ts`: a `ChannelTransport` port and a `TransportRegistry`; `push` is a registered known-but-unsupported channel that records "queued/unsupported" without throwing (FR-015/016).
- [ ] T011 [P] [—] Unit-test the channel registry in `packages/notifications/src/channel.unit.test.ts`: dispatch to a registered transport, and `push` returns queued/unsupported with no error (edge case "Channel push targeted").
- [ ] T012 [P] [—] Implement digest combination in `packages/notifications/src/digest.ts`: combine a recipient's `batch` items into a single digest payload; emit nothing when there are zero items (FR-017, edge case "Digest with zero items").

### Named safety-invariant scaffolding (Principle I gate; tests written to FAIL first)

- [ ] T013 [—] Write **INV-051-A (no-leak / self-notify)** as `packages/notifications/src/no-leak.invariant.test.ts`: for a generated event set, the producer creates a notification for a recipient **iff** recipient≠actor, recipient can read the source node (stubbed `canReadNode`), and the row carries the recipient's own `workspace_id`; no W2 row is ever produced for a W1 recipient. Must fail before T008 is complete (depends on T008 signature only).
- [ ] T014 [—] Write **INV-051-B (exactly-once)** as `packages/notifications/src/exactly-once.invariant.test.ts`: producing the same logical event twice yields exactly one `NotificationEvent` per recipient (producer dedup key), and a retried delivery through the registry yields exactly one effect per channel (delivery dedup key). Must fail before T008/T010/T020 land.

### Server wiring — repository + service (Principle X; FR-006/007/010)

- [ ] T015 [—] Implement `PgNotificationRepository` in `apps/sync-server/src/notifications/repository.ts`: persist Notification as a graph **node** (`type='notification'`) + `notified_about` edge to the source, read/write `notification_preferences` and `notification_deliveries`, read `subscribed_to` edges (owned by Epic 050) for follower resolution, and expose a **workspace-scoped** due-notification query (`deliver` now, or `defer`/`batch` whose `scheduledFor` ≤ now). Every method filters on the principal's `workspaceId` (depends on T004, T005, T006).
- [ ] T016 [—] Implement the notification service in `apps/sync-server/src/notifications/service.ts`: orchestrate `producer → decide() → persist` (persisting action + scheduledFor + full `reasons[]` trace, FR-006/007), and expose read/mark operations (list, unread-count, mark-read, mark-all-read) all keyed to the request principal. Reuses `idempotency.ts` for the producer natural key (FR-004) (depends on T008, T015).

**Checkpoint**: Graph types + schema + producer + channel port + service + both invariant test files
exist (invariants RED). User stories can now begin.

---

## Phase 3: User Story 1 — See my notifications in an in-app inbox (Priority: P1) 🎯 MVP

**Goal**: Event → `decide()` → durable notification node → inbox routes → web inbox the user reads, with
workspace isolation and self-only access.

**Independent Test**: Generate a mention event for the user, fetch the inbox via the list route, assert
exactly one unread notification scoped to that recipient and workspace, carrying the subject node and a
non-empty "why fired" trace; deny a request for another user's / another workspace's notification.

### Tests for US1 (write first, ensure they FAIL)

- [ ] T017 [P] [US1] Integration test `apps/sync-server/src/notifications-routes.integration.test.ts`: list (newest-first, unread filter, paginated), unread-count, mark-read, mark-all-read — all under the `{ data, meta }` envelope; covers US1 acceptance scenarios 1–4.
- [ ] T018 [P] [US1] Extend the same integration file (or a sibling) to assert US1 scenarios 5–6: a W2-origin notification is never returned to a W1 principal, and reading a notification addressed to another member is denied with a typed error code (never 500).

### Implementation for US1

- [ ] T019 [US1] Register `/v1/notifications` (GET list with `?status=unread` + pagination), `/v1/notifications/unread-count` (GET), `/v1/notifications/:id/read` (POST), and `/v1/notifications/read-all` (POST) in `apps/sync-server/src/routes.ts`, resolving the recipient from `requirePrincipal` only (never a client-supplied id), `{ data, meta }` envelope, machine-readable errors, no 500 on bad input (FR-020/022/023/028) (depends on T016).
- [ ] T020 [US1] Implement the `in_app` transport in `apps/sync-server/src/notifications/in-app-transport.ts` behind the `ChannelTransport` port: marks the notification node `sent`/visible idempotently (delivery key per notification per channel) — the inbox-side effect of US2's worker, but needed so a deliver-now event is visible (FR-014/017) (depends on T010, T015).
- [ ] T021 [US1] Mark-read semantics in `service.ts`/`repository.ts`: marking an already-read notification is a no-op; unread count never drops below zero (edge case "Marking read an already-read notification") (depends on T016).
- [ ] T022 [P] [US1] Add the shared client slice `packages/api-client/src/notifications.ts`: framework-agnostic `listNotifications`, `getUnreadCount`, `markRead`, `markAllRead` over the existing transport, unwrapping `.data` and mapping `{ error: { code } }` to typed errors (FR-025); export from `packages/api-client/src/index.ts`.
- [ ] T023 [P] [US1] Unit-test the client slice in `packages/api-client/src/notifications.unit.test.ts`: envelope unwrap, error-code mapping, query-string for unread/pagination.
- [ ] T024 [US1] Add TanStack Query hooks in `apps/web/src/hooks/use-notifications.ts` (list, unread-count, mark-read, mark-all-read) over the api-client slice (depends on T022).
- [ ] T025 [US1] Build the inbox component `apps/web/src/components/inbox-view.tsx`: list (actor, summary, time, "why fired" trace, link to source node), per-item mark-read, mark-all-read, unread badge; renders an error banner/boundary on failure, never blank-screens (FR-024/026) (depends on T024).
- [ ] T026 [P] [US1] Unit-test the inbox in `apps/web/src/components/inbox-view.unit.test.tsx`: renders list + trace, mark-read calls the hook, error state shows banner not blank screen.
- [ ] T027 [US1] Mount the inbox entry point + unread badge in `apps/web/src/components/app-shell.tsx` (depends on T025).

**Checkpoint**: A mention produces a visible, self-scoped, workspace-isolated in-app notification the user
can read and mark handled. INV-051-A green at the producer level; route-level no-leak asserted in T030 (US2 phase) — US1 is independently demoable as the `in_app`-only product.

---

## Phase 4: User Story 2 — Route deterministically with a "why fired" trace + deliver due items (Priority: P1)

**Goal**: Wire `decide()` so every notification persists its action, `scheduledFor`, and `reasons[]`, and
a delivery worker transitions `defer`/`batch` items to delivered at their scheduled time, exactly once.

**Independent Test**: With quiet-hours preferences, produce a non-urgent in-window event and assert the
stored notification has action `defer`, `scheduledFor` = quiet-window end, and a "quiet hours" reason;
advance the clock and run the worker, asserting the item delivers exactly once.

### Tests for US2 (write first, ensure they FAIL)

- [ ] T028 [P] [US2] Integration test `apps/sync-server/src/notifications-routing.integration.test.ts`: deliver-now / quiet-hours-defer / digest-batch / urgent-bypass each persist the engine's action + scheduledFor + non-empty `reasons[]` identical to `decide()` output (US2 scenarios 1–5; FR-006/007/009).
- [ ] T029 [P] [US2] Integration test `apps/sync-server/src/notifications-worker.integration.test.ts`: a due `defer`/`batch` item transitions to delivered exactly once when its scheduledFor arrives; a not-yet-due item is left pending (US2 scenario 6; SC-004).
- [ ] T030 [US2] Route-boundary invariant `apps/sync-server/src/notifications.invariant.test.ts` re-asserting **INV-051-A**: no notification is ever listed/returned to a non-recipient or cross-workspace principal, and the producer-path never persists a row for the actor or for a recipient who cannot read the source node (DB-backed; skips cleanly without `TEST_DATABASE_URL`).

### Implementation for US2

- [ ] T031 [US2] In `service.ts`, persist the full `decide()` result on every notification — `action`, `channel`, `scheduledFor` (UTC), `reasons[]` — without mutating or re-implementing the engine (FR-007); load the recipient's preferences as `UserRules` (defaults when absent) before calling `decide()` (depends on T016).
- [ ] T032 [US2] Implement the delivery worker `apps/sync-server/src/notifications/worker.ts`: interval poll (≤5s, SC-002) over the repository's due query; dispatch via the `TransportRegistry`; combine a recipient's `batch` items into one digest via `digest.ts`; bounded-retry with `notification_deliveries` attempt tracking; mark `failed` on exhaustion while leaving the item visible in the inbox (FR-014/017/018; SC-004/007) (depends on T010, T012, T015, T020).
- [ ] T033 [US2] Wire the worker into server lifecycle in `apps/sync-server/src/server.ts` (start on boot, stop on shutdown); ensure a second instance reading the same durable store sees identical due state (SC-008) (depends on T032).
- [ ] T034 [US2] Make INV-051-B (T014) green end-to-end: confirm producer dedup (existing `idempotency_keys`) and the per-notification-per-channel delivery key in `notification_deliveries` prevent any duplicate send under producer/worker retry (FR-004/017; SC-005) (depends on T015, T032).

**Checkpoint**: Every notification carries the deterministic "why fired" trace; deferred/batched items
deliver at their scheduled time exactly once. INV-051-A (route) and INV-051-B (exactly-once) both green.
This completes the P1 MVP.

---

## Phase 5: User Story 3 — Receive notifications by email (Priority: P2)

**Goal**: A second real transport behind the channel port — single deliver-now emails, single digest
emails, retry-safe, with a swappable adapter absent in tests.

**Independent Test**: Enable the `email` channel for a user, produce a deliver-now event, run the worker
against a capturing fake adapter, and assert exactly one email with subject + deep link; a retry sends no
second email.

### Tests for US3 (write first, ensure they FAIL)

- [ ] T035 [P] [US3] Integration test `apps/sync-server/src/notifications-email.integration.test.ts` using the capturing fake: one email per deliver-now item with actor/summary/deep-link; a single combined digest email per batch hour; no email when email disabled but in_app on; transient-failure retry yields exactly one email; `push` targeted records queued/unsupported with no error (US3 scenarios 1–5; FR-019).

### Implementation for US3

- [ ] T036 [P] [US3] Implement the email transport `apps/sync-server/src/notifications/email-transport.ts` behind the `ChannelTransport` port: render actor + event summary + deep link to source node; idempotent per delivery key; adapter (SMTP/provider) injected via a port so it is swappable (FR-019) (depends on T010).
- [ ] T037 [P] [US3] Implement the capturing fake adapter `apps/sync-server/src/notifications/email-transport.fake.ts` (records sent messages, simulates transient failure) so no live SMTP is needed in the gate.
- [ ] T038 [US3] Register the `email` transport in the worker's `TransportRegistry` and route per-recipient channel selection from preferences; ensure digest emails combine batch items (one email, not one each) (FR-017) (depends on T032, T036).

**Checkpoint**: Email is a working second transport proving the channel abstraction; `push` modeled,
deferred, non-breaking. US1+US2+US3 all work independently.

---

## Phase 6: User Story 4 — Control my notification preferences (Priority: P2)

**Goal**: Endpoints + UI to set quiet hours, digest hour, urgent-bypass, and per-category channels;
routing honors them on the very next event; invalid input is rejected with no partial write.

**Independent Test**: Set preferences via the route, read them back, produce an in-window event, and assert
routing honored the new quiet hours; submit `startHour:25` and assert a typed validation error, no 500, no
change.

### Tests for US4 (write first, ensure they FAIL)

- [ ] T039 [P] [US4] Integration test `apps/sync-server/src/notifications-preferences.integration.test.ts`: GET defaults; PATCH persists; the next event routes per the new prefs; invalid prefs (`startHour:25`) → machine-readable validation error, no partial write, never 500; prefs are workspace-scoped and never leak across workspaces (US4 scenarios 1–4; FR-008/012/022/027).

### Implementation for US4

- [ ] T040 [US4] Register `/v1/notifications/preferences` GET + PATCH in `apps/sync-server/src/routes.ts` with boundary validation (Zod/JSON-schema), `{ data, meta }` envelope, workspace + self scoping from `requirePrincipal` (FR-021/022/027) (depends on T015, T031).
- [ ] T041 [P] [US4] Extend the client slice `packages/api-client/src/notifications.ts` with `getPreferences` / `updatePreferences`; cover in `packages/api-client/src/notifications.unit.test.ts`.
- [ ] T042 [US4] Add preferences hooks to `apps/web/src/hooks/use-notifications.ts` (GET + PATCH) (depends on T041).
- [ ] T043 [US4] Build the preferences screen `apps/web/src/components/notification-preferences.tsx`: quiet hours, digest hour, urgent-bypass toggle, per-category channel toggles; surfaces validation errors as a banner, never blank-screens (depends on T042).
- [ ] T044 [P] [US4] Unit-test the preferences screen in `apps/web/src/components/notification-preferences.unit.test.tsx`: renders current prefs, PATCH on save, invalid-input error banner.

**Checkpoint**: A user changes preferences and the next event routes accordingly; invalid input is safely
rejected. US1–US4 independently functional.

---

## Phase 7: User Story 5 — Subscribe / unsubscribe to nodes (Priority: P3)

**Goal**: The third event source — `subscribed_to` edges (the follow/unfollow surface is **owned by epic
050**; this story consumes follow state) — resolving subscribers with read-permission gating,
self-action exclusion, and unfollow stopping notifications.

**Independent Test**: Subscribe a user to a node, have another user change it, assert the subscriber is
notified; unsubscribe, repeat the change, assert no new notification; subscribing twice yields one notify.

### Tests for US5 (write first, ensure they FAIL)

- [ ] T045 [P] [US5] Integration test `apps/sync-server/src/notifications-subscriptions.integration.test.ts`: follow → change-by-other → notify; unfollow → change → no notify; self-change of own subscription → no self-notify; double-subscribe is idempotent (one notify); subscribing to a node the member cannot read is refused with a typed error (US5 scenarios 1–5; FR-013).

### Implementation for US5

- [ ] T046 [US5] **Do NOT register a duplicate `/v1/notifications/subscriptions` subscribe/unsubscribe route.** The follow/unfollow surface + `subscribed_to` edge are owned by Epic 050; reuse them and read inbound `subscribed_to` edges for recipient resolution. Add only a per-recipient notification-preference toggle in `apps/sync-server/src/routes.ts` that mutes/enables notifications for a node the principal already follows, refusing a node the principal cannot `canReadNode` (FR-013/023; US5-4/5) (depends on T015).
- [ ] T047 [US5] Wire follower resolution into the producer path in `service.ts`: on a qualifying node change, resolve subscribers via inbound `subscribed_to` traversal, exclude the actor, and feed them through the producer (FR-001/002) (depends on T016, T046).
- [ ] T048 [P] [US5] Subscribe/unsubscribe client methods are **owned by epic 050**; reuse them (no duplicate client surface). Only if 050 has not landed, add a temporary `subscribe`/`unsubscribe` to `packages/api-client/src/notifications.ts` (removed when 050's surface lands); cover in `packages/api-client/src/notifications.unit.test.ts`.
- [ ] T049 [US5] Reuse Epic 050's follow/unfollow affordance in the node inspector (`apps/web/src/components/node-inspector.tsx`) — no second follow control here. Add only a per-node notification mute/preference toggle (e.g. mute notifications for a node the user already follows) via a preference hook in `apps/web/src/hooks/use-notifications.ts` (depends on T047).

**Checkpoint**: All five user stories independently functional; subscriptions complete the third event
source.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Observability, audit reconciliation, edge-case hardening, and gate validation across stories.

- [ ] T050 [P] [—] Add structured logs with request/correlation ids and produced/delivered/failed counters in `apps/sync-server/src/notifications/service.ts` and `worker.ts` (FR-029).
- [ ] T051 [P] [—] Reconcile delivery + read-state changes with the append-only audit (never rewriting history) in `apps/sync-server/src/notifications/service.ts` (FR-030; Principle V note).
- [ ] T052 [—] Harden remaining edge cases with assertions: recipient removed from workspace → pending deferred/batched items not delivered; permanently-failing transport → `failed` within retry budget, still inbox-visible; large fan-out ≥100 recipients → one notify each, no drops/dupes — extend `apps/sync-server/src/notifications-worker.integration.test.ts` (SC-005/007).
- [ ] T053 [P] [—] Update `specs/051-notifications-delivery/quickstart.md` with the run/verify steps (produce event → inbox → worker → email fake) and refresh the agent context via the Spec Kit updater.
- [ ] T054 [—] Run the full gate — `pnpm turbo run typecheck lint build` plus Vitest `unit` + `integration` + `invariants` projects — and confirm INV-051-A and INV-051-B are green (constitution Quality Gate).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1, T001–T003)**: No dependencies — start immediately.
- **Foundational (Phase 2, T004–T016)**: Depends on Setup. **BLOCKS all user stories.** Within it: graph types (T004/T005) and schema (T006→T007) are independent of the domain modules (T008–T012); invariant scaffolds (T013/T014) need only the producer/channel signatures; repository (T015) needs T004/T005/T006; service (T016) needs T008+T015.
- **US1 (Phase 3, T017–T027)**: Depends on Foundational (esp. T016). The MVP.
- **US2 (Phase 4, T028–T034)**: Depends on Foundational; T031/T032 build on T016 and the in-app transport (T020 from US1) and digest/channel (T010/T012). Completes the P1 MVP with US1.
- **US3 (Phase 5, T035–T038)**: Depends on Foundational + the worker (T032).
- **US4 (Phase 6, T039–T044)**: Depends on Foundational (T015) and routing (T031); independent of US3/US5.
- **US5 (Phase 7, T045–T049)**: Depends on Foundational (T015) and the service producer path (T016/T047).
- **Polish (Phase 8, T050–T054)**: Depends on all targeted user stories being complete.

### Within Each User Story

- Tests are written first and must FAIL before implementation (constitution invariant-first).
- Schema/registry → repository → service → routes → client slice → hooks → UI.
- Story complete and independently testable before moving to the next priority.

### Critical Path

T001 → T004/T005/T006 → T015 → T016 → (US1: T019→T020→T024→T025→T027) → (US2: T031→T032→T033) → gate (T054).

## Parallel Opportunities

- **Setup**: T001, T002, T003 all `[P]`.
- **Foundational**: T004 ∥ T005 (different registry files); T008 ∥ T010 ∥ T012 (producer/channel/digest are separate files); T009/T011 unit tests run with their modules; T013/T014 invariant scaffolds parallel once signatures exist. Schema T006→T007 is serial.
- **US1**: T017 ∥ T018 (tests); T022 ∥ T023 (client slice + its unit test) parallel to server routes T019; T026 `[P]`.
- **US2**: T028 ∥ T029 (tests) before implementation.
- **US3**: T036 ∥ T037 (real transport + fake adapter) before T038 registers them.
- **US4**: T041 ∥ T044 `[P]`.
- **US5**: T048 `[P]`.
- **Polish**: T050 ∥ T051 ∥ T053 `[P]`.
- **Across stories**: once Foundational completes, US1/US2 (P1) should land together for the MVP; US3, US4, US5 can then proceed in parallel by different developers since they touch disjoint route handlers, transports, and UI files.

### MVP Scope

Phases 1–4 (Setup + Foundational + US1 + US2) deliver the shippable P1 MVP: deterministic routing with a
"why fired" trace, durable persistence, a working in-app inbox, and a delivery worker — with both named
safety invariants (INV-051-A, INV-051-B) green.
