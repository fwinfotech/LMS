# Tasks: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth` · plan: `specs/049-discussions-depth/plan.md`

> One test task per code task (Art. XX). `[P]` = parallelizable (independent files). Tag each task with
> its capability ID(s) where applicable. Build in layer order. This slice extends the **built** 022
> forum (`apps/api/src/modules/discussions`) with nested replies, cursor pagination, a private DM inbox,
> moderation, author edit/delete, and the reply/mention/DM outbox wiring 033 consumes — backend only
> (`apps/api` + the shared Prisma schema). All tasks UNCHECKED (slice not built).

## Phase 1 — Setup
- [ ] T001 [setup] Extend `apps/api/src/modules/discussions` with `direct-messages/` and `moderation/`
  sub-areas (domain/application/infrastructure/presentation folders); add tokens to
  `apps/api/src/modules/discussions/discussions.tokens.ts` (`DIRECT_MESSAGE_REPOSITORY`,
  `CONVERSATION_REPOSITORY`, `MODERATION_REPOSITORY`, `ABUSE_REPORT_REPOSITORY`,
  `DISCUSSION_SETTINGS_REPOSITORY`, `DM_CONTACTABILITY_PORT`, `MENTION_RESOLVER`) reusing 022's existing
  module + `AUDIT_RECORD` (025) and `appendToOutbox` (003). [DISCUSS-DEPTH]

## Phase 2 — Schema & data model
- [ ] T010 [schema] In `packages/database/prisma/schema.prisma`, ALTER `DiscussionPost` to add
  `parentPostId` (UUID?, self-relation `PostReplies`), `depth` (Int @default(0)), `editedAt`, `hiddenAt`,
  `removedAt`, `deletedAt` and the `@@index([tenantId, threadId, parentPostId, createdAt])`; existing 022
  rows backfill as top-level visible posts (`parent_post_id` NULL, `depth` 0). [DISCUSS-DEPTH]
- [ ] T011 [schema] Add Prisma models `DiscussionSettings` (PK `tenantId`; `maxReplyDepth` @default(3),
  `dmScope` @default("share_course"), `editWindowMinutes` @default(15)), `DirectConversation`
  (`@@unique([tenantId, participantKey])`), `ConversationParticipant`
  (`@@unique([tenantId, conversationId, memberId])`, `@@index([tenantId, memberId, archivedAt])`),
  `DirectMessage` (`@@index([tenantId, conversationId, createdAt])`), `ModerationAction`
  (`@@index([tenantId, targetType, targetId, createdAt])`), `AbuseReport`
  (`@@unique([tenantId, reporterId, targetType, targetId])`, `@@index([tenantId, status, targetType,
  targetId])`); generate the single migration and add the six new tables to the test-harness TRUNCATE
  list. [DISCUSS-DEPTH]
- [ ] T012 [schema] Add `moderation_action` to `packages/database/prisma/migrations-extra/append_only.sql`
  (no-update/no-delete trigger set; `abuse_report` stays mutable for the open→resolved transition).
  [DISCUSS-DEPTH]
- [ ] T013 [test] Schema/invariant test: `discussion_post` ALTER backfills 022 rows as `depth=0` top-level;
  `(tenantId, participantKey)` and `(tenantId, reporterId, targetType, targetId)` uniques reject dupes;
  an UPDATE/DELETE on `moderation_action` is rejected by the append-only trigger —
  `apps/api/src/modules/discussions/discussions-depth.schema.test.ts`. [DISCUSS-DEPTH]

## Phase 3 — Domain (pure)
- [ ] T020 [domain] Value objects + ports in `apps/api/src/modules/discussions/domain/`: `ReplyDepth`
  (`compute(parentDepth, maxDepth) = min(parentDepth+1, maxDepth)`, top-level 0, re-parent at cap),
  `ParticipantKey` (`of(a, b) = sorted([a,b]).join(':')`), `DmScope` (`share_course | org`),
  `ContentState` (derived `visible|hidden|removed` from `hiddenAt`/`removedAt`); ports
  `ConversationRepository`, `DirectMessageRepository`, `ModerationRepository`, `AbuseReportRepository`,
  `DiscussionSettingsRepository`, `DmContactabilityPort`, `MentionResolverPort`. [DISCUSS-DEPTH]
- [ ] T021 [test] Domain unit tests in
  `apps/api/src/modules/discussions/domain/discussions-depth.domain.test.ts`: `ReplyDepth` re-parents at
  the cap (depth never exceeds `maxDepth`); `ParticipantKey.of(a,b) === of(b,a)`; `ContentState` maps
  `hiddenAt`→hidden / `removedAt`→removed / neither→visible. [DISCUSS-DEPTH]
- [ ] T022 [domain] Typed errors in `apps/api/src/modules/discussions/domain/errors.ts`:
  `EditWindowClosedError` (409), `DmNotPermittedError` (403), `InvalidModerationTransitionError` (409),
  `ReportAlreadyResolvedError` (409); reuse `@repo/shared-kernel` `ForbiddenError` (403) / `NotFoundError`
  (404). [DISCUSS-DEPTH]
- [ ] T023 [test] Domain unit tests for the error types' status codes/codes in
  `apps/api/src/modules/discussions/domain/discussions-depth.errors.test.ts`. [DISCUSS-DEPTH]
- [ ] T024 [domain] `Cursor` value object + shared `encodeCursor`/`decodeCursor`
  (`base64({ createdAt, id })`, keyset order `(createdAt, id)`) and `Page<T>` envelope
  (`{ items, nextCursor }`) in `apps/api/src/modules/discussions/domain/cursor.ts`. [DISCUSS-DEPTH]
- [ ] T025 [test] Domain unit tests: cursor encode→decode round-trips `{ createdAt, id }`; a malformed
  cursor is rejected; keyset order is total under equal timestamps (id tie-break) —
  `apps/api/src/modules/discussions/domain/cursor.test.ts`. [DISCUSS-DEPTH]

## Phase 4 — Application (use cases)
- [ ] T030 [app] `DiscussionSettingsService.effective(tenantId)` in
  `apps/api/src/modules/discussions/application/discussion-settings.service.ts`: resolves
  `maxReplyDepth`/`dmScope`/`editWindowMinutes` from the row, falling back to documented defaults
  (3 / share_course / 15) when none exists (D2, fail-safe). [DISCUSS-DEPTH]
- [ ] T031 [test] Use-case unit test: returns the row's values when present and the defaults when absent —
  `apps/api/src/modules/discussions/application/discussion-settings.service.test.ts`. [DISCUSS-DEPTH]
- [ ] T032 [app] `MentionParser.resolve(body, courseId, tenantId)` in
  `apps/api/src/modules/discussions/application/mention-parser.ts`: extracts distinct `@handle` tokens and
  resolves only to course-participant accounts via `MentionResolverPort`; non-participants dropped
  (INV-11). [DISCUSS-DEPTH]
- [ ] T033 [test] Use-case unit test: mentions resolve to eligible distinct participants only; a mention of
  a non-participant yields no recipient —
  `apps/api/src/modules/discussions/application/mention-parser.test.ts`. [DISCUSS-DEPTH]
- [ ] T034 [app] `DmContactabilityPolicy.canMessage(actor, targetId)` in
  `apps/api/src/modules/discussions/application/dm-contactability.policy.ts`: under `share_course` asks
  `EnrollmentsService` whether the two members co-occur in any course; under `org` checks same-tenant;
  fail-closed when no override set (D5/INV-6). [DISCUSS-DEPTH]
- [ ] T035 [test] Use-case unit test: share_course permits co-enrolled / learner↔owning-instructor and
  refuses a stranger; org scope permits any same-tenant pair; default fails closed —
  `apps/api/src/modules/discussions/application/dm-contactability.policy.test.ts`. [DISCUSS-DEPTH]
- [ ] T036 [app] Extend `DiscussionsService` in
  `apps/api/src/modules/discussions/application/discussions.service.ts`: `addReply` (depth-capped via
  `ReplyDepth` + `DiscussionSettings`, parent in same `(tenant, thread)`, mention-parsed), `addPost`
  (top-level), `listThreadTree` (paged keyset, tombstones for hidden/removed, children preserved),
  `editPost` (author + edit-window → `editedAt`), `deletePost` (author, tombstone `removedAt`, children
  preserved, writes `AuditRecord`); emits `DiscussionReplyAdded` + per-mention `DiscussionUserMentioned`
  to the outbox in the write tx. [DISCUSS-DEPTH]
- [ ] T037 [test] Use-case unit tests (clock injected): reply at cap re-parents; non-author edit/delete
  refused; out-of-window edit raises `EditWindowClosedError`; reply emits exactly one
  `DiscussionReplyAdded` to the parent author plus one event per eligible mention —
  `apps/api/src/modules/discussions/application/discussions.service.test.ts`. [DISCUSS-DEPTH]
- [ ] T038 [app] `DirectMessagesService` in
  `apps/api/src/modules/discussions/direct-messages/application/direct-messages.service.ts`: `send`
  (contactability gate → create-or-continue conversation by `ParticipantKey`, append message, bump
  `lastMessageAt`, emit `DirectMessageSent`), `listInbox` (paged, other participant + last message +
  `unread`), `listMessages` (participant-or-org-admin only, paged), `markRead` (idempotent `lastReadAt`
  advance), `unreadCount`, `editMessage`/`deleteMessage` (author + edit-window / tombstone). [DISCUSS-DEPTH]
- [ ] T039 [test] Use-case unit tests: refused send creates nothing; second send to same pair continues the
  conversation; `markRead` is idempotent; DM read by a third party refused; emits exactly one
  `DirectMessageSent` to the recipient —
  `apps/api/src/modules/discussions/direct-messages/application/direct-messages.service.test.ts`.
  [DISCUSS-DEPTH]
- [ ] T040 [app] `ModerationService` in
  `apps/api/src/modules/discussions/moderation/application/moderation.service.ts`: `hide`/`remove`/
  `restore` (moderator authority — staff for post, org-admin for DM; set state, retain `body`, write
  `ModerationAction` + `AuditRecord`, invalid transition → `InvalidModerationTransitionError`), `report`
  (dedup per `(reporter, target)`, swallow P2002 → existing report), `listReports` (paged open queue for
  moderated content), `resolveReport` (open→resolved|dismissed, `AuditRecord`, already-resolved → 409).
  [DISCUSS-DEPTH]
- [ ] T041 [test] Use-case unit tests: hide/remove retain `body` and write a `ModerationAction` +
  `AuditRecord`; restore re-shows; restoring a visible item → `InvalidModerationTransitionError`; duplicate
  report is a no-op; resolving a resolved report → `ReportAlreadyResolvedError` —
  `apps/api/src/modules/discussions/moderation/application/moderation.service.test.ts`. [DISCUSS-DEPTH]

## Phase 5 — Infrastructure (adapters)
- [ ] T050 [infra] Prisma repositories in
  `apps/api/src/modules/discussions/infrastructure/`: `PrismaPostRepository` extensions (insert reply with
  computed depth + `appendToOutbox` in the tx; keyset-paged tenant+thread read for the tree; edit/delete
  state writes) and `PrismaDiscussionSettingsRepository.findByTenant`; all reads tenant-scoped and filter
  `deletedAt: null` for ordinary members. [DISCUSS-DEPTH]
- [ ] T051 [test] Integration against local Postgres: nested reply persisted with correct `depth`, paged
  tree returns all posts across `nextCursor` pages with 0 omitted and stable order under a concurrent
  insert; `DiscussionReplyAdded`/`DiscussionUserMentioned` land in the outbox once —
  `apps/api/src/modules/discussions/discussions-depth.integration.test.ts`. [DISCUSS-DEPTH]
- [ ] T052 [infra] `PrismaConversationRepository` + `PrismaDirectMessageRepository` in
  `apps/api/src/modules/discussions/direct-messages/infrastructure/`: create-or-get conversation by
  `(tenantId, participantKey)` (unique upsert, two participant rows), append message + bump
  `lastMessageAt` + `appendToOutbox` `DirectMessageSent` in one tx, inbox + messages keyset reads,
  idempotent `lastReadAt` advance, unread count. [DISCUSS-DEPTH]
- [ ] T053 [test] Integration: send creates exactly one conversation per pair (re-send continues it),
  per-participant unread reflects `lastReadAt`, `markRead` idempotent, `DirectMessageSent` emitted once,
  third-party read returns nothing —
  `apps/api/src/modules/discussions/direct-messages/direct-messages.integration.test.ts`. [DISCUSS-DEPTH]
- [ ] T054 [infra] `PrismaModerationRepository` + `PrismaAbuseReportRepository` in
  `apps/api/src/modules/discussions/moderation/infrastructure/`: append-only `ModerationAction` insert +
  target state write in a tx, report insert with swallowed-P2002 dedup, open-report paged queue, report
  status transition; `EnrollmentsService` reused for contactability; `AUDIT_RECORD` (025) adapter wired
  for the audit trail. [DISCUSS-DEPTH]
- [ ] T055 [test] Integration: hide retains `body` (moderator read sees original, ordinary read sees a
  tombstone) and writes `ModerationAction` + `AuditRecord`; restore re-shows; duplicate report swallowed
  to one row; resolve advances status + writes `AuditRecord` —
  `apps/api/src/modules/discussions/moderation/moderation.integration.test.ts`. [DISCUSS-DEPTH]
- [ ] T056 [infra] `EnrollmentDmContactabilityAdapter` (implements `DmContactabilityPort` via
  `EnrollmentsService` co-enrollment lookup) and `CourseMentionResolverAdapter` (implements
  `MentionResolverPort` resolving handles to course participants via `assertParticipant`/enrollment) in
  `apps/api/src/modules/discussions/infrastructure/`. [DISCUSS-DEPTH]
- [ ] T057 [test] Integration: contactability adapter permits co-enrolled and refuses a stranger
  fail-closed; mention resolver returns only course-eligible accounts —
  `apps/api/src/modules/discussions/discussions-depth.adapters.integration.test.ts`. [DISCUSS-DEPTH]

## Phase 6 — Presentation
- [ ] T060 [api] Extend `DiscussionsController` in
  `apps/api/src/modules/discussions/presentation/discussions.controller.ts` under `JwtAuthGuard`:
  cursor-paginated `GET /v1/courses/:courseId/threads` and `.../threads/:threadId/posts` (nested tree);
  `POST .../threads/:threadId/posts` with `CreateReplyDto` (`{ body ≤10000, parentPostId? }`,
  `Idempotency-Key`); `PATCH /v1/courses/:courseId/posts/:postId` (`EditBodyDto`, 409 window closed);
  `DELETE /v1/courses/:courseId/posts/:postId` (204); `GET /v1/courses/:courseId/discussions/settings`;
  actor + tenant from `@CurrentUser()`; OpenAPI tag `discussions`. [DISCUSS-DEPTH]
- [ ] T061 [test] Contract/e2e test for the thread/post/edit/delete/settings routes (cursor envelope,
  201/200/204, 403/404/409/422) —
  `apps/api/src/modules/discussions/presentation/discussions.controller.test.ts`. [DISCUSS-DEPTH]
- [ ] T062 [api] `DirectMessagesController` in
  `apps/api/src/modules/discussions/direct-messages/presentation/direct-messages.controller.ts` under
  `JwtAuthGuard`: `GET /v1/direct-messages` (inbox), `GET /v1/direct-messages/unread-count`,
  `POST /v1/direct-messages` (`SendDmDto` `{ recipientId, body ≤10000 }`, `Idempotency-Key`, 403
  `DmNotPermittedError`), `GET /v1/direct-messages/:conversationId/messages`,
  `POST /v1/direct-messages/:conversationId/read` (204 idempotent),
  `PATCH`/`DELETE /v1/direct-messages/messages/:messageId`; OpenAPI tag `direct-messages`. [DISCUSS-DEPTH]
- [ ] T063 [test] Contract/e2e test: inbox/unread/send/read/messages/edit/delete (201/200/204,
  403 not-permitted + nothing created, 404, 409 window) —
  `apps/api/src/modules/discussions/direct-messages/presentation/direct-messages.controller.test.ts`.
  [DISCUSS-DEPTH]
- [ ] T064 [api] `ModerationController` in
  `apps/api/src/modules/discussions/moderation/presentation/moderation.controller.ts` under
  `JwtAuthGuard`: `POST /v1/moderation/:targetType/:targetId/{hide|remove|restore}` (`ModerateDto`
  `{ reason? ≤1000 }`, `Idempotency-Key`, 204, 409 invalid transition); `POST /v1/moderation/reports`
  (`ReportDto`, `Idempotency-Key`, 201/no-op dedup); `GET /v1/moderation/reports` (paged moderator queue);
  `POST /v1/moderation/reports/:reportId/resolve` (`{ outcome }`, 204, 409 already resolved); OpenAPI tag
  `moderation`. [DISCUSS-DEPTH]
- [ ] T065 [test] Contract/e2e test: hide/remove/restore + report (dedup no-op) + list + resolve
  (403 non-moderator, 404 target, 409 transitions) —
  `apps/api/src/modules/discussions/moderation/presentation/moderation.controller.test.ts`. [DISCUSS-DEPTH]

## Phase 7 — Wire & cross-module
- [ ] T070 [wire] Update `DiscussionsModule` in `apps/api/src/modules/discussions/discussions.module.ts`:
  import `AuthModule`, `EnrollmentsModule`, `JobsModule` (003 outbox) and the `AUDIT_RECORD` (025)
  provider; register `DirectMessagesService`, `ModerationService`, `DiscussionSettingsService`,
  `MentionParser`, `DmContactabilityPolicy` and the new controllers; bind `DIRECT_MESSAGE_REPOSITORY`/
  `CONVERSATION_REPOSITORY`/`MODERATION_REPOSITORY`/`ABUSE_REPORT_REPOSITORY`/
  `DISCUSSION_SETTINGS_REPOSITORY` to the Prisma adapters and `DM_CONTACTABILITY_PORT`/`MENTION_RESOLVER`
  to the enrollment/course adapters; register the three new outbox event types under 033's existing
  `discussion_social` category (no new subscriber — 033 owns delivery, Art. XIV). [DISCUSS-DEPTH]

## Safety invariants (Art. II — must be in `test:invariants:gate`)
- [ ] INV-1 TENANT-SCOPE (Art. IV): every post/conversation/participant/message/moderation-action/report/
  settings read filters by the principal's `tenantId`; a read under a different org sees 0 threads / 0
  conversations (FR-014, SC-007).
- [ ] INV-2 COURSE/THREAD-SCOPE: a reply's `parentPostId` must belong to the same `(tenant, thread)`; a
  post read is validated against its thread within the same `(tenant, course)` (FR-014).
- [ ] INV-3 BOUNDED-DEPTH (FR-002): no post has `depth > maxReplyDepth`; a reply whose computed depth would
  exceed the cap re-parents to the deepest in-bounds ancestor.
- [ ] INV-4 ONE-CONVERSATION-PER-PAIR (FR-004): unique `(tenant_id, participant_key)`; a re-send between
  the same two members continues the existing conversation and a conversation has exactly two participant
  rows.
- [ ] INV-5 DM-PRIVACY (FR-005, SC-003): a DM/conversation is readable only by its two participants plus an
  org-admin under policy; every DM read filters `memberId = actor OR actor isOrgAdmin` — no third-party
  path.
- [ ] INV-6 CONTACTABILITY-FAIL-CLOSED (FR-007, SC-003): a send is permitted only when
  `DmContactabilityPolicy.canMessage` returns true under the org's `dmScope` (default `share_course`); a
  refused send creates no conversation and no message.
- [ ] INV-7 CONTENT-RETAINED-ON-MODERATION (FR-009, SC-005): hide/remove sets state + a tombstone for
  ordinary members but never clears `body`; the original is moderator-retrievable and every
  hide/remove/restore writes a `ModerationAction` + an `AuditRecord`.
- [ ] INV-8 EDIT-WINDOW (FR-010): an author edit succeeds only when `now - createdAt ≤ editWindowMinutes`,
  else `EditWindowClosedError`; delete is allowed any time and tombstones the item, preserving children.
- [ ] INV-9 REPORT-DEDUP (FR-011, SC-005): unique `(tenant_id, reporter_id, target_type, target_id)`; a
  duplicate report is a swallowed-P2002 no-op — a member cannot inflate a report.
- [ ] INV-10 NOTIFY-EXACTLY-ONCE (FR-012/FR-013, SC-006): reply/mention/DM notifications are produced only
  by emitting `DiscussionReplyAdded`/`DiscussionUserMentioned`/`DirectMessageSent` to the outbox in the
  write tx; 033 dedups per source id so redelivery does not double-notify; this feature never calls
  `notify()` (Art. XIV).
- [ ] INV-11 MENTIONS-ELIGIBLE-ONLY (FR-012): a mention notifies an account only if it is a participant of
  the content's course; a mention of a non-participant is dropped (no notification, no existence leak).
