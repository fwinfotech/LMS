# Implementation Plan: Discussions Depth — DM, Threads & Moderation

**Feature ID:** `049-discussions-depth`
**Inputs:** `speckit-prompts/049-discussions-depth/plan.md` · spec: `specs/049-discussions-depth/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

> **Scope reality:** this slice turns the **built** 022 forum (flat `DiscussionThread` + `DiscussionPost`,
> hard `take` caps, no events, no moderation, no DMs) into a full collaboration surface — nested replies,
> cursor pagination, a private DM inbox, moderation (hide/remove/restore + reports), author edit/delete,
> and the reply/mention/DM notification wiring that 033 consumes. It is backend-only (`apps/api`); the
> discussion/inbox/moderation UI lands in the web/mobile experience features over `@repo/api-client`.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(No UI in this slice; the discussion/
  inbox/moderation screens land in the web/mobile surfaces over `@repo/api-client` — inferred.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `class-validator` (DTO length caps), `@repo/shared-kernel` (`Clock`, `IdGenerator`, typed
  `ForbiddenError`/`NotFoundError`, `AuditRecordPort`/`AUDIT_RECORD`, `DomainEvent`), `@repo/jobs`
  (`appendToOutbox` — the 003 transactional outbox). Extends 022's `DiscussionsService`
  (`assertParticipant` for course access + the `staff` moderator signal); consumes 008 auth
  (`Principal`, `atLeast`, `JwtAuthGuard`, `CurrentUser`) and `EnrollmentsService.isEnrolled` (DM
  contactability). **033** owns delivery: this slice emits events to the outbox and never calls
  `NotificationsService.notify` directly. *(Redis/BullMQ are not introduced here — the outbox relay +
  033's subscriber are existing worker infrastructure.)*
- **Storage:** PostgreSQL — **extends** `DiscussionPost` (adds `parentPostId`, `depth`, `editedAt`,
  `hiddenAt`, `removedAt`, `deletedAt`) and **adds** `DiscussionSettings`, `DirectConversation`,
  `ConversationParticipant`, `DirectMessage`, `ModerationAction`, `AbuseReport`. Tenant-aware composite
  indexes per model; soft-delete default on content; `moderation_action` append-only via
  `migrations-extra/append_only.sql`. Reads use keyset (cursor) pagination — no raw SQL needed (the
  `(createdAt, id)` seek is expressible in Prisma `where`/`orderBy`/`take`).
- **Testing:** Vitest — unit (depth re-parent at cap, cursor encode/decode + keyset stability, edit-window
  boundary, `participantKey` canonicalization, mention resolution to eligible participants), integration
  (paged thread tree with >cap depth, DM send/continue + per-participant unread + idempotent markRead,
  contactability refusal creates nothing, hide/remove/restore retains body + writes audit, report dedup,
  reply/mention/DM events land in the outbox), invariants-gate (cross-org + cross-course + cross-DM
  isolation; DM-not-permitted fail-closed; content-retained-on-moderation; notify-exactly-once dedup).
  Contract coverage via the shared OpenAPI emit + `@repo/api-client` regen.
- **Target Platform:** api (`modules/discussions` extended + new `direct-messages` and `moderation`
  controllers/services in the same module or a sibling `modules/messaging`). No worker code is added —
  033's subscriber already consumes outbox events.
- **Project Type:** SpecKit "Web application" structure; this slice touches **api only** (plus the shared
  Prisma schema in `packages/database`).
- **Performance Goals:** any thread/inbox page returns p95 < 2 s under normal load over ≥1,000 posts /
  ≥200 conversations (SC-001) — guaranteed by O(limit) keyset reads on tenant-aware indexes; DM send +
  outbox append p95 < 300 ms; notification visible < 3 s after send (off the request path, via 033).
- **Constraints:** tenant isolation (IV) on every post/conversation/message/action/report query;
  resource-scoped authz (V) — participant for read/post, author for edit/delete, moderator
  (instructor/org-admin) for moderation, fail-closed contactability for DM send, DM read restricted to
  the two participants + org-admin; domain invariants (II) — bounded depth, one conversation per pair,
  content-retained-on-moderation, report dedup, notify-exactly-once; outbox events single-owner (XIV);
  append-only audit on moderation/delete/report-resolution (II/IX); soft-delete default (IX);
  `Idempotency-Key` on non-idempotent POSTs (X); cursor pagination + `/v1` (X); typed errors 403
  (authz) / 409 (edit-window / invalid-transition) / 422 (validation) / 404 (not found); timestamps UTC.
  No net-new PII beyond message bodies access-controlled like 022's posts — no additional consent gate
  here (the contact-channel consent gate lives in 033).
- **Scale/Scope:** threads of 1,000+ posts and inboxes of 200+ conversations per active member (SC-001);
  three new outbox event types; one-to-one DMs only; moderation = hide/remove/restore + report.

## Constitution Check

- [x] **Gate 1 (pre-research):** No violations. Rules live in the application layer (depth cap,
  contactability, edit window, moderation, dedup) — not controllers or DB constraints alone (II/III);
  every query carries `tenantId` with tenant-aware indexes (IV); authz is resource-scoped
  (participant/author/moderator + fail-closed DM contactability) in the use cases (V); reply/mention/DM
  state changes emit to the 003 outbox with **033 as the single subscriber owner** — no direct
  cross-feature `notify()` call (VII/XIV); Prisma for CRUD/tx, soft-delete default, append-only
  `moderation_action` + `AuditRecord` (IX/II); typed errors + `Idempotency-Key` on non-idempotent POSTs +
  cursor pagination + `/v1` (X); strict TS, no `any` (XVII); `ValidationPipe` length caps at the boundary
  (XVIII).
- [x] **Gate 2 (post-design):** Re-checked. All new models carry `tenant_id` with tenant-aware composite
  indexes (IV); DM privacy and contactability are invariant-tested fail-closed (V); the three new outbox
  events reuse 033's existing `discussion_social` category so the single-subscriber rule holds with no new
  consumer (XIV); `moderation_action` is append-only and moderation/delete/report-resolution write
  `AuditRecord`s, while `abuse_report.status` and `delivery` of content stay mutable operational state
  (II/IX). Deviations (no group DM, no admin settings-write, mentions parsed not stored, no
  hide/restore outbox event, `class-validator` not Zod, no Redis cache for contactability) are scope
  reductions recorded in Complexity Tracking — none are constitution violations.

Compliance notes:
- **Art. XIV (single subscriber owner):** the only consumer of `DiscussionReplyAdded` /
  `DiscussionUserMentioned` / `DirectMessageSent` is 033's `NotificationOutboxSubscriber`; this feature
  emits to the outbox and never reaches into notifications.
- **Art. IV/V (isolation):** no actor/recipient id is a path or query param — actor + tenant come from
  `@CurrentUser()`; DM reads filter `memberId = actor OR actor isOrgAdmin`; the no-cross-org and
  no-cross-DM paths are proven by the invariants suite (SC-007, SC-003).
- **Art. II/IX (retention):** hide/remove never clears `body`; the original is moderator-retrievable and
  every hide/remove/restore is recorded (SC-005).

## Design notes

- **data-model.md:** extends `DiscussionPost` (`parentPostId`/`depth`/`editedAt`/`hiddenAt`/`removedAt`/
  `deletedAt`); adds `DiscussionSettings` (per-org `maxReplyDepth`/`dmScope`/`editWindowMinutes`),
  `DirectConversation` (unique `(tenant, participantKey)`), `ConversationParticipant` (per-member
  `lastReadAt`), `DirectMessage`, `ModerationAction` (append-only), `AbuseReport` (unique
  `(tenant, reporter, target)`). Invariants INV-1..11; events `DiscussionReplyAdded` /
  `DiscussionUserMentioned` / `DirectMessageSent` via the 003 outbox. Migration ALTERs the post table +
  adds six tables; `moderation_action` added to `append_only.sql`.
- **contracts/:** REST under `/v1` — extended `threads/posts` (reply parent, edit/delete, cursor pages),
  new `direct-messages` (inbox/send/messages/read/unread-count/edit/delete), `moderation`
  (hide/remove/restore + reports + resolve), and the settings read. Typed errors 403/409/422/404;
  `Idempotency-Key` on non-idempotent POSTs; `{ items, nextCursor }` pagination. OpenAPI 3.1;
  `@repo/api-client` regenerated.
- **application:** `DiscussionsService` (extended: depth-capped reply, mention-parsed post, paged tree,
  edit/delete), `DirectMessagesService` (send via `DmContactabilityPolicy`, inbox, paged messages,
  idempotent markRead, unread count, edit/delete), `ModerationService` (hide/remove/restore + report +
  resolve, each writing `ModerationAction`/`AuditRecord`), `DiscussionSettingsService.effective`,
  `MentionParser`. Each use case: validate preconditions → write in a `$transaction` →
  `appendToOutbox` the event(s) in the same tx → return a clean DTO. No HTTP/SQL/Redis in the services.
- **infrastructure:** Prisma repositories per aggregate (or the 022 in-module `getClient('primary')`
  pattern kept consistent), the shared `encodeCursor`/`decodeCursor` helper, and `appendToOutbox` calls
  inside the write transactions; `EnrollmentsService` reused for contactability; `AUDIT_RECORD` adapter
  (025) reused for the audit trail. No new BullMQ queue — delivery is 033's.
- **presentation:** thin controllers under `JwtAuthGuard`; `@CurrentUser()` supplies `Principal`; DTOs
  (`CreateReplyDto`, `SendDmDto`, `EditBodyDto`, `ReportDto`, `ModerateDto`) enforce length caps via
  `class-validator`; `Idempotency-Key` interceptor on the non-idempotent POSTs.
- **frontend:** **none in this slice** — the threaded discussion view, the DM inbox, and the moderation
  console land in the web/mobile experience features over `@repo/api-client` (TanStack Query owns server
  state; design-system + i18n + a11y per Art. XVI/XV/XIX) — inferred.
- **observability:** spans on reply/DM send (incl. the outbox append) and on each page read; SLO signals
  page-read p95, DM-send latency, outbox-append count, moderation-action count. Log fields limited to
  ids + action + target type (never message bodies / PII, Art. V/XIII).
- **quickstart.md:** create a thread, reply nested past the cap (prove re-parenting), page a long thread
  with no silent cap, DM a co-enrolled member (and prove a stranger is refused, fail-closed), mark read
  (idempotent), hide a post (body retained + audit) and restore it, report once (dedup), and observe the
  reply/mention/DM events reach the outbox → 033 notification.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| Nested replies via `parentPostId` + stored `depth`, not a materialized path / closure table | The depth cap is small and fixed (default 3); a parent ref + depth answers parent and cap with no recursive read, and the whole thread loads in one scoped query | A materialized path/closure table is justified only for deep/unbounded trees the cap forbids; it adds write-time ancestry maintenance for no benefit here |
| Cursor (keyset) pagination introduced as a shared helper instead of reusing an existing one | No cursor helper exists in the codebase; 022 used hard `take` caps that silently drop content (FR-003/SC-001 forbid it) | Offset/`skip` pagination is unstable under concurrent inserts (skips/repeats rows) and degrades deep into a list; keeping the cap violates the spec |
| DM modeled as a dedicated `DirectConversation` aggregate, not `DiscussionThread.kind='dm'` | DMs have no course scope, a fixed two-participant set, per-participant read state, and a privacy rule course threads lack; overloading the thread would force nullable `courseId` and leak forum-access logic | Reusing the thread aggregate couples two surfaces with different invariants and complicates every DM read with course-access checks that do not apply |
| Contactability re-evaluated per send against the live enrollment graph (no cached contact list) | Membership changes over time and the rule must fail closed for minors' safety; the live check is the only correct place (FR-007) | A precomputed/cached contact list can go stale and become a source of truth (Art. VIII); a cache is a later optimization, never authoritative |
| Mentions parsed server-side at write time, not stored as a `Mention` entity | The spec uses mentions only to notify eligible participants; the resolved set drives events and needs no queryable history this slice | A persisted `Mention` table adds a write surface with no reader; resolving-then-emitting is sufficient and prevents client-supplied recipient leaks |
| Notifications wired only via three new outbox events (033 owns delivery); no direct `notify()` | Art. XIV mandates a single subscriber owner; 033 already defines the `discussion_social` category, so only the event types are net-new | Calling `notify()` inline would scatter notification logic into the producer and break exactly-once dedup on redelivery (SC-006) |
| `moderation_action` append-only + `AuditRecord`, but `abuse_report.status` left mutable | Moderation history and the audit trail must be tamper-evident (II/IX); a report legitimately transitions open→resolved | Making the report row append-only would forbid the resolution transition FR-016 requires; the resolution itself is captured in the audit trail |
| Admin **write** of `discussion_settings` deferred (only the read exposed) | The three knobs have documented defaults and per-org overrides can be seeded; no admin-settings UI consumer in this slice | A write endpoint + admin screen is a separate capability; the read unblocks the depth/scope/window enforcement now |
| No group (n-way) DMs, typing/read-receipts beyond `lastReadAt`, mutes, or rate-limits | The Assumptions scope DMs to one-to-one and moderation to hide/remove/restore + report | Each is an independent capability with no consumer this release; adding them now bloats the slice |
| Content validated with `class-validator` DTOs, not Zod | These are internal authenticated requests (not untrusted external webhooks); matches 022's existing boundary | Zod at the boundary is reserved for third-party payloads (Art. XVIII); reusing `ValidationPipe` keeps the slice consistent with 022 |
