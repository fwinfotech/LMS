# Feature Specification: Notifications — Delivery, Inbox & Routing

**Feature Branch**: `051-notifications-delivery`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-1 notification routing + Bucket-3 delivery. The `decide()` rule engine (deliver/batch/defer + quiet-hours + 'why fired' trace, `rules.ts:84`) is a dead package with no caller. Add an event producer (fed by mentions/assignments/followers from epic 050), durable persistence, a route, an inbox UI (even `in_app` has no inbox today), and at least one real transport (in-app + email; push later). Channels are currently type literals only."

## User Scenarios & Testing *(mandatory)*

NovaFlow already owns a complete, deterministic notification *brain* — `decide()` in
`packages/notifications/src/rules.ts` returns `deliver | batch | defer` with quiet-hours handling and a
human-readable `reasons[]` ("why fired") trace. It has zero callers, no persistence, no HTTP surface, no
inbox, and no real transport: `Channel` is a bare type literal (`'in_app' | 'email' | 'push'`). This epic
turns that brain into a working nervous system. Activity in the graph (a mention, an assignment, a change
to something you follow — mention and follow events from Epic 050, plus assignment via the `assigned_to` edge (Epic 040)) produces notification events; `decide()` routes
each one; the result is persisted durably; recipients read them in an in-app inbox and/or receive them by
email; and every notification carries the same "why fired" trace the engine already computes.

### User Story 1 - See my notifications in an in-app inbox (Priority: P1)

As a workspace member, when something relevant happens to me — I'm @mentioned in a comment, assigned to a
task, or something I follow changes — I want a notification to appear in an in-app inbox so I can see it,
read it, and mark it handled. Today even the `in_app` channel has no inbox at all, so notifications are
invisible.

**Why this priority**: This is the minimum viable, end-to-end slice: an event source → `decide()` →
durable storage → a route → an inbox the user reads. Without it nothing the engine computes is ever seen.
It is independently shippable as the `in_app`-only product and proves the whole pipeline.

**Independent Test**: Generate a qualifying event (e.g. mention the user in a comment), then fetch the
user's inbox via the notifications list endpoint and assert exactly one unread notification appears, scoped
to that recipient, in that workspace, carrying the event's subject node and a non-empty "why fired" trace.

**Acceptance Scenarios**:

1. **Given** Alice is @mentioned by Bob in a comment on task T, **When** Alice fetches her inbox, **Then** she sees one unread notification referencing comment + task T, naming Bob as actor, with reason "delivered immediately".
2. **Given** Alice has 3 unread notifications, **When** she requests her inbox filtered to unread, **Then** exactly those 3 are returned in newest-first order and the unread count is 3.
3. **Given** Alice opens a notification, **When** she marks it read, **Then** subsequent inbox reads show it as read and the unread count drops by one.
4. **Given** Alice marks all notifications read, **When** she re-fetches the unread count, **Then** it is 0.
5. **Given** Bob is in workspace W2 and Alice is in W1, **When** Alice fetches her inbox, **Then** no notification originating from W2 is ever returned (workspace isolation).
6. **Given** a notification addressed to Carol, **When** Alice requests it directly, **Then** the request is denied — a member may only read notifications addressed to themselves.

---

### User Story 2 - Route each notification deterministically with a "why fired" trace (Priority: P1)

As a workspace member I want each notification routed by my preferences — deliver now, batch into a digest,
or defer past quiet hours — and I want to see *why* it was routed that way. The deterministic `decide()`
engine already computes this; this story wires it into the producer so its action and `reasons[]` are
persisted on every notification.

**Why this priority**: Routing is the differentiating value and the engine is already built and tested;
leaving it un-wired means notifications fire blindly. It is the second half of the MVP — it can be tested
purely on persisted notification records without any transport beyond `in_app`.

**Independent Test**: With a user whose preferences set quiet hours, produce a non-urgent event whose
timestamp falls inside the quiet window; assert the stored notification has action `defer`, a scheduled
delivery time equal to the quiet-window end, and a reason mentioning "quiet hours".

**Acceptance Scenarios**:

1. **Given** a user with no special rules, **When** a normal-importance event fires, **Then** the notification is stored with action `deliver`, scheduled now, reason "delivered immediately".
2. **Given** a user with quiet hours 22:00–07:00 UTC, **When** a normal event fires at 23:00 UTC, **Then** the notification is stored with action `defer` and scheduled-for equal to the next 07:00 UTC, reason "quiet hours: deferred to window end".
3. **Given** a user with a daily digest at 08:00 UTC, **When** a low-importance event fires at 14:00 UTC, **Then** the notification is stored with action `batch` and scheduled-for the next 08:00 UTC, reason "digest: batched to 8h".
4. **Given** the same user and an urgent event during quiet hours, **When** it fires, **Then** it is delivered immediately (urgent bypass) with reason "urgent: bypass" — quiet hours do not hold it.
5. **Given** any produced notification, **When** it is read back, **Then** its `reasons[]` trace is non-empty and identical to what `decide()` returns for the same inputs (deterministic).
6. **Given** a deferred or batched notification whose scheduled time arrives, **When** the delivery worker runs, **Then** the notification transitions to delivered and becomes visible/sent on its channel exactly once.

---

### User Story 3 - Receive notifications by email (Priority: P2)

As a workspace member I want high-signal notifications delivered to my email so I'm reachable when I'm not
looking at the app. This adds a second, real transport behind a channel port so additional transports
(push) can be added later without touching the producer or routing.

**Why this priority**: Email is the first *real* (out-of-app) transport and proves the channel abstraction,
but the product is already valuable with `in_app` alone, so it ranks below the MVP. Push is explicitly
deferred.

**Independent Test**: Configure a user with the `email` channel enabled, produce a deliver-now event, run
the delivery worker against a fake/capturing email adapter, and assert exactly one email was sent to the
user's address with the notification subject and a deep link back to the source node — and that a retry of
the same delivery does not send a second email.

**Acceptance Scenarios**:

1. **Given** a user with email enabled, **When** a deliver-now notification is produced, **Then** one email is sent to their address containing the actor, the event summary, and a link to the source node.
2. **Given** a notification routed to `batch`, **When** the digest hour arrives, **Then** all batched items for that user are sent in a single digest email, not one email each.
3. **Given** a user with email disabled but in_app enabled, **When** an event fires, **Then** it appears in the inbox and no email is sent.
4. **Given** the email adapter transiently fails, **When** delivery is retried, **Then** the notification is eventually marked delivered and the user receives exactly one email (no duplicate, no permanent loss).
5. **Given** push is requested as a channel, **When** an event targets it, **Then** the system records the channel as unsupported/queued without erroring — push is out of scope for this epic but must not break routing.

---

### User Story 4 - Control my notification preferences (Priority: P2)

As a workspace member I want to set my quiet hours, my digest time, whether urgent notifications bypass
quiet hours, and which channels I receive per event category, so routing reflects my real preferences
instead of defaults.

**Why this priority**: The engine already consumes a `UserRules` shape; without an endpoint to set it,
every user is stuck on defaults. It is valuable but not required to demonstrate the pipeline, so it ranks
with email.

**Independent Test**: Set a user's preferences (quiet hours + digest + channel toggles) via the
preferences endpoint, read them back, then produce an event and assert routing honored the new preferences.

**Acceptance Scenarios**:

1. **Given** default preferences, **When** a user sets quiet hours 22–7 and saves, **Then** reading preferences back returns those values and a subsequent in-window event is deferred.
2. **Given** a user toggles email off for a category, **When** an event of that category fires, **Then** no email is sent for it but in_app still records it.
3. **Given** an invalid preference (e.g. quiet startHour 25), **When** the user submits it, **Then** the request is rejected with a machine-readable validation error and no preferences change — never a 500.
4. **Given** a user in workspace W1, **When** they set preferences, **Then** those preferences apply only within W1 and never leak to other workspaces.

---

### User Story 5 - Subscribe to and unsubscribe from things I want notified about (Priority: P3)

As a workspace member I want to follow (subscribe to) specific nodes — a task, a doc, a goal — so changes
to them produce notifications for me, and unfollow to stop. This is the third event source (followers /
`subscribed_to` edges) alongside mentions and assignments. The `subscribed_to` edge type and the
follow/unfollow surface are **owned by epic 050** (Collaboration); this epic consumes follow state to
source notifications and does not re-implement the follow route.

**Why this priority**: Mentions and assignments cover the highest-value events; explicit subscriptions are
a power-user source layered on top, so it ranks last and is independently testable.

**Independent Test**: Subscribe a user to a node, make a qualifying change to that node by another user, and
assert the subscriber receives a notification; then unsubscribe, repeat the change, and assert no new
notification is produced.

**Acceptance Scenarios**:

1. **Given** Alice subscribes to task T, **When** Bob updates T, **Then** Alice receives a notification naming Bob and the change.
2. **Given** Alice unsubscribes from T, **When** Bob updates T again, **Then** Alice receives no new notification.
3. **Given** Alice is the actor who changed T and also a subscriber, **When** the change is produced, **Then** Alice is not notified about her own action.
4. **Given** Alice subscribes to T twice (retry), **When** T changes once, **Then** she receives exactly one notification (subscription is set-like, idempotent).
5. **Given** Alice cannot read task T (no permission), **When** she tries to subscribe, **Then** the subscription is refused — a member cannot follow a node they cannot see.

---

### Edge Cases

- **No qualifying recipient**: an event whose only candidate recipient is the actor themselves produces no notification (never self-notify).
- **Recipient cannot read the subject**: if a candidate recipient lacks read permission on the source node at production time, no notification is created for them (a notification must not leak a node the recipient cannot see).
- **Duplicate event / producer retry**: the same logical event (same actor, subject, kind, and source change) produced twice yields exactly one notification per recipient (idempotent producer keyed by a natural event id).
- **Recipient removed from workspace**: pending deferred/batched notifications for a removed member are not delivered after removal.
- **Quiet-hours window that wraps midnight or is degenerate (start==end)**: routing follows the existing engine semantics (wrap-around covered; degenerate window covers nothing) and is asserted, not re-implemented.
- **Digest with zero items at the digest hour**: no empty digest email is sent.
- **Transport permanently failing**: after a bounded number of retries a notification is marked failed (not infinitely retried) and remains visible in the in-app inbox so the signal is never silently lost.
- **Channel `push` targeted**: routing succeeds and the item is recorded as queued/unsupported rather than erroring; no crash, no 500.
- **Clock/timezone**: all routing math is UTC, consistent with the engine; scheduled times are stored and compared in UTC.
- **Large fan-out**: an event with many recipients (e.g. a mention storm or a heavily-followed node) produces one notification per distinct recipient without dropping or duplicating any.
- **Marking read a notification that is already read**: is a no-op and never decrements the unread count below zero.
- **Reading another user's notification or another workspace's notification**: denied with a typed error, never returned.

## Requirements *(mandatory)*

### Functional Requirements

**Event production**

- **FR-001**: System MUST provide a notification *event producer* that converts graph activity into notification events for candidate recipients. v1 sources MUST be: mentions (Epic 050), assignments (the `assigned_to` edge created via the Epic 040 edge API), and follower/subscription changes (the `subscribed_to` edges owned by Epic 050).
- **FR-002**: The producer MUST resolve candidate recipients per event (mentioned users; assignee(s); subscribers of the affected node) and MUST exclude the actor from being notified about their own action.
- **FR-003**: The producer MUST NOT create a notification for any recipient who lacks read permission on the source node at production time.
- **FR-004**: The producer MUST be idempotent: producing the same logical event (identified by a natural event key over actor + subject + kind + source change) more than once MUST yield exactly one notification per recipient.
- **FR-005**: Each produced event MUST carry: workspace, recipient, actor, event kind/category, importance, source node reference, an event timestamp, and a human-readable summary.

**Routing**

- **FR-006**: System MUST route every produced event through the existing deterministic `decide()` engine to obtain an action (`deliver | batch | defer`), a channel, a scheduled-for time, and a `reasons[]` ("why fired") trace.
- **FR-007**: System MUST persist the routing action, scheduled-for time, and full `reasons[]` trace on each notification record and MUST NOT re-implement or mutate the engine's logic.
- **FR-008**: Routing MUST honor each recipient's preferences (quiet hours, digest hour, urgent-bypass, per-category channel selection); urgent events MUST bypass quiet hours unless the recipient explicitly disabled bypass.
- **FR-009**: Routing decisions MUST be deterministic: identical inputs MUST always produce a deeply-equal decision (inherited from the engine).

**Persistence & durability**

- **FR-010**: System MUST persist notifications in durable, shared storage (not in-memory), each row carrying `workspace_id`, recipient, status, channel, scheduled-for, and the routing trace.
- **FR-011**: System MUST track a per-notification lifecycle status: at least `pending` → `delivered`/`sent` → `read`, plus `failed` for exhausted retries.
- **FR-012**: System MUST persist recipient notification preferences durably and per workspace.
- **FR-013**: System MUST resolve followers via the `subscribed_to` edges owned by Epic 050 (inbound traversal from the changed node) when fanning out notifications; the follow/unfollow surface and the `subscribed_to` edge type are owned by Epic 050 and are not duplicated here.

**Delivery & transports**

- **FR-014**: System MUST provide a delivery worker that processes due notifications (action `deliver` now, or `defer`/`batch` whose scheduled-for time has arrived) and dispatches them to their channel.
- **FR-015**: System MUST ship at least two real transports: `in_app` (inbox) and `email`. `push` MUST be modeled but MAY be unimplemented (recorded as queued/unsupported, never erroring).
- **FR-016**: Transports MUST sit behind a channel port/registry so a new transport can be added without changing the producer or routing (clean-architecture boundary).
- **FR-017**: Delivery MUST be exactly-once per notification per channel: a retried delivery MUST NOT send a duplicate (idempotency-keyed), and `batch` items for a user at a digest hour MUST be combined into a single digest delivery.
- **FR-018**: A failing transport MUST be retried a bounded number of times; on exhaustion the notification MUST be marked `failed` and remain visible in the in-app inbox (signal never silently lost).
- **FR-019**: Email deliveries MUST include the actor, an event summary, and a deep link back to the source node; the email transport MUST sit behind a port so the SMTP/provider adapter is swappable and absent in tests.

**Inbox API & UI**

- **FR-020**: System MUST expose `/v1` routes to: list a member's own notifications (filterable by read/unread, paginated, newest-first), get the unread count, mark one read, and mark all read.
- **FR-021**: System MUST expose `/v1` routes to read and update a member's notification preferences and to subscribe/unsubscribe to a node.
- **FR-022**: All notification routes MUST use the `{ data, meta }` envelope and machine-readable error codes, and MUST NOT return a 500 for bad input (precise validation errors instead).
- **FR-023**: A member MUST be able to read and mutate only notifications addressed to themselves; reading another member's notification MUST be denied.
- **FR-024**: Web MUST present an in-app inbox: an unread badge/count, a list of notifications (actor, summary, time, "why fired" trace, link to source), per-item mark-read, mark-all-read, and a preferences screen.
- **FR-025**: Inbox/badge state MUST be fetched from the server (TanStack Query) via shared `api-client` logic, reused by web and mobile; client role/claims drive only UI affordances, never authorization.
- **FR-026**: The UI MUST never blank-screen on a notifications error — it MUST render a banner or boundary (per API discipline).

**Tenancy, authz, audit**

- **FR-027**: Every notification, preference, and subscription read/write MUST be scoped by `workspace_id`; data from one workspace MUST never be reachable from another across list, read, update, and delivery.
- **FR-028**: The server MUST be the sole authority on who may read/mutate a notification; authorization MUST resolve from the request principal (not a client-supplied recipient id).
- **FR-029**: Notification production and delivery MUST be observable: structured logs with request/correlation ids, and a counter surface for produced / delivered / failed notifications.
- **FR-030**: Delivery and read-state changes that represent meaningful workspace activity SHOULD be reconcilable with the append-only audit, never by rewriting history.

### Key Entities *(graph model)*

- **Notification** (node, type `notification`): one delivered/pending signal for one recipient. Attributes: `workspace_id`, recipient account, actor account, event kind/category, importance, channel, status (`pending|sent|read|failed`), action (`deliver|batch|defer`), `scheduledFor` (UTC), `reasons[]` ("why fired" trace), summary text, created/updated timestamps. Stored durably; referenced by inbox APIs.
- **Source node** (existing node): the subject the notification is about — a comment, task, doc, goal, etc. The notification references it; a recipient who cannot read the source node never receives the notification.
- **`subscribed_to`** (edge, owned by Epic 050; consumed here): recipient account → node. Models followers/subscriptions; set-like (idempotent), removable on unsubscribe. Inbound traversal from a node yields its subscribers.
- **`notified_about`** (edge): notification → source node. Links each notification to its subject so the inbox can deep-link and so impact/traversal sees the relationship in the graph.
- **`mentions`** (edge, from epic 050): comment/content node → mentioned account. A first-class event source feeding the producer.
- **Assignment** (`assigned_to` edge, created via the Epic 040 edge API): task node → assignee account. A second event source feeding the producer (the producer observes `assigned_to` edge creation).
- **NotificationPreference** (per recipient, per workspace): quiet hours (start/end UTC hour), digest hour, urgent-bypass flag, per-category channel selection. Consumed by `decide()` as `UserRules`.
- **DeliveryAttempt** (durable record per notification per channel): attempt count, last error, terminal status — backs the bounded-retry and exactly-once guarantees.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of qualifying events (mention, assignment, follow change) by another user produce exactly one in-app notification for each eligible recipient, and 0 for the actor and for recipients lacking read permission.
- **SC-002**: A recipient can open their inbox and see new notifications within 5 seconds of the triggering action for deliver-now events.
- **SC-003**: Every notification carries a non-empty "why fired" trace, and for identical inputs the routing action + scheduled time + trace are byte-for-byte reproducible (deterministic) across runs.
- **SC-004**: 100% of deferred and batched notifications are delivered no earlier than their scheduled-for time, and batched items for a user at a digest hour arrive as a single digest, not one delivery each.
- **SC-005**: Under producer retries and transport retries, every notification results in exactly one effect per channel (0 duplicates) and 0 permanent losses across a test fan-out of at least 100 recipients.
- **SC-006**: 0 cross-workspace notification reads and 0 cross-recipient reads are possible — every unauthorized attempt is rejected with a typed error, never returns data, and never a 500.
- **SC-007**: A transient transport failure followed by retry results in exactly one successful delivery; a permanently failing transport marks the notification `failed` within the bounded retry budget while it remains visible in the in-app inbox.
- **SC-008**: The notifications service survives a restart with no loss of pending/deferred/batched notifications (durable store), and a second instance reading the same store sees the same state.
- **SC-009**: A user can change quiet hours / digest / channel preferences and observe the very next event routed accordingly, with invalid preferences rejected (no 500) and no partial write.

## Assumptions

- **Event sources are owned elsewhere; this epic consumes them**: the `mentions` and `subscribed_to` (follow/unfollow) edges — and the follow/unfollow surface — are owned by Epic 050 (Collaboration); this epic consumes them and does not duplicate or re-register them (in particular it does not introduce `subscribed_to`, which belongs to 050). The `assigned_to` edges are created via the Epic 040 edge API. This epic adds only notification preferences and delivery on top of those sources. If 050 lands after, the producer is wired to the same edge types and the mention/follow scenarios are validated once 050 exists.
- **Identity depends on epic 041**: recipient/actor identity and email addresses come from the accounts/identity surface (epic 041). Until real auth lands, the principal is resolved through the single dev header stand-in (`x-account-id`/`x-workspace-id`/`x-role`) behind the principal-resolution function; routes never trust a client-supplied recipient id for authorization.
- **The routing engine is reused, not rebuilt**: `decide()` and its helpers in `packages/notifications/src/rules.ts` are the single source of routing truth; this epic only feeds and persists them. All routing times are UTC.
- **Transports**: `in_app` and `email` ship in this epic. `push` (FCM/APNS) is modeled as a channel and deferred — it is recorded as queued/unsupported and must not break routing. The email adapter sits behind a port; tests use a capturing fake, so no live SMTP is required to pass the gate.
- **Scheduling**: a delivery worker (interval poll over the durable store for due notifications) is sufficient for v1; a dedicated `ws` push path and real-time sockets remain deferred, consistent with the repo's deferred `ws` server.
- **Durable store**: notifications, preferences, delivery attempts, and idempotency keys live in PostgreSQL (graph `nodes`/`edges` for Notification + `subscribed_to`/`notified_about`, plus the existing `idempotency_keys` table for exactly-once), replacing any in-memory notion of a notification queue per the constitution's durability requirement.
- **Categories**: event categories map to importance levels consumed by the engine (e.g. mention/assignment default to `normal`, with admin/security-style events as `high`/`urgent`); the exact category→importance map is configurable but defaults are chosen so the MVP works without configuration.
- **Mobile**: shared `api-client` + `view-blocks` logic is built so the inbox is reusable on mobile; a polished native inbox screen MAY follow, but the web inbox is the in-scope deliverable.

### Safety Invariants (constitution gate)

- **INV-051-A (no-leak / self-notify)**: A notification is created for a recipient only if (a) the recipient is not the actor, (b) the recipient can read the source node, and (c) it carries the recipient's own `workspace_id`. Guards Principles II (workspace isolation) and III (authorization — a notification must never surface a node the recipient cannot see, and never another workspace's data).
- **INV-051-B (exactly-once)**: Producing the same logical event twice, and retrying a delivery, each yield exactly one notification per recipient and one effect per channel — guards Principle VI (idempotency & exactly-once). Named invariant tests for both are required by `tasks.md` with real file paths under `packages/notifications` / `apps/sync-server` test suites.
