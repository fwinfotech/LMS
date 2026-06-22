# Tasks: Chat & Message History

**Input**: Design documents from `specs/006-chat/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `006-chat`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and the plan + quickstart flag **five compliance-spine critical paths** for the
highest coverage incl. negatives: (a) the **private-message matrix default-deny** (US3 — host↔assistant
always, host↔participant/assistant↔participant per host policy, **participant↔participant denied by
default**; a forbidden send blocked server-side, recorded, nothing delivered; a **client bypass** via a raw
call refused; a non-party never sees the conversation); (b) the **tombstone-not-erase invariant** across
retention **and** moderation, including an admin **"hard" delete** (US6 + US7 — every deletion clears the
body + file reference but **never** deletes the row; the record that a message existed is never destroyed);
(c) **retention idempotency** (US6 — the server-side, due-time-bucketed sweep tombstones exactly once,
re-run/missed/overlapping ticks neither error nor double-tombstone nor resurrect content, the missing-policy
safe default applies, and a legal hold suppresses deletion — Article X); (d) **export authorization +
privacy** (US8 — only a compliance role exports, private bodies included for the compliance role **only**,
a non-permitted export denied + recorded — default-deny); and (e) **audit coverage + append-only** (all-stories
— every trust-relevant action emits a record with actor-or-system/target/action/before-after/timestamp/
correlation, denials are recorded, an **ordinary room message is NOT audited** [history, not audit], records
are append-only). The template's "tests optional" rule is overridden. Within each user-story phase the API
test tasks come first and MUST fail before the implementation tasks make them pass. The private-pair
resolution is a **pure unit** test (no HTTP, no live SFU/socket); everything else is integration over HTTP
through the real guard chain (the 001/002/003/004/005 `test/helpers.ts` pattern) with the SFU mocked at the
`MediaServerPort` boundary, the realtime gateway bound to the **recording** `SessionRealtimePort` adapter
(**no live socket and no live SFU**), the retention sweeper **invoked directly** (deterministic, no waiting
on a `@Cron` tick), and the 010/014/011-012 ports bound to stubs. Tests run with
`SESSION_REALTIME_ENABLED=false` and `CHAT_RETENTION_SWEEP_ENABLED=false` (the sweeper is exercised by direct
invocation), so the gates need no running media server, Redis, or socket server (quickstart §4/§5).

**Organization**: Tasks are grouped by user story (US1–US8 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is a NEW `ChatModule`** (a 004 **sibling**
under `apps/api/src/chat/`) that **REUSES — does not duplicate** — 004's `/session` socket.io gateway (the
`MediaGateway`, extended with five chat push events + a per-identity socket room), the `SessionRealtimePort`
(extended with chat push methods, the 005 pattern), the `AuditRecorder` port (Article XIV), the public
**token-verified-in-handler** pattern for participant/host surfaces, the `@OrgScoped` +
`@RequirePermission` + `TenantPrismaService` pattern for the compliance-export staff surface, the
`MediaSession`/`ParticipantMediaState` roster + resolved-identity context (004), and the `@nestjs/schedule`
+ `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape (004's `SessionReconcileSweeper`). New
persistence is **additive only** (`ChatChannel`, `ChatPolicy`, `ChatMessage`, `ChatMessageRecipient`,
`ChatModerationEvent` + 5 enums); no existing model is rewritten.

**Build order within the feature is fixed by the plan's "Phase 2 — Task planning approach" + the tasks
note** ("MVP = room chat + host announcements; private messages, pinning, retention config, and export are
V1; keep the deletion-vs-audit invariant explicit in tests"). The MVP slice (room chat + authoritative
history + host announcements + full audit coverage of the trust-relevant actions) ships first and is
composed of **US1 → US2**; the V1 slice follows as **US3 (private matrix) → US4 (pin + canned/compliance) →
US5 (file link) → US7 (moderation delete = the tombstone primitive) → US6 (retention sweeper = reuses the
tombstone) → US8 (compliance export)**. Phase numbering therefore sequences **US1 → US2 → US3 → US4 → US5 →
US7 → US6 → US8** (dependency order), not raw story-number order. **US7 (moderation delete) is sequenced
before US6 (retention)** because the **tombstone primitive** (the guarded `updateMany WHERE deletedAt IS
NULL` that clears body+fileRef and never deletes the row) is introduced by the moderation delete and
**reused** by the retention sweeper — landing it first means the sweeper composes the proven primitive and
US6's idempotency suite exercises the same guarded transition. The five new push-only `/session` chat events
are a **dedicated phase after the REST plane** (they carry no mutations; the five `SessionRealtimePort`
methods ship in Foundational so services already publish through them).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US8 — present only on user-story phase tasks; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry none (per the checklist format), except the consolidated frontend tasks
  which are tagged by the story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The socket `/session` channel is push-only and **not**
  part of the OpenAPI contract (chat-realtime.md) — it never gates client regeneration.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's new environment scaffolding. **No new runtime dependency is introduced** —
`socket.io`/`@nestjs/websockets`/`@nestjs/schedule` (backend) and `socket.io-client` (web) are all present
from feature 004; this feature only augments their use. No behavior changes.

- [X] T001 [P] Add the feature-006 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §3: `CHAT_MESSAGE_MAX_CHARS=4000` (max message length, FR-004), `CHAT_RETENTION_DEFAULT_DAYS=30` (safe-default retention window = meeting-end + N days when 014 supplies none, FR-016), and `CHAT_RETENTION_SWEEP_ENABLED=true` (mount the retention `@Cron`; tests set `false` and invoke the sweeper directly). Reuse the existing 004 `SESSION_REALTIME_ENABLED` switch (already documented) for the chat events on the `/session` gateway — do **not** redefine it. All have safe defaults so dev/test work with none set; the SFU stays mocked (`LIVEKIT_URL` empty) and `SESSION_REALTIME_ENABLED=false` in tests (no socket opens), exactly as 004/005.
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `CHAT_MESSAGE_MAX_CHARS` (`z.coerce.number().int().min(1).default(4000)`), `CHAT_RETENTION_DEFAULT_DAYS` (`z.coerce.number().int().min(0).default(30)`), and `CHAT_RETENTION_SWEEP_ENABLED` (boolean parsed from `"true"`/`"false"`, default `true`) to `envSchema`, to the `ApiEnv` interface, and to the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation; mirrors the 004/005 env blocks). No new secret is introduced; reuse the existing `SESSION_REALTIME_ENABLED` entry unchanged.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive Prisma schema + migration (timestamped **after** 005), the tenant-model
registration, the shared `CHAT_ACTIONS` audit catalog, the `chat:export` RBAC permission, the error-code
extensions, the typed chat audit-event constructors + recorder allowlist widening, the five new
`SessionRealtimePort` chat push methods (port + no-op + recording test adapter), and the three cross-feature
ports (`TemplateChatPolicyPort` 011/012, `RetentionPolicyPort` 014, `FileLinkPort` 010) with their safe
default adapters. Per the plan's Structure Decision this blocks **every** user story — no chat behavior can
be built until the schema, the audit catalog + permission, the error codes, the realtime port methods, and
the deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the 5 new enums (`ChatAnnounceMode`, `ChatMessageScope`, `ChatMessageState`, `ChatDeletionReason`, `ChatModerationEventType`) and 5 new models (`ChatChannel`, `ChatPolicy`, `ChatMessage`, `ChatMessageRecipient`, `ChatModerationEvent`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 006 — chat & message history" block, exactly per [data-model.md](./data-model.md) — including every field, the `ChatChannel.mediaSessionId @unique` (1:1 with the 004 `MediaSession`), the `ChatPolicy.chatChannelId @unique` (1:1 with `ChatChannel`) and the `ChatPolicy.pinnedMessageId @unique` named relation to `ChatMessage` (the pin FK, avoiding a relation cycle with `messages`), the `ChatMessageRecipient @@unique([chatMessageId, recipientResolvedIdentityKey])`, every `@@index` (notably `ChatMessage @@index([organizationId, chatChannelId, createdAt])` for room-history paging + export order, `@@index([organizationId, meetingId, createdAt])` for the 013 timeline/per-meeting export, `@@index([scope, state, retentionDueAt])` for the retention sweeper due-row scan, `@@index([chatChannelId, scope, createdAt])` for channel-scoped reads, `ChatMessageRecipient @@index([organizationId, recipientResolvedIdentityKey])` for "my private conversations", `ChatModerationEvent @@index([organizationId, mediaSessionId, createdAt])` + `@@index([organizationId, meetingId, createdAt])` for the 013 timeline + `@@index([chatChannelId, eventType, createdAt])` for the moderation history view), reuse of the existing `AuditActorType` enum (001) for the `authorType`/`deletedByType`/`actorType` columns, and `onDelete: Cascade` on the `chatChannel`/`mediaSession`/`chatMessage` relations; additive only (no feature-001/002/003/004/005 model is altered in this task)
- [X] T004 Add the back-relation fields only (no scalar columns) to the existing models in `packages/database/prisma/schema.prisma` per data-model.md "Models": `Organization` → `chatChannels ChatChannel[]`, `chatPolicies ChatPolicy[]`, `chatMessages ChatMessage[]`, `chatMessageRecipients ChatMessageRecipient[]`, `chatModerationEvents ChatModerationEvent[]`; `MediaSession` → `chatChannel ChatChannel?` (the 1:1 back-relation). No existing column changes type or nullability (Article XVI additive migration) (depends on T003)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name chat` (filed with a **2026-06-12** timestamp prefix that sorts **after** 005's `20260611150603_screen_share`), then regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`); **no `migrations-extra` SQL is required for 006** (the append-only enforcement on the audit store is feature 009's — data-model.md; `ChatMessage`/`ChatModerationEvent` are append-friendly by service convention now: a tombstone *clears* the body via UPDATE but never deletes the row, the moderation/audit trail is never updated after insert). **Build-order constraint (Article XVI, R14):** the migration timestamp prefix MUST sort *after* 005's `20260611150603_screen_share` because `ChatChannel` has a 1:1 FK to `MediaSession` (004) and `ChatMessage`/`ChatModerationEvent` reuse 001's `AuditActorType` enum — otherwise a fresh `prisma migrate deploy` fails with `relation "MediaSession" does not exist`. Verify with a **fresh-DB** `prisma migrate deploy` of all migrations (`pnpm --filter @repo/database exec prisma migrate deploy` against a clean DB), not just `migrate status` against the dev DB (the dev DB can hide the defect when 004/005/006 tables were created out-of-band during overlapping development) (depends on T004)
- [X] T006 Register the 5 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`chatChannel`, `chatPolicy`, `chatMessage`, `chatMessageRecipient`, `chatModerationEvent`) and re-export the new model types + enums from `packages/database/src/index.ts` under a "Feature 006 — chat & message history" block (`ChatAnnounceMode`, `ChatMessageScope`, `ChatMessageState`, `ChatDeletionReason`, `ChatModerationEventType`; `type ChatChannel`, `type ChatPolicy`, `type ChatMessage`, `type ChatMessageRecipient`, `type ChatModerationEvent`) per data-model.md "Tenant scoping" (Article VII — every query via the request-scoped tenant client is forcibly org-scoped on the export staff surface; the public token-verified participant/host surfaces use the org-claim-scoped raw client, the 004/005 split) (depends on T005)
- [X] T007 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `chatChannel`, `chatPolicy`, `chatMessage`, `chatMessageRecipient`, and `chatModerationEvent`, and that addressing another org throws `TenantIsolationError` (mirrors the 001/002/003/004/005 coverage) (depends on T006)

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `CHAT_ACTIONS` const-array export with the chat actions from contracts/errors.md "Audit linkage" + data-model.md `ChatModerationEventType` (`chat.announcement`, `chat.announce_denied`, `chat.private_message`, `chat.private_denied`, `chat.policy_changed`, `chat.pinned`, `chat.unpinned`, `chat.message_deleted`, `chat.delete_denied`, `chat.retention_deleted`, `chat.exported`), add the derived `ChatAction` type (`(typeof CHAT_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to include `ChatAction` (alongside the existing identity/meeting/lobby/media/screen-share unions) so the typed chat constructors (T013) type-check against the port. NOTE: an **ordinary room message being posted is NOT an audit action** — it is *history* (FR-027); `CHAT_ACTIONS` therefore contains **no** `chat.message` entry. NOTE: there is **no** `chat.export_denied` action — the export is the only chat surface gated by the `@RequirePermission('chat:export')` guard, which short-circuits before the handler and records the standard **`access.denied`** event (already in `IDENTITY_ACCESS_ACTIONS`) on a refusal (the feature-001/002 convention); only the **success** path emits `chat.exported`. Compile-time type only — the API recorder's runtime allowlist is widened separately in T014
- [X] T009 [P] Extend the RBAC catalog in `packages/shared/src/rbac.ts`: add the **new** `'chat:export'` permission to the `PERMISSIONS` const-array (under a "Feature 006 — chat & message history" comment) and grant it in `ROLE_PERMISSIONS` to **OWNER**, **ADMIN**, and **AUDITOR** only (the compliance roles — mirroring `audit:read`; the AUDITOR is strictly read-only per Article VI and an export is a read, contracts/chat-export.md/C3). Do **NOT** add `chat:export` to `PRIVILEGED_PERMISSIONS` (it is a read, like `audit:read`, not an MFA-gated mutating row) and do **NOT** add it to `MUTATING_PERMISSIONS` (an export is a read; because the AUDITOR holds `chat:export`, adding it to `MUTATING_PERMISSIONS` would break the existing "AUDITOR holds zero mutating permissions" invariant in the matrix test — Article VI). `PARTICIPANT`/`HOST` (member roles) do **not** hold it — default-deny (FR-022)
- [X] T010 Export the `CHAT_ACTIONS` / `ChatAction` additions from `packages/shared/src/index.ts` if not re-exported wholesale (confirm they surface from the barrel, alongside the already-exported `PERMISSIONS`/`ROLE_PERMISSIONS`) and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T008, T009)
- [X] T011 [P] Extend `packages/shared/src/audit.test.ts` (or the index test sibling) and `packages/shared/src/rbac.test.ts`: assert `CHAT_ACTIONS` contains exactly the 12 expected action strings and that `ChatAction` is assignable into the shared `AuditEventInput.action` union (the compile-time-surface guard, mirroring the 004/005 coverage); assert `'chat:export'` is present in `PERMISSIONS`, is held by exactly `{OWNER, ADMIN, AUDITOR}` in `ROLE_PERMISSIONS` (and by **no** other role — default-deny), and is **absent** from both `PRIVILEGED_PERMISSIONS` **and** `MUTATING_PERMISSIONS` (so the existing "AUDITOR ∩ `MUTATING_PERMISSIONS` = ∅" read-only invariant still holds even though the AUDITOR now holds `chat:export`) (extends the existing AUDITOR-read-only + matrix assertions) (depends on T010)

### API foundation (`apps/api`)

- [X] T012 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the new codes from contracts/errors.md with their bound HTTP statuses: `ANNOUNCE_NOT_PERMITTED` (403), `PRIVATE_NOT_PERMITTED` (403), `CHAT_PERMISSION_DENIED` (403), `PIN_NOT_PERMITTED` (403), `DELETE_NOT_PERMITTED` (403), `INVALID_CHAT_STATE` (409); the reused codes (`INVALID_TOKEN`, `PERMISSION_DENIED`, `NOT_FOUND`, `VALIDATION_FAILED`, and the 004 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED` reused where a chat action is attempted on a terminal/inactive room) keep their existing meaning and are **not** redefined; the existing global exception filter envelope is reused unchanged. NOTE: the **export** denial uses the existing `PERMISSION_DENIED` (the `@OrgScoped` RBAC check), not a new code
- [X] T013 [P] Create typed chat audit-event constructors in new file `apps/api/src/audit/chat-events.ts` mirroring `apps/api/src/audit/screen-share-events.ts`: one constructor per `CHAT_ACTIONS` entry — `chat.announcement` (actor = host, target = room), `chat.announce_denied` (actor = participant/guest, target = room, reason in `newValue`), `chat.private_message` (actor = sender, target = recipients — carries **scope + parties only, NEVER the body**, FR-010), `chat.private_denied` (actor = sender, target = room/recipient, pair/reason in `newValue`, **never** body), `chat.policy_changed` (actor = host, previous announce/private policy in `oldValue` + new in `newValue`), `chat.pinned`/`chat.unpinned` (actor = host, target = message, before/after pinned id), `chat.message_deleted` (actor = moderator, target = message, deletion reason in `newValue`), `chat.delete_denied` (actor = participant, target = message, reason), `chat.retention_deleted` (actor = **SYSTEM**, target = message, policy applied in `newValue`), and `chat.exported` (actor = compliance role, target = session/meeting, export scope — the **success** path only); each structurally excludes tokens/secrets and stores **no message body** and no PII beyond claimed display name; all emit through the existing `AuditRecorder` port (the recorded Article XIV exception inherited from 001). NOTE: there is **no** `chat.export_denied` constructor — a refused export is recorded by the `@RequirePermission('chat:export')` guard's standard `access.denied` event (the existing `IdentityEvents.accessDenied`, feature-001/002 convention), because the guard short-circuits before the export handler runs (depends on T008)
- [X] T014 Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media + screen-share action arrays and throws `Unknown audit action` for anything absent. Add `...CHAT_ACTIONS` (importing from `@repo/shared`) so chat events pass the allowlist at runtime. WITHOUT this, every `chat.*` emission throws at runtime and all backend chat tests fail. The `scrub()` backstop is unchanged. (depends on T008; must land in Foundational before any user-story backend phase emits a chat audit event)

### Realtime port + cross-feature ports (Deferred dependencies — plan)

- [X] T015 [P] Extend `apps/api/src/media/session-realtime.port.ts`: add the five chat push methods to the `SessionRealtimePort` interface per contracts/chat-realtime.md "Events" — `chatMessage(meetingId, payload: ChatMessagePayload)`, `chatAnnouncement(meetingId, payload: ChatMessagePayload)`, `chatPrivate(meetingId, recipientKeys: readonly string[], payload: ChatMessagePayload)` (emitted to the sender's + recipients' **identity rooms** only), `chatState(meetingId, delta: ChatStateDelta)`, and `chatDeleted(meetingId, recipientKeys: readonly string[] | null, payload: ChatDeletedPayload)` (the room for ROOM/ANNOUNCEMENT, the identity rooms for a PRIVATE); define the `ChatMessagePayload`/`ChatStateDelta`/`ChatDeletedPayload` types alongside the existing 004/005 delta types (or in the chat DTO file, T020). This **edits the 004 port file** (the `SessionRealtimePort` is reused, the 005 pattern) — additive, no existing method changes
- [X] T016 [P] Extend the no-op adapter `apps/api/src/media/session-realtime.noop.ts`: implement the five new chat methods as no-ops so `SESSION_REALTIME_ENABLED=false` and the unit suites stay socket-free (the 004/005 pattern); also extend the **recording** in-memory adapter used by `apps/api/test/helpers.ts` so every integration test can assert the five chat deltas were published (the exact 004/005 `SessionRealtimePort` test approach — no socket opened), including the **per-identity recipient keys** for `chatPrivate`/`chatDeleted` so the private-scope tests assert a non-party key never received the frame (depends on T015)
- [X] T017 [P] Create `apps/api/src/chat/template-chat-policy.port.ts`: the `TemplateChatPolicyPort` interface (`defaultPolicyFor(meetingId): Promise<{ announceMode: ChatAnnounceMode; cannedMessages: readonly CannedMessage[]; compliancePrompts: readonly CompliancePrompt[] }>`) + `TEMPLATE_CHAT_POLICY_PORT` symbol + the default `DefaultChatPolicyAdapter` returning the safe **host-only announce** default (`announceMode: 'HOST_ONLY'`) with **empty** canned/compliance sets — the 011/012 seam, mirroring 005's `HostOnlySharePolicyAdapter` / 002's `UnlimitedPlanLimitsAdapter` shape (FR-007/FR-015, C8). The two host-governed private toggles default **off** at the `ChatPolicy` column level (not via the seam). When 011/012 land they replace the binding without changing the interface; a host's explicit policy change always overrides the default and is recorded. **Consent acceptance is NOT captured here** — chat surfaces and records the prompt; 012 owns acceptance/versioning/gating (FR-015/C8)
- [X] T018 [P] Create `apps/api/src/chat/retention-policy.port.ts`: the `RetentionPolicyPort` interface (`retentionFor(meetingId): Promise<{ retainUntil: Date | null; legalHold: boolean }>` — `retainUntil` computed from meeting `endedAt` + the org window, `null` until the meeting ends) + `RETENTION_POLICY_PORT` symbol + the default `DefaultRetentionPolicyAdapter` returning the safe **"retain until meeting-end + `CHAT_RETENTION_DEFAULT_DAYS`"** window and **no legal hold** (FR-016/FR-019, C2). This feature owns the **enforcement** (the server-side, idempotent, due-time-bucketed tombstone sweep, Article X — T053); it does not build the admin UI that sets the value (014). When 014 lands it replaces the binding without changing the interface
- [X] T019 [P] Create `apps/api/src/chat/file-link.port.ts`: the `FileLinkPort` interface (`resolveAccess(fileRef, viewerKey): Promise<{ renderable: boolean; accessible: boolean }>`) + `FILE_LINK_PORT` symbol + the default `UnavailableFileLinkAdapter` returning `{ renderable: true, accessible: false }` (the safe default — the reference renders as a reference, **no access granted by the chat link**; default-deny at the file owner, FR-013/C5). Chat stores **only** the reference (`ChatMessage.fileRef`); it never uploads/hosts/previews content; a tombstone clears `fileRef`. The 010 seam — documented, not implemented; when 010 lands it replaces the binding without reshaping `ChatMessage`

**Checkpoint**: Schema migrated (after 005) + tenant-scoped, shared `CHAT_ACTIONS` catalog + the `chat:export`
permission + chat audit constructors + the runtime recorder allowlist widened (T014), error codes added, the
five `SessionRealtimePort` chat methods (port + no-op + recording test adapter), and the template-policy +
retention + file-link ports with safe defaults — user-story phases can begin.

---

## Phase 3: User Story 1 — A participant posts to the room and everyone sees it, with history (Priority: P1) 🎯 MVP (the chat spine, sequenced first)

**Goal**: A connected participant types a message into the room chat and sends it; it appears in real time
for the other people in the room, attributed to the sender with a timestamp, and becomes part of the
session's message history so a later joiner / reconnecting participant can read it; an empty or over-length
message is rejected; a guest's message is attributed to their resolved guest identity; sending does not
interrupt anyone's audio/video. The message is **authoritative only once persisted** server-side — the
socket is a fast path over the REST-authoritative history.

**Independent Test** (spec): connect two participants to a room, have one post a room message, confirm the
other sees it in real time attributed to the sender with a timestamp, confirm it appears in the message
history, and confirm a third participant who opens the chat panel afterward can read the prior message — all
without disrupting audio/video.

**Why first** (plan Phase 2 sequence + tasks note "room chat + host announcements = MVP"): the room
message-post + authoritative history service (lazy `ChatChannel`/`ChatPolicy` creation, the message row, the
audit-vs-history split, the realtime delta) is the spine every later story composes on. This phase lands the
`ChatChannel`/`ChatPolicy`/`ChatMessage` rows, the history read the frontend/admin consume, and the
`chat.mappers` projection point the later stories reuse. **An ordinary room message is `history`, NOT an
audit event (FR-027)** — this phase establishes the audit-vs-history split.

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T020 [P] [US1] Integration test `apps/api/test/us1-chat-room-history.spec.ts` (SC-001, FR-001/FR-003/FR-004/FR-024) — **US1-AS1**: a connected participant `POST /session/:meetingId/chat/messages { sessionToken, body }` → 201 `ChatMessageDto` with `scope: 'ROOM'`, `author` (resolvedIdentityKey + displayName + role), `body`, `state: 'ACTIVE'`, `createdAt`, `correlationId`; a `ChatMessage` row persisted (ACTIVE), the **recording realtime adapter** received a `chatMessage` delta to `session:<meetingId>`, and **NO audit event** is emitted for the post (assert the audit trail is unchanged — ordinary room message is history, FR-027); **US1-AS1 (history)**: `GET /session/:meetingId/chat` (Bearer session token) returns the message in `messages` attributed with timestamp; **US1-AS2 (later joiner)**: a second participant's `GET /session/:meetingId/chat` retrieves the prior message authoritatively; **US1-AS5 (guest author)**: a `guest_session`-token participant posts → attributed to their `guest:<id>` resolved identity (accountable), delivered + persisted like any other; **US1-AS6 / FR-004**: an empty (after-trim) body, an over-`CHAT_MESSAGE_MAX_CHARS` body, and a body-absent-with-no-fileRef send each → 400 `VALIDATION_FAILED` with **nothing posted or recorded** (assert no `ChatMessage` row created); foreign-org/wrong-meeting token → 404 `NOT_FOUND`; bad token → 403 `INVALID_TOKEN`; a chat action on a terminal/inactive room → 409 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED`
- [X] T021 [P] [US1] Integration test `apps/api/test/chat-history-fallback.spec.ts` (CRITICAL PATH [audit/history split + fallback], SC-002, FR-002/FR-003) — with the realtime port a **no-op** (`SESSION_REALTIME_ENABLED=false`), a `POST /chat/messages` still **persists** the message and `GET /session/:meetingId/chat` returns it authoritatively (the REST fallback is the truth, the socket is a fast path); **reconcile-by-id**: re-reading history does not duplicate the message and a message that only ever went over REST is never lost (SC-002); posting/receiving a message does **not** alter the participant's media state (assert the 004 room/roster read is unchanged by a chat post — FR-003, chat is independent of the media plane); the history read is **cursor-paged** (`?before=`/`?limit=`) and stable under concurrent posts
- [X] T022 [P] [US1] Frontend chat-panel spec `apps/web/src/pages/session/chat-panel.test.tsx` (the US1 slice; extended by later stories) (SC-001, SC-015) — RTL + MSW (handlers from the OpenAPI contract) + the session socket mocked at the hook boundary (no live socket): the room renders a **chat panel** with a **room** tab; the compose field posts via `POST /session/:meetingId/chat/messages` and the message appears attributed with a timestamp; the compose **validates empty/over-length** inline (nothing sent — FR-004); the message list is keyboard-operable and renders oldest→newest; with the socket mocked a simulated `chat:message` delta invalidates the history cache and the message appears (the 005 cache-invalidation pattern); message scope carries a **non-color cue** (icon + text — WCAG 2.2 AA, deferred a11y detail finished in Polish)

### Backend implementation for User Story 1

- [X] T023 [P] [US1] Create the chat DTOs in `apps/api/src/chat/dto/chat.dto.ts`: the wire enums (`ChatScope` = `'ROOM'|'ANNOUNCEMENT'|'PRIVATE'`, `ChatState` = `'ACTIVE'|'TOMBSTONED'`, `ChatAnnounceModeDto` = `'HOST_ONLY'|'HOST_AND_ASSISTANT'`), `ChatAuthorDto` (`resolvedIdentityKey`, `displayName`, `role`), `ChatMessageDto` (`id`, `scope`, `author`, `body: string|null`, `fileRef: string|null`, `state`, `createdAt`, `correlationId`, optional `recipients: ChatRecipientDto[]` for PRIVATE, optional `deletion` nested shape for TOMBSTONED), `PostRoomMessageDto` (`sessionToken`, `body`, optional `fileRef`), `ChatHistoryDto` (`meetingId`, `pinnedMessageId: string|null`, `policy`, `canAnnounce`, `messages: ChatMessageDto[]`, `nextBefore: string|null`), and the history-query shape per contracts/chat-messages.md, with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata); the `body` rule (required-if-no-fileRef, trimmed-non-empty, `≤ CHAT_MESSAGE_MAX_CHARS`) is enforced by class-validator decorators on `PostRoomMessageDto` (global ValidationPipe whitelist + forbidNonWhitelisted, FR-004)
- [X] T024 [P] [US1] Create `apps/api/src/chat/chat.mappers.ts` (the single DTO projection point for message/history/policy/export + role mapping): `toChatMessage(row, recipients?)` → `ChatMessageDto` (a TOMBSTONED row projects `body: null`, `fileRef: null`, with `state`/`deletion`/`author`/`scope`/`createdAt` retained — FR-018), `toChatHistory(channel, policy, messages, canAnnounce, nextBefore)` → `ChatHistoryDto`, and the chat realtime-delta projections (`toChatMessagePayload`, `toChatStateDelta`, `toChatDeletedPayload`) — the only place chat rows become DTOs/deltas so no handler hand-rolls a shape; `canAnnounce`/visibility are computed by the caller (the service) and passed in (host-governed fields default-denied for non-permitted roles); also the role resolver helper `resolveChatRole({ tokenPurpose, roster })` → `'HOST'|'ASSISTANT'|'PARTICIPANT'` reused by US3's matrix
- [X] T025 [US1] Create `apps/api/src/chat/chat.service.ts`: `ensureChannel(meetingId, orgId)` — lazily create the `ChatChannel` (idempotent on `mediaSessionId @unique`, catch `P2002` re-read; require a **live** `MediaSession`, else 409 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED`, the 004/005 `ensureState` pattern) and its sibling `ChatPolicy` (seed `announceMode` from the `TemplateChatPolicyPort` default, the two private toggles `false`); `postRoomMessage({ sessionToken, meetingId, body, fileRef })` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + role + `resolvedIdentityKey` exactly as the 004 media service does, capture `authorDisplayName`/`authorRole` at send (attribution survives the participant leaving), validate non-empty/≤max (defense-in-depth beyond the DTO, FR-004), insert an ACTIVE `ChatMessage` (`scope: ROOM`), publish a `chatMessage` delta via the realtime port, and return the `ChatMessageDto` — **NO audit event** (ordinary room message is history, FR-027); `getHistory({ sessionToken, meetingId, scope?, before?, limit? })` — resolve the caller, return ROOM + ANNOUNCEMENT messages the room can see **plus** the PRIVATE messages the caller is a party to (a server-side membership read on `ChatMessageRecipient`, never client filtering — FR-012/SC-005; PRIVATE is empty until US3), tombstoned rows projected as deleted (FR-018), cursor-paged + `canAnnounce`/`policy` included. Scope every query by the token's `org` claim via the **raw `PrismaClient`** (the 004/005 split, never `TenantPrismaService`) (depends on T023, T024, T015, T017)
- [X] T026 [US1] Create the public chat controller `apps/api/src/chat/chat.controller.ts` (`@Public()`) per contracts/chat-messages.md: `POST /session/:meetingId/chat/messages` (`PostRoomMessageDto`; 201 `ChatMessageDto`; 400 `VALIDATION_FAILED`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `MEDIA_SESSION_NOT_ACTIVE`/terminal) and `GET /session/:meetingId/chat` (Bearer session token; 200 `ChatHistoryDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`) — both verify the session token in-handler, never `@OrgScoped` (the 004/005 pattern). The announcement/private POSTs are added to this controller in their phases (US2/US3)
- [X] T027 [US1] Create the new `apps/api/src/chat/chat.module.ts` (a 004 **sibling** module — NOT an extension of `MediaModule`): register `ChatController` + `ChatService` + `ChatMappers` + the three new ports (`TemplateChatPolicyPort`→`DefaultChatPolicyAdapter`, `RetentionPolicyPort`→`DefaultRetentionPolicyAdapter`, `FileLinkPort`→`UnavailableFileLinkAdapter`); import `AuthModule`/`RbacModule`/the `AuditModule` (the audit port) + `ScheduleModule` (for the US6 sweeper) + `ConfigModule`, and obtain the **shared** `SessionRealtimePort` binding from `MediaModule` (export it from `MediaModule` if not already, so chat publishes through the **same** `/session` gateway — the plan's "reuses 004's gateway" decision; do **not** create a second gateway). Register `ChatModule` in `apps/api/src/app.module.ts`. Keep the `SessionRealtimePort` binding tolerant of `SESSION_REALTIME_ENABLED=false` (no-op-safe) (depends on T026)

### API client regeneration (after US1 backend)

- [X] T028 [US1] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T026)

**Checkpoint**: US1 — a connected participant posts a room message that is persisted (authoritative) +
delivered over the realtime fast path + retrievable from history by a later joiner; a guest is attributed;
empty/over-length is rejected with nothing recorded; the media plane is unaffected; an ordinary room message
is **history, not audit**. The MVP chat spine. (Frontend lands in the consolidated frontend phase after the
V1 backend so the panel shows room/announcement/private tabs + all affordances together.)

---

## Phase 4: User Story 2 — The host announces to everyone, and only permitted roles can (Priority: P1) 🎯 MVP (default-deny broadcast)

**Goal**: The host posts an announcement that reaches **all** current participants, visually distinct from
ordinary chat and part of the session history; a participant not permitted to announce cannot — the attempt
is blocked with a clear reason and recorded as denied (default-deny); the room's initial "who may announce"
permission is the template-seam default (safe host-only fallback) and the host can change it (recorded).

**Independent Test** (spec): connect a host and two participants, have the host post an announcement and
confirm all current participants receive it marked as an announcement, confirm it is recorded, then have a
non-permitted participant attempt an announcement and confirm it is blocked with a clear reason and recorded
as a denied attempt.

**Why after US1** (plan + tasks note "host announcements = MVP", builds on the room channel): announcements
reuse the US1 message-post path + the `ChatPolicy.announceMode` seeded in US1; default-deny on who may
announce is the security headline (Articles I/VI). It also lands the host **policy-set** endpoint
(`PUT /chat/policy`) the private toggles (US3) extend. **CRITICAL PATH (default-deny announce + audited
denial — Articles I/VI).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T029 [P] [US2] Integration test `apps/api/test/us2-chat-announcements.spec.ts` (CRITICAL PATH, SC-003, FR-005/FR-006/FR-007/FR-011) — **US2-AS1 (host announces)**: a host `POST /session/:meetingId/chat/announcements { sessionToken, body }` → 201 `ChatMessageDto` `scope: 'ANNOUNCEMENT'`, the recording adapter received a `chatAnnouncement` delta to `session:<meetingId>`, and `chat.announcement` is **recorded** (actor host, target room, timestamp, correlation id, **no body content asserted as required** but scope present); **US2-AS4 (in history)**: a participant who joins after `GET /session/:meetingId/chat` sees the announcement in history with its `ANNOUNCEMENT` scope (not only a transient toast); **US2-AS3 (default-deny)**: a non-permitted participant `POST /chat/announcements` → 403 `ANNOUNCE_NOT_PERMITTED`, **no** announcement delivered (assert the recording adapter got no `chatAnnouncement`), and `chat.announce_denied` **recorded** (reason in `newValue`); **US2-AS5 / FR-007 (template default)**: with the `TemplateChatPolicyPort` default the room's initial `announceMode` is `HOST_ONLY` (safe default) so a host announces and a non-host is denied; **US2-AS5 / FR-011 (policy change)**: a host `PUT /session/:meetingId/chat/policy { announceMode: 'HOST_AND_ASSISTANT' }` → 200, `chat.policy_changed` recorded (before/after), a `chatState` delta published, and an **assistant** may then announce; a non-host `PUT /chat/policy` → 403 `CHAT_PERMISSION_DENIED` + recorded; empty/over-length announcement body → 400 `VALIDATION_FAILED`

### Backend implementation for User Story 2

- [X] T030 [P] [US2] Add the announcement + policy DTOs to `apps/api/src/chat/dto/chat.dto.ts` (extend): `PostAnnouncementDto` (`sessionToken`, `body` — same class-validator rules, no `fileRef` at MVP), `SetChatPolicyDto` (`sessionToken`, optional `announceMode`, optional `allowHostParticipantPrivate`, optional `allowAssistantParticipantPrivate` — all optional, omitted = unchanged), and `ChatPolicyDto` (`announceMode`, `allowHostParticipantPrivate`, `allowAssistantParticipantPrivate`, `pinnedMessageId: string|null`, `changedByActor`, `changedAt`, `correlationId`) per contracts/chat-control.md, with explicit `@ApiProperty({ type })`
- [X] T031 [US2] Extend `apps/api/src/chat/chat.service.ts` with the announcement path: `postAnnouncement({ sessionToken, meetingId, body })` — resolve the caller + role, **authorize the announce (default-deny, FR-005/FR-006)**: caller is host (always) OR (`announceMode = HOST_AND_ASSISTANT` AND caller is assistant) — else **403 `ANNOUNCE_NOT_PERMITTED` + `chat.announce_denied` recorded and NO broadcast**; on success insert an ACTIVE `ChatMessage` (`scope: ANNOUNCEMENT`), publish a `chatAnnouncement` delta, **record `chat.announcement`** (actor host, target room — a trust-relevant action, unlike an ordinary room message), and return the DTO. Compute `canAnnounce` for the history read here (passed to the mapper). Raw `PrismaClient` org-claim scoping (depends on T025, T030)
- [X] T032 [US2] Create `apps/api/src/chat/chat-control.service.ts` with the policy path (the room chat-control LWW state service the pin/private toggles extend; server-authoritative chat-control state, FR-028): `setPolicy({ sessionToken, meetingId, announceMode?, allowHostParticipantPrivate?, allowAssistantParticipantPrivate? })` — require **host** (else 403 `CHAT_PERMISSION_DENIED` + recorded), guarded **last-write-wins** `updateMany` of `ChatPolicy` (the changed fields, stamping `policyChangedByAccountId`/`policyChangedAt` — the 004 `MediaModeService` LWW pattern, concurrent co-host writes converge deterministically so no two participants see contradictory chat-control state, FR-028), record `chat.policy_changed` (before/after, PII-free), publish a `chatState` delta with the new policy; subsequent sends are governed by the new policy, already-delivered messages unaffected (FR-011). Raw `PrismaClient` org-claim scoping (depends on T025, T030)
- [X] T033 [US2] Add the announcement + policy endpoints to the public chat controller `apps/api/src/chat/chat.controller.ts` (extend, `@Public()`) per contracts/chat-messages.md + chat-control.md: `POST /session/:meetingId/chat/announcements` (`PostAnnouncementDto`; 201 `ChatMessageDto`; 400 `VALIDATION_FAILED`; 403 `ANNOUNCE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 terminal) and `PUT /session/:meetingId/chat/policy` (`SetChatPolicyDto`; 200 `ChatPolicyDto`; 403 `CHAT_PERMISSION_DENIED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 terminal) — wire `ChatControlService` into `ChatModule` (depends on T031, T032)

### API client regeneration (after US2 backend)

- [X] T034 [US2] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T033)

**Checkpoint**: US1 + US2 — the host announces to the whole room (recorded, in history, visually distinct),
a non-permitted announce is blocked + recorded as denied (default-deny), the template host-only default
governs the initial announce permission, and the host can change the policy (recorded). The **complete MVP
backend** (the SC-001/SC-002/SC-003 spine + the audit-vs-history split). Provable headline guarantee: "the
room can chat, the host can broadcast, and only the right person can broadcast."

---

## Phase 5: User Story 3 — Staff coordinate privately, and a forbidden private message is blocked (Priority: P2) — V1

**Goal**: A participant sends a private message to one or more specific participants; the send is allowed
only when the role pair is permitted — **host↔assistant always**, **host↔participant** and
**assistant↔participant** per the host's policy for the room, **participant↔participant denied by default**.
A permitted private message is visible only to the sender + recipient(s); a forbidden one is blocked with a
clear reason and **never delivered**; each send and each blocked attempt is recorded (scope + parties,
**never the body** to non-parties); a non-party never sees the conversation; a mid-session policy change
governs subsequent sends.

**Independent Test** (spec): connect a host, an assistant, and two participants; confirm host↔assistant and
(per policy) host↔participant / assistant↔participant private messages are delivered only to the two parties;
confirm a participant↔participant private message is blocked by default with a clear reason and recorded as
denied; confirm a third party never sees a private conversation they are not part of.

**Why after the MVP slice** (plan + tasks note "private messages = V1"): private messaging is the
collaborative complement layered on the room channel + the policy toggles US2 established; it carries the
sharpest confidentiality risk, so the default-deny role-pair matrix is enforced **server-side**. It reuses
the US1 message-post path + the `ChatMessageRecipient` party rows + the per-identity socket room.
**CRITICAL PATH (private-matrix default-deny incl. client bypass + non-party isolation — Articles I/VI).**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T035 [P] [US3] Integration test `apps/api/test/us3-chat-private-matrix.spec.ts` (CRITICAL PATH, SC-004/SC-005, FR-008/FR-009/FR-010/FR-011/FR-012) — **US3-AS1 (host↔assistant always)**: a host `POST /session/:meetingId/chat/private { sessionToken, recipientParticipantIds:[assistant], body }` → 201 `ChatMessageDto` `scope: 'PRIVATE'` with `recipients` (the parties), a `ChatMessage` + `ChatMessageRecipient` rows for sender+recipient, the recording adapter received a `chatPrivate` delta to the **sender's + assistant's identity rooms only** (assert no other identity key received it), and `chat.private_message` recorded (**scope + parties, NOT body** — FR-010); **US3-AS2 (host-governed pair per policy)**: with `allowHostParticipantPrivate=true` a host↔participant send is delivered to those two only; with it `false` the send → 403 `PRIVATE_NOT_PERMITTED` + `chat.private_denied` recorded, nothing delivered; **US3-AS3 (participant↔participant denied by default)**: a participant → another participant private send → 403 `PRIVATE_NOT_PERMITTED`, **nothing delivered**, `chat.private_denied` recorded (pair/reason in `newValue`, not body); **client bypass**: a raw call addressing a forbidden recipient (manipulated client) is refused **server-side** (the matrix is at the authorization layer, not the UI); **US3-AS4 (non-party isolation)**: a non-party participant's `GET /session/:meetingId/chat` does **NOT** include the private conversation (server-side scope on `ChatMessageRecipient`, never client filtering — SC-005); a party's history **does** include it; **US3-AS5 (mid-session policy change)**: changing `allowAssistantParticipantPrivate` via `PUT /chat/policy` governs subsequent sends (recorded), already-delivered messages unaffected; **US3-AS6 (recipient left)**: a private message to a participant who has left stays scoped to the original parties (retrievable on rejoin), never widened; empty/over-length/no-recipients → 400 `VALIDATION_FAILED`; a recipient not in this room → 404 `NOT_FOUND`
- [X] T036 [P] [US3] Pure unit test for the private-pair resolution `apps/api/test/chat-private-matrix-resolution.spec.ts` (CRITICAL PATH, SC-004, FR-008) — exercise the side-effect-free resolver that, given (senderRole, recipientRole, allowHostParticipantPrivate, allowAssistantParticipantPrivate), returns ALLOW/DENY per the data-model.md machine: HOST↔ASSISTANT → ALLOW always; HOST↔PARTICIPANT → ALLOW iff `allowHostParticipantPrivate`; ASSISTANT↔PARTICIPANT → ALLOW iff `allowAssistantParticipantPrivate`; PARTICIPANT↔PARTICIPANT → DENY always (not a toggle); any other/ambiguous → DENY — no DB, no SDK, a fast unit test that pins the default-deny matrix so a future change is explicit (Article VI)

### Backend implementation for User Story 3

- [X] T037 [P] [US3] Add the private-message DTOs to `apps/api/src/chat/dto/chat.dto.ts` (extend): `PostPrivateMessageDto` (`sessionToken`, `recipientParticipantIds: string[]` — ≥1, each a `ParticipantMediaState.id` in this room; `body` required-if-no-`fileRef`, rules as US1; optional `fileRef`) and `ChatRecipientDto` (`resolvedIdentityKey`, `role`) per contracts/chat-messages.md, with explicit `@ApiProperty({ type })`
- [X] T038 [US3] Create `apps/api/src/chat/chat-private.service.ts`: the pure `resolvePrivatePair({ senderRole, recipientRole, policy })` helper (used by the service and tested by T036) + `postPrivateMessage({ sessionToken, meetingId, recipientParticipantIds, body, fileRef })` — resolve the caller + role, resolve each recipient's `ParticipantMediaState` → `resolvedIdentityKey` + role (404 `NOT_FOUND` if a recipient is not in this room), **authorize every pair (default-deny, FR-008/FR-009)**: if **any** recipient forms a forbidden pair the **whole send is refused** (no partial delivery) → 403 `PRIVATE_NOT_PERMITTED` + `chat.private_denied` recorded (parties/reason, **never** body), nothing delivered; on success insert an ACTIVE `ChatMessage` (`scope: PRIVATE`) + a `ChatMessageRecipient` row for the **sender and each recipient** (so visibility is a server-side membership check, FR-012/SC-005), publish a `chatPrivate` delta to the sender's + recipients' **identity rooms only**, record `chat.private_message` (scope + parties, **not body** — FR-010), return the DTO with `recipients`. Raw `PrismaClient` org-claim scoping; reuse the `resolveChatRole` helper (T024) and the policy read (depends on T025, T032, T037)
- [X] T039 [US3] Add the private-message endpoint to the public chat controller `apps/api/src/chat/chat.controller.ts` (extend, `@Public()`) per contracts/chat-messages.md: `POST /session/:meetingId/chat/private` (`PostPrivateMessageDto`; 201 `ChatMessageDto` with `recipients`; 400 `VALIDATION_FAILED`; 403 `PRIVATE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 terminal) — wire `ChatPrivateService` into `ChatModule`. Extend `getHistory` (T025) so the caller's PRIVATE party rows are now included in the visibility scope (the membership read), and the per-identity room is joined on the `/session` handshake (the handshake addition lands in the Realtime phase, T067) (depends on T038)

### API client regeneration (after US3 backend)

- [X] T040 [US3] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T039)

**Checkpoint**: US3 — private messaging honors the role-pair matrix (host↔assistant always, host-governed
pairs per policy, participant↔participant denied by default), delivered only to the parties (per-identity
rooms, server-side scope), a forbidden send blocked + recorded with nothing delivered (incl. a client
bypass), a non-party never sees the conversation, and the body is never written to an audit event — the
SC-004/SC-005 critical path. The collaborative complement without weakening confidentiality.

---

## Phase 6: User Story 4 — The host pins instructions and uses canned messages and compliance prompts (Priority: P2) — V1

**Goal**: The host keeps a key instruction visible by **pinning** it (LWW: a second pin replaces the prior;
the host can unpin); staff send **one-click canned messages** and **preloaded compliance prompts** (e.g.,
"Please confirm consent to proceed") drawn from a vertical-aware set the template/consent seam supplies;
pinning is a recorded control action, and a sent canned/compliance message is an ordinary recorded message;
absent any template set, safe defaults apply (no canned/compliance set; pinning available to the host).

**Independent Test** (spec): connect a host and participants, have the host pin a message and confirm it
stays prominently visible until unpinned/replaced (pin/unpin recorded), have staff send a canned message
with one action and confirm it posts like a normal message, and have the host send a preloaded compliance
prompt and confirm it is delivered and recorded with its prompt content from the template seam.

**Why after US3** (plan + tasks note "pinning = V1"): pinning + canned/compliance are the niche-aware
productivity layer on the room channel + announcements + the policy state US2/US3 established; pinning is
host-authoritative LWW (mirroring 004's room mode), and a canned/compliance send is just a `POST
/chat/messages|announcements` carrying seam-supplied content. It reuses the `ChatPolicy.pinnedMessageId`
field + the `TemplateChatPolicyPort`.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T041 [P] [US4] Integration test `apps/api/test/us4-chat-pin-canned.spec.ts` (SC-006, FR-014/FR-015) — **US4-AS1 (pin)**: a host `POST /session/:meetingId/chat/pin { sessionToken, messageId }` → 200 `ChatPolicyDto` with the new `pinnedMessageId`, `chat.pinned` recorded (actor, target message, before→after, timestamp, correlation id), a `chatState` delta published; the pinned message is reflected in `GET /chat` `pinnedMessageId`; **US4-AS2 (unpin/replace)**: a second pin replaces the prior (LWW, recorded before/after), `DELETE /session/:meetingId/chat/pin` clears it (`chat.unpinned`, idempotent no-op when nothing pinned); **US4-AS1 (pin a tombstone refused)**: pinning a TOMBSTONED message → 409 `INVALID_CHAT_STATE` (target must be ACTIVE); **US4-AS6 (pinned message tombstoned)**: when the pinned message is later tombstoned (moderation/retention — exercised via US7's delete) the pin is **cleared in the same transaction** and `chat.unpinned` recorded (no stale pinned content); **US4-AS4 (canned/compliance send)**: a staff member reads `GET /session/:meetingId/chat/staff` → `cannedMessages`/`compliancePrompts` (from the seam stub), and sending the chosen content via `POST /chat/announcements` (or `/messages`) posts as an **ordinary recorded message** carrying the prompt content (the consent **acceptance** is NOT captured here — 012 owns it, C8); **US4-AS5 (safe defaults)**: with the default `TemplateChatPolicyPort` the staff sets are **empty** and pinning is available to the host without error; **non-host pin** → 403 `PIN_NOT_PERMITTED` + recorded; a participant token's `GET /chat/staff` → empty sets

### Backend implementation for User Story 4

- [X] T042 [P] [US4] Add the pin + staff-config DTOs to `apps/api/src/chat/dto/chat.dto.ts` (extend): `PinMessageDto` (`sessionToken`, `messageId`), `UnpinMessageDto` (`sessionToken`), `ChatStaffConfigDto` (`cannedMessages: CannedMessageDto[]`, `compliancePrompts: CompliancePromptDto[]`) with `CannedMessageDto`/`CompliancePromptDto` (`id`, `label`, `body`, `scope`) per contracts/chat-control.md, with explicit `@ApiProperty({ type })`
- [X] T043 [US4] Extend `apps/api/src/chat/chat-control.service.ts` with the pin paths: `pin({ sessionToken, meetingId, messageId })` — require **host/permitted role** (else 403 `PIN_NOT_PERMITTED` + recorded), require the target be an **ACTIVE** `ChatMessage` in this room (else 409 `INVALID_CHAT_STATE` / 404 `NOT_FOUND`), guarded **LWW** update of `ChatPolicy.pinnedMessageId`/`pinnedByAccountId`/`pinnedAt` (a second pin replaces the prior), record `chat.pinned` (before/after), publish a `chatState` delta; `unpin({ sessionToken, meetingId })` — require host, clear `pinnedMessageId` (record `chat.unpinned`, idempotent no-op when nothing pinned), publish `chatState`; expose a `clearPinIfTargeted(messageId, tx)` internal helper called by the tombstone path (US7/US6) so tombstoning the pinned message clears the pin in the **same transaction** + records `chat.unpinned` (FR-014). Raw `PrismaClient` org-claim scoping (depends on T032)
- [X] T044 [US4] Add the canned/compliance read to `apps/api/src/chat/chat-control.service.ts` (or a small `chat-staff` read on `ChatService`): `getStaffConfig({ sessionToken, meetingId })` — verify the token, resolve role; for a **staff** token (host/assistant) return the `TemplateChatPolicyPort` `cannedMessages`/`compliancePrompts` (the seam content — empty by default, FR-015); for a participant token return empty sets. This feature **surfaces and records** the prompt as an ordinary message when sent (via the existing post endpoints); it does **not** capture consent (012 owns acceptance, C8) (depends on T017, T025)
- [X] T045 [US4] Create the host chat-control controller `apps/api/src/chat/chat-control.controller.ts` (`@Public()`, host/staff token verified in-handler) per contracts/chat-control.md: `POST /session/:meetingId/chat/pin` (`PinMessageDto`; 200 `ChatPolicyDto`; 403 `PIN_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `INVALID_CHAT_STATE`), `DELETE /session/:meetingId/chat/pin` (`UnpinMessageDto`; 200 `ChatPolicyDto`; 403 `PIN_NOT_PERMITTED`; 404 `NOT_FOUND`), `GET /session/:meetingId/chat/staff` (Bearer session token; 200 `ChatStaffConfigDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`) — register the controller in `ChatModule` (the `PUT /chat/policy` from US2 already lives on `chat.controller.ts`; keep pin/unpin/staff on this control controller per the contract split) (depends on T043, T044)

### API client regeneration (after US4 backend)

- [X] T046 [US4] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T045)

**Checkpoint**: US4 — host-authoritative pin (set/replace/unpin, LWW, recorded before/after, pin-a-tombstone
refused, pin cleared when the target is tombstoned), one-click canned messages + preloaded compliance
prompts from the template/consent seam (sent as ordinary recorded messages; consent acceptance is 012's),
and safe defaults when no template set — the SC-006 niche-aware productivity layer.

---

## Phase 7: User Story 5 — A message carries a link to a file owned by feature 010 (Priority: P2) — V1

**Goal**: A participant shares a **file link** in chat — a reference to a file feature 010 owns and
access-controls; recipients see the link, and whether they can open it is decided by their file access in
010 (resolved via the `FileLinkPort` seam) — the chat link grants no access on its own; chat stores only the
reference (never uploads/hosts/previews content); a tombstone clears the file reference.

**Independent Test** (spec): have a participant post a message containing a reference to a file owned by 010
(file-access seam mocked), confirm a recipient who has access (per the seam) sees an openable link while a
recipient who lacks access sees the link without being granted access through chat, and confirm chat stores
only the reference (no file content uploaded/stored/previewed here).

**Why after US4** (plan + tasks note: file links are V1, a thin reference layer): the `fileRef` column +
DTO field already exist on `ChatMessage`/`ChatMessageDto` (US1); this phase wires the **access resolution**
through the `FileLinkPort` seam and proves the tombstone-clears-`fileRef` rule, depending on 010 only via
the safe-default port (no live build). It is independently testable by mocking the seam.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T047 [P] [US5] Integration test `apps/api/test/us5-chat-file-link.spec.ts` (SC-007, FR-013) — **US5-AS1 (reference stored, no content)**: a participant `POST /chat/messages { body, fileRef:'<010-ref>' }` → 201 `ChatMessageDto` carrying `fileRef`, persisted + delivered + recorded as history (an ordinary message); assert **no file content** is uploaded/stored by chat (only the opaque reference column); **US5-AS2 (access granted per seam)**: with the `FileLinkPort` stub reporting `{ renderable:true, accessible:true }` for a viewer, the history/message projection surfaces the link as accessible for that viewer; **US5-AS3 (no access via chat link)**: with the stub reporting `{ renderable:true, accessible:false }`, the recipient sees the **reference** but the chat link grants **no access** (default-deny at the file owner — the projection marks it non-accessible, the file content is never exposed through chat); **US5-AS4 (tombstone clears fileRef)**: a tombstoned message that carried a `fileRef` has both `body` and `fileRef` cleared (exercised via US7's delete on a file-link message), metadata retained; **US5-AS5 (010 not built)**: with the **default** `UnavailableFileLinkAdapter` the reference renders as a reference without granting access, and the feature behaves safely (no error)
- [X] T048 [P] [US5] Pure unit test `apps/api/test/chat-file-link-port.spec.ts` (SC-007, FR-013) — assert the default `UnavailableFileLinkAdapter.resolveAccess(...)` returns `{ renderable:true, accessible:false }` for any ref/viewer (the safe default — reference renders, no access granted; default-deny at the file owner), so a chat link can never confer access the recipient does not already hold; pin the seam contract so 010's real adapter is a drop-in replacement

### Backend implementation for User Story 5

- [X] T049 [US5] Wire the `FileLinkPort` into the message projection in `apps/api/src/chat/chat.mappers.ts` + `apps/api/src/chat/chat.service.ts`: when projecting a `ChatMessageDto` that carries a `fileRef` for a specific viewer, call `FileLinkPort.resolveAccess(fileRef, viewerKey)` and surface `renderable`/`accessible` on the file-link projection (a non-accessible reference renders as a reference only — FR-013); the `postRoomMessage`/`postPrivateMessage` paths already persist `fileRef` (US1/US3) — this task adds the **access resolution at read** + asserts chat stores only the reference (no file content table). The tombstone path (US7/US6) already nulls `fileRef` alongside `body` (depends on T019, T025, T024)
- [X] T050 [US5] Extend the `ChatMessageDto` file-link shape in `apps/api/src/chat/dto/chat.dto.ts` (extend) if the access flags need a wire shape (e.g. a nested `fileLink: { ref, renderable, accessible } | null` instead of a bare `fileRef`), keeping `@ApiProperty({ type })` explicit; regenerate the client after (T051). Keep the change **additive** so US1's `fileRef` round-trips; the projection decides per-viewer accessibility (depends on T049)

### API client regeneration (after US5 backend)

- [X] T051 [US5] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T050)

**Checkpoint**: US5 — a message carries a file reference owned by 010, delivered + recorded with the
**reference only** (no content uploaded/stored/previewed by chat); access is resolved per-viewer through the
`FileLinkPort` seam (a chat link grants no access the recipient lacks); the reference is cleared on
tombstone; with 010 not built the safe default applies — the SC-007 reference-and-access layer.

---

## Phase 8: User Story 7 — A moderator deletes a message, and the deletion is tombstoned and recorded (Priority: P2) — V1 (the tombstone primitive)

**Goal**: A permitted role removes a message — the host removes an off-topic post, an assistant/admin
moderates per policy, the author deletes their own (if policy permits); deleting **tombstones** it (body +
any file reference cleared; metadata retained) and is **recorded** with who deleted what, when, and why; even
an admin **"hard" delete tombstones** rather than erasing — the audit proof that a message existed is
**never** destroyed; a non-permitted delete is blocked + recorded; a re-delete is an idempotent no-op.

**Independent Test** (spec): post a message, have a permitted role delete it, confirm it is tombstoned
(body/file reference cleared, metadata retained), confirm the deletion is recorded with actor/target/time/
reason, confirm a non-permitted participant cannot delete others' messages (blocked + recorded), and confirm
that even an admin "hard" delete tombstones (the record is retained, not erased).

**Why before US6** (plan Phase 2 sequence): the **tombstone primitive** — the guarded `updateMany WHERE
deletedAt IS NULL` that sets `state=TOMBSTONED`, clears `body`+`fileRef`, stamps `deletedAt`/`deletionReason`/
`deletedBy*`, and **never deletes the row** — is introduced here by the moderation delete and **reused** by
the retention sweeper (US6). Landing it first means US6 composes the proven primitive and both stories share
the tombstone-not-erase invariant tests. **CRITICAL PATH (tombstone-not-erase + moderation default-deny —
Articles IX/XIV).**

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T052 [P] [US7] Integration test `apps/api/test/us7-chat-moderation.spec.ts` (CRITICAL PATH, SC-009/SC-010, FR-018/FR-020/FR-021) — **US7-AS1 (permitted delete tombstones)**: a host `POST /session/:meetingId/chat/messages/:messageId/delete { sessionToken, reason? }` → 200 `ChatMessageDto` `state: 'TOMBSTONED'`, `body: null`, `fileRef: null`, with `deletionReason: 'MODERATION'`/`deletedByActor`/`deletedAt`; the `ChatMessage` **row still exists** with metadata (author/createdAt/scope/recipients) retained (assert the row is NOT deleted), `chat.message_deleted` recorded (actor/target/reason/time/correlation), a `chatDeleted` delta published, and the message shows as **deleted** (not its content) in a subsequent `GET /chat`; **US7-AS3 (default-deny)**: a non-permitted participant deleting **another's** message → 403 `DELETE_NOT_PERMITTED`, the message **unchanged**, `chat.delete_denied` recorded; **US7-AS4 (admin hard delete STILL tombstones)**: an admin `POST .../delete { hard: true }` → `deletionReason: 'ADMIN_HARD'`, the content cleared but the **row + tombstone metadata retained** (the audit proof is never erased — assert the row and the `ChatModerationEvent`/audit event survive); **US7-AS6 (self-delete)**: the author deletes their own (if policy permits) → tombstoned + recorded the same way (no bypass of the invariant); **US7-AS5 (consistent for all viewers)**: a participant who previously saw it sees it as deleted on refetch; **idempotent re-delete**: a second delete of a tombstoned message → 200 returning the already-tombstoned message, **no** contradictory record, **no** 409 (a safe retry, Article XII); a delete of a pinned message clears the pin (US4 cross-check); message not in this room / cross-org → 404 `NOT_FOUND`
- [X] T053 [P] [US7] Integration test `apps/api/test/chat-tombstone-invariant.spec.ts` (CRITICAL PATH, SC-009, FR-018) — the **tombstone-not-erase invariant** isolated and asserted across both paths that will tombstone (moderation here; retention in US6 reuses the same primitive): after a moderation tombstone the `ChatMessage` row, its `author*`/`createdAt`/`scope`/`correlationId`, its `ChatMessageRecipient` party rows (for a private), and the `ChatModerationEvent` + the `chat.message_deleted` audit event **all survive** with only `body`/`fileRef` nulled; there is **no application code path** that DELETEs a `ChatMessage` row (assert the service exposes no row-delete; tombstone is the only removal) — the record that a message existed is never destroyed through the application (storage hardening is 009's, but the app never erases). This is the load-bearing compliance assertion the plan flags

### Backend implementation for User Story 7

- [X] T054 [US7] Create `apps/api/src/chat/chat-moderation.service.ts` (introduces the **tombstone primitive** reused by US6): `tombstone(messageId, { reason, deletedByType, deletedByAccountId?, deletedByGuestId?, tx })` — the guarded `updateMany WHERE id = messageId AND deletedAt IS NULL` setting `state=TOMBSTONED`, `body=null`, `fileRef=null`, `deletedAt=now`, `deletionReason`, `deletedBy*` (**never** deletes the row — FR-018); idempotent (matches zero rows on a re-delete → no-op); clears the pin if this message was pinned (calls `ChatControlService.clearPinIfTargeted` in the same `tx`, FR-014); appends a `ChatModerationEvent` (`MESSAGE_DELETED` or `RETENTION_DELETED`) in the same handler; and `moderateDelete({ sessionToken, meetingId, messageId, reason?, hard? })` — verify the token + role, **authorize (default-deny, FR-020)**: caller is host (always) OR assistant/admin per policy OR the **author** of the target (self-delete if permitted) — else **403 `DELETE_NOT_PERMITTED` + `chat.delete_denied` recorded, message unchanged**; on authorized delete call `tombstone(...)` with `deletionReason = hard ? 'ADMIN_HARD' : (self ? 'SELF' : 'MODERATION')` (an admin `hard` delete **still tombstones**, never erases — FR-018/SC-009), record `chat.message_deleted`, publish a `chatDeleted` delta (to the room, or the identity rooms for a private). Raw `PrismaClient` org-claim scoping (depends on T025, T043)
- [X] T055 [US7] Add the moderation-delete endpoint to the host chat-control controller `apps/api/src/chat/chat-control.controller.ts` (extend, `@Public()`) per contracts/chat-control.md: `POST /session/:meetingId/chat/messages/:messageId/delete` (`DeleteMessageDto` = `{ sessionToken, reason?, hard? }`; 200 `ChatMessageDto` tombstoned; 403 `DELETE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `MEDIA_SESSION_NOT_ACTIVE`) — add `DeleteMessageDto` to `apps/api/src/chat/dto/chat.dto.ts` (explicit `@ApiProperty({ type })`; `hard` is admin-only and documented), wire `ChatModerationService` into `ChatModule` (depends on T054)

### API client regeneration (after US7 backend)

- [X] T056 [US7] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T055)

**Checkpoint**: US7 — a permitted role deletes a message that is **tombstoned** (body+fileRef cleared,
metadata + row retained) and recorded with actor/target/time/reason; a non-permitted delete is blocked +
recorded; an admin "hard" delete **still tombstones** (the record is never erased); self-delete and
re-delete honor the invariant; the pin clears when its target is tombstoned — the SC-009/SC-010 critical
path. **The tombstone primitive is proven and ready for US6 to reuse.**

---

## Phase 9: User Story 6 — Retention deletes chat on schedule by tombstoning it, server-side (Priority: P1) — V1 (server-authoritative retention, reuses the tombstone)

**Goal**: Each organization's configured retention policy governs how long a session's chat is kept; when
the period elapses the chat is **deleted on schedule** by the server — automatically, idempotently, without
anyone clicking; deletion **tombstones** each message (body + file reference cleared; row + metadata
retained); a safe default applies when no policy is configured; a legal hold suppresses deletion; clients
never decide retention.

**Independent Test** (spec): configure a short retention window (retention-policy seam mocked), post
messages, advance the schedule past the window, and confirm the messages are tombstoned (body + file
reference cleared) while their metadata and rows remain; confirm the deletion job is idempotent (re-running
does not double-delete or error); and confirm a tombstoned message still appears as "a message existed here,
now deleted" in history/export.

**Why after US7** (plan Phase 2 sequence): retention **reuses** the tombstone primitive US7 introduced — the
sweeper claims due rows and calls the **same** guarded `tombstone(...)`, so the invariant holds identically
for retention and moderation. This is the compliance spine (Articles IX/X/XIV); it is a `@nestjs/schedule`
`@Cron` modeled on 004's `SessionReconcileSweeper` (FOR UPDATE SKIP LOCKED, guarded `updateMany`). **CRITICAL
PATH (retention idempotency + tombstone-not-erase + legal-hold + missing-policy default — Article X).**

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T057 [P] [US6] Integration test `apps/api/test/us6-chat-retention-tombstone.spec.ts` (CRITICAL PATH, SC-008/SC-009, FR-016/FR-017/FR-018/FR-019) — the sweeper is **invoked directly** (no `@Cron` wait; `CHAT_RETENTION_SWEEP_ENABLED=false`): **US6-AS1 (tombstone on schedule)**: with a short window (the `RetentionPolicyPort` stub → `retainUntil` in the past for an ended meeting), posted messages get `retentionDueAt` set (meeting `endedAt` + window) and a sweep tombstones them (body+fileRef cleared, metadata + row retained), recording `chat.retention_deleted` (actor **SYSTEM**, policy applied in `newValue`) + a `chatDeleted` delta; **US6-AS2 (idempotent)**: a re-run / overlapping tick tombstones each message **exactly once** — the guarded `updateMany WHERE deletedAt IS NULL` matches zero on re-run, **no error, no double-tombstone, no resurrected content**; a missed tick is recoverable on the next run (the due rows are still claimed); **US6-AS3 (missing-policy safe default)**: with the **default** `RetentionPolicyPort` (no 014) the safe "meeting-end + `CHAT_RETENTION_DEFAULT_DAYS`" applies — chat is eventually swept, never retained indefinitely; **US6-AS6 (legal hold suppresses)**: with the stub reporting `legalHold:true` for a session, the sweep **does not** tombstone that session's messages (suppressed per Article IX); a moderation delete still tombstones a held message (the hold suppresses only *automatic* retention); **US6-AS4 (tombstoned shown as deleted)**: a swept message appears as deleted with metadata in `GET /chat` and (US8) export; **US6-AS5 (recorded)**: each retention deletion is recorded so the act is provable
- [X] T058 [P] [US6] Pure unit test `apps/api/test/chat-retention-due.spec.ts` (SC-008, FR-016/FR-017) — exercise the side-effect-free due-time computation `computeRetentionDueAt({ meetingEndedAt, retainUntil })` and the claim predicate (a message is due iff `state=ACTIVE` AND `retentionDueAt <= now` AND NOT `legalHold`): null `endedAt` (meeting live) → not due; `legalHold` → never due; `retainUntil` in the past → due — pins the bucketing rule so a long-running meeting's chat is not tombstoned prematurely (Edge Cases) and the missing-policy default is explicit, no DB

### Backend implementation for User Story 6

- [X] T059 [US6] Add retention-due maintenance to `apps/api/src/chat/chat.service.ts` (or a small `chat-retention.service.ts`): on meeting-end (consumed from the 004 lifecycle, or computed lazily during the sweep) compute `ChatMessage.retentionDueAt = meeting.endedAt + window` from the `RetentionPolicyPort` value and set/refresh `legalHold` from the port — the sweeper buckets by `retentionDueAt` (data-model.md R3); the value + the legal-hold flag come from the 014 seam (safe default when absent, FR-016) (depends on T018, T025)
- [X] T060 [US6] Create the retention sweeper `apps/api/src/chat/chat-retention.sweeper.ts` (`@nestjs/schedule` `@Cron`, modeled on 004's `SessionReconcileSweeper`, gated by `CHAT_RETENTION_SWEEP_ENABLED`): claim due `ChatMessage` rows (`state=ACTIVE AND retentionDueAt <= now AND legalHold=false`) with **FOR UPDATE SKIP LOCKED** in bounded batches, call the **shared** `ChatModerationService.tombstone(...)` (T054) with `deletionReason='RETENTION_EXPIRY'`, `deletedByType=SYSTEM` for each (the **same** guarded primitive → exactly-once, idempotent under re-run/overlap/missed-tick — Article X), record `chat.retention_deleted` (SYSTEM actor, policy applied), publish a `chatDeleted` delta per tombstoned message, and emit a per-run heartbeat Pino log (the 004 sweeper health pattern); honor the **legal-hold** suppression (the claim predicate excludes held rows, FR-019). Expose a directly-invocable method (`sweepDueMessages()`) so tests run it deterministically without waiting on a tick. Register the sweeper in `ChatModule` (depends on T054, T059)

> No API client regeneration for US6 — the retention sweeper has **no HTTP surface** (it is server-scheduled,
> Article X). Its only client-visible effect is the `chatDeleted` socket delta + the tombstoned rows in the
> existing `GET /chat`/export reads (no new operation).

**Checkpoint**: US6 — server-authoritative retention tombstones expired chat **exactly once** (the shared
guarded primitive, idempotent across re-run/overlap/missed-tick), with the safe default when no 014 policy,
legal-hold suppression honored, each deletion recorded as SYSTEM, and tombstoned messages shown as deleted —
the SC-008/SC-009 compliance spine (Articles IX/X/XIV). No frontend (it is server-scheduled; the room sees
the `chatDeleted` delta).

---

## Phase 10: User Story 8 — A compliance officer exports a session's chat as evidence (Priority: P2) — V1

**Goal**: A permitted compliance role (admin / read-only auditor / compliance officer) exports a session's
chat as a **compliance artifact** listing, for each message, the author, timestamp, scope (room |
announcement | private), and recipient scope — including tombstoned messages shown as deleted with metadata;
private messages are included for the compliance role **only** (with parties identified); the export is
recorded and composed for the evidence pack (009); a non-permitted participant cannot export.

**Independent Test** (spec): produce a session with room, announcement, and private messages (and at least
one tombstoned message), have a permitted role export the chat and confirm the artifact lists author/
timestamp/scope/recipient-scope for each message (tombstoned ones shown as deleted with metadata), confirm
the export action is recorded, and confirm a non-permitted participant cannot export.

**Why last in the V1 slice** (plan Phase 2 sequence): export depends on messaging + history + the tombstone
state all of US1–US7 produce; it is the only **`@OrgScoped` staff surface** (the compliance role, not a
participant token) and consumes the new `chat:export` permission (Foundational). **CRITICAL PATH (export
authorization default-deny + private-to-compliance-only — Articles IV/VI/XIV).**

### Tests for User Story 8 (write FIRST — must fail before implementation)

- [X] T061 [P] [US8] Integration test `apps/api/test/us8-chat-export.spec.ts` (CRITICAL PATH, SC-011, FR-022/FR-023) — seed a session with ROOM + ANNOUNCEMENT + PRIVATE messages and ≥1 tombstoned: **US8-AS1 (artifact shape)**: a compliance member (Owner/Admin/Auditor, holding `chat:export`) `GET /orgs/:orgId/session/:meetingId/chat/export` → 200 `ChatExportDto` listing each message's `author`, `createdAt`, `scope`, and `recipients` (recipient scope) + `messageCount`/`exportedByActor`/`exportedAt`/`correlationId`; **US8-AS2 (tombstoned shown deleted)**: tombstoned messages appear with `state: 'TOMBSTONED'`, `body: null`, `fileRef: null`, and the `deletion` metadata (reason/actor/time) — proving a message existed without exposing removed content; **US8-AS5 (private for compliance only)**: PRIVATE message **bodies** are included with parties identified for the compliance role (a complete record), enforced server-side — never exposed to ordinary participants; **US8-AS3 (recorded + evidence pack)**: `chat.exported` recorded (who/which session/scope/timestamp/correlation) and the artifact is the shape 009 composes into the evidence pack; **US8-AS4 (default-deny)**: a member **without** `chat:export` (e.g. PARTICIPANT/HOST role, or a plain member) → 403 `PERMISSION_DENIED` (the `@OrgScoped` RBAC guard) + an **`access.denied`** audit event recorded by that guard with the attempted `chat:export` permission (the feature-001/002 convention — the guard short-circuits before the handler, so there is **no** `chat.export_denied` event; assert the `access.denied` event carries actor/`attempted='chat:export'`/timestamp/correlationId); **export of all-tombstoned**: a session whose chat is entirely tombstoned exports a **non-empty** artifact (metadata rows) and does not error (Edge Cases); **US8-AS6 / tenant isolation**: a compliance role of org A exporting org B's session → 404 `NOT_FOUND` (the `TenantPrismaService` scope)
- [X] T062 [P] [US8] Frontend admin export spec `apps/admin/src/pages/sessions/chat-export.test.tsx` (or extend `apps/admin/src/pages/sessions/sessions.test.tsx`) (SC-011) — RTL + MSW from the OpenAPI contract: the session view shows a **compliance export** affordance gated to the export permission (hidden/disabled for a member lacking `chat:export`); activating it calls `GET /orgs/:orgId/session/:meetingId/chat/export` via the generated client and renders/downloads the artifact (author/timestamp/scope/recipient-scope per message; tombstoned shown as deleted); no live socket; the affordance is keyboard-operable and i18n'd

### Backend implementation for User Story 8

- [X] T063 [P] [US8] Add the export DTOs to `apps/api/src/chat/dto/chat.dto.ts` (extend): `ChatExportDto` (`meetingId`, `exportedByActor`, `exportedAt`, `correlationId`, `messageCount`, `messages: ChatExportMessageDto[]`) and `ChatExportMessageDto` (`id`, `scope`, `author`, `recipients` [present for PRIVATE], `createdAt`, `state`, `body: string|null`, `fileRef: string|null`, `deletion` [present when TOMBSTONED]) per contracts/chat-export.md, with explicit `@ApiProperty({ type })`; the `?format=json` query (default; csv may attach later)
- [X] T064 [US8] Create `apps/api/src/chat/chat-export.service.ts`: `exportSession({ orgId, meetingId, tenantPrisma })` — compose the artifact **on demand** from `ChatMessage` (+ `ChatMessageRecipient`) via the request-scoped `TenantPrismaService` (tenant isolation at the data-access layer — a session in another org is `NOT_FOUND`), list **every** message ordered by `createdAt` incl. tombstoned (shown as deleted with metadata, no body/fileRef), include PRIVATE bodies + parties (the compliance role is authorized — FR-023), record `chat.exported` (who/session/scope/correlation) **in-handler** (after the guard has passed), and return the `ChatExportDto` (no export blob persisted — R4). The **denial** path is handled entirely by the existing `@OrgScoped`+`@RequirePermission('chat:export')` guard: it throws 403 `PERMISSION_DENIED` and records the standard `access.denied` event **before** this service runs (the feature-001/002 convention; `PermissionsGuard` already emits `IdentityEvents.accessDenied` on every refusal — do **not** add a chat-specific denial event or a `ChatModerationEvent` row for the denial, since the handler never executes). The artifact is the shape 009 composes for the evidence pack (depends on T006, T013, T063)
- [X] T065 [US8] Create the compliance-export controller `apps/api/src/chat/chat-export.controller.ts` (`@OrgScoped` + `@RequirePermission('chat:export')`, the 004/005 staff-read shape — NOT `@Public()`) per contracts/chat-export.md: `GET /orgs/:orgId/session/:meetingId/chat/export` (200 `ChatExportDto`; 403 `PERMISSION_DENIED` recorded by the guard's standard `access.denied` event — **not** a chat-specific code; 404 `NOT_FOUND` for cross-org/no-chat) — the `@OrgScoped` guard binds the request-scoped `TenantPrismaService` and enforces the `chat:export` permission (the denial + its audit event are the guard's, requiring no controller code); wire `ChatExportService` into `ChatModule` (depends on T064)

### API client regeneration (after US8 backend)

- [X] T066 [US8] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T065)

**Checkpoint**: US8 — a compliance role exports a session's chat as an artifact (author/timestamp/scope/
recipient-scope per message, tombstoned shown as deleted, private included for the compliance role only),
the export recorded + composed for the evidence pack, a non-permitted export denied + recorded, all-tombstoned
non-empty, tenant-isolated — the SC-011 critical path. **The complete V1 backend.**

---

## Phase 11: Realtime — the five `/session` chat push events + the per-identity room (reuses the 004 gateway)

**Purpose**: Emit the five committed chat deltas on the **existing** 004 `/session` socket.io gateway
(push-only) and add the **per-identity socket room** join on the handshake so private delivery is a
server-side scope. The `SessionRealtimePort` methods shipped in Foundational (T015/T016) so the services
already publish through the port; this phase implements the gateway emitters + the handshake addition +
extends the web socket hook to invalidate the chat cache on each delta. No new namespace, no new
client→server message, no new authorization surface (the 004 handshake/room-join covers chat; the per-identity
room is the one addition).

**Why after the REST plane** (plan: "extend the `/session` gateway with the chat push events"): the gateway
re-emits committed REST deltas; it carries no mutations. Tests use the recording adapter (T016), so the suite
never opens a socket.

- [X] T067 [P] Extend the gateway `apps/api/src/media/media.gateway.ts` (the default `SessionRealtimePort` adapter): implement the five chat emitters per contracts/chat-realtime.md — `chatMessage`/`chatAnnouncement` → `chat:message`/`chat:announcement` to `session:<meetingId>`, `chatState` → `chat:state` to `session:<meetingId>`, `chatPrivate` → `chat:private` to the **sender's + recipients' identity rooms only** (`session:<meetingId>:id:<key>`), `chatDeleted` → `chat:deleted` to `session:<meetingId>` (ROOM/ANNOUNCEMENT) or the identity rooms (PRIVATE); **null-guard every emit** (`server` is undefined in unit tests that bind the recording adapter — the 004/005 pattern). **Handshake addition (006)**: on a resolved principal the socket also joins its **own identity room** `session:<meetingId>:id:<resolvedIdentityKey>` so it receives private frames addressed to it (chat-realtime.md "Handshake"); no chat mutation is accepted over the socket
- [X] T068 [P] Gateway chat-emit unit test `apps/api/test/chat-gateway.spec.ts` (SC-013) — against the gateway with a mocked `server`: assert `chatMessage`/`chatAnnouncement`/`chatState`/`chatDeleted` (room scope) emit to `session:<meetingId>`, `chatPrivate` emits **only** to the sender's + recipients' identity rooms (assert a non-party identity room receives nothing — the server-side private scope, SC-005), the per-identity room is joined on the handshake, and every emit is null-safe when `server` is undefined; the chat payloads are PII-minimal (display name + scope, never a private body to a non-party) (depends on T067)
- [X] T069 [P] Create the web chat socket integration in `apps/web/src/hooks/use-session-socket.ts` (extend): handle the five new chat push events (`chat:message`, `chat:announcement`, `chat:private`, `chat:state`, `chat:deleted`) by **invalidating the relevant TanStack Query cache** (the chat history + chat-state queries) so the room views refetch the authoritative `GET /session/:meetingId/chat` (the socket is a push hint; REST reconciles by message id — the 004/005 `use-session-socket` pattern); add chat socket fixtures to `apps/web/src/test/msw.ts` (or a sibling socket-fixtures util) so component tests stay on MSW + fixtures, no live socket
- [X] T070 [P] Web chat socket-hook component test `apps/web/src/pages/session/chat-socket.test.tsx` (or extend `session-socket.test.tsx`) (SC-013) — a simulated `chat:message`/`chat:announcement` delta triggers a cache invalidation/refetch so the message appears; a `chat:private` delta (to the viewer's identity) surfaces the private message in their panel only; a `chat:state` delta flips the pinned/policy state; a `chat:deleted` delta flips a message to "deleted"; disabling the socket falls back to the REST poll (reconcile-by-id, no duplicate/loss) — via fixtures, no live socket (depends on T069)

**Checkpoint**: the five chat push events ride the existing `/session` gateway (per-identity-room scoping for
private), the per-identity room is joined on the handshake, the web hook reconciles by cache-invalidation,
and the REST poll fallback is intact — server-authoritative chat state propagated to all entitled
participants (the SC-013 path), provable via fixtures with no live socket/SFU.

---

## Phase 12: Frontend — the chat panel (room/announcement/private tabs, pinned, canned/compliance, moderation) (US1–US7)

**Purpose**: The consolidated web room surface for the backend stories — the contextual chat panel with
room/announcement/private tabs by role, the compose with validation, the pinned area, the canned-message +
compliance-prompt affordances, the moderation-delete affordance, and the chat-control TanStack Query hooks.
This follows the plan's Phase 1 frontend mapping. Each surface is tagged by the story it serves; frontends
consume `@repo/api-client` only (Article XIX) and mock HTTP via MSW from the OpenAPI contract (Article XX);
the session socket is mocked at the hook boundary so no live socket runs.

- [X] T071 [US1] Create the chat-control hook `apps/web/src/hooks/use-chat.ts` (TanStack Query, control endpoints over `@repo/api-client` only): the history query (`GET /session/:meetingId/chat`) + the staff-config query (`GET /chat/staff`) + mutations for post/announce/private (`POST /chat/messages`,`/announcements`,`/private`), policy (`PUT /chat/policy`), pin/unpin (`POST`/`DELETE /chat/pin`), and moderation delete (`POST /chat/messages/:id/delete`); extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the `/session/.../chat*` operations (single mock layer) (depends on T028, T034, T040, T046, T051, T056)
- [X] T072 [US1] Create the chat panel `apps/web/src/pages/session/chat-panel.tsx` (the room slice + the tabbed shell extended by later stories): render the panel with a **room** tab, the message list (oldest→newest, attributed + timestamped, tombstoned shown as "deleted"), and a compose field that posts via `use-chat` and **validates empty/over-length** inline (FR-004); the panel is keyboard-operable; a `chat:message` socket delta (via `use-session-socket`) invalidates the history cache; mount the panel in the existing `apps/web/src/pages/session/room.tsx` (no new route — chat is in-room) (depends on T071)
- [X] T073 [P] [US2] Extend `apps/web/src/pages/session/chat-panel.tsx` with the **announcement** surface (server still authorizes): an **announcements** tab/area rendering ANNOUNCEMENT-scope messages visually distinct (a **non-color** cue — icon + text, WCAG 2.2 AA), an "Announce" compose affordance shown only when the server `canAnnounce` flag is true (a non-permitted role never sees it; the server re-checks on send and a `403 ANNOUNCE_NOT_PERMITTED` routes to an inline notice), and a host **policy** control (announce mode + the two private toggles) via `PUT /chat/policy` shown to hosts only (depends on T072)
- [X] T074 [P] [US3] Extend `apps/web/src/pages/session/chat-panel.tsx` with the **private** surface: a **private conversations** area showing only the conversations the caller is a party to (driven by the server-scoped history — never client filtering), a DM compose that offers recipient(s) only for **permitted pairs** (derived from policy + roles; the server is authoritative and a `403 PRIVATE_NOT_PERMITTED` routes to an inline notice), and the `chat:private` socket delta surfacing new private messages in the viewer's panel only (depends on T072)
- [X] T075 [P] [US4] Extend `apps/web/src/pages/session/chat-panel.tsx` with the **pinned area + canned/compliance** affordances (host/staff): a **pinned** region rendering the room's `pinnedMessageId` prominently with host **pin/unpin** controls (`POST`/`DELETE /chat/pin`); a **canned messages** + **compliance prompts** picker (from `GET /chat/staff`) that one-click sends the chosen content via the post/announce mutation (empty sets render nothing — safe default); the pin change arrives via the `chat:state` socket delta; controls are keyboard-operable (depends on T072)
- [X] T076 [P] [US7] Extend `apps/web/src/pages/session/chat-panel.tsx` with the **moderation-delete** affordance: a **delete** control on a message shown to permitted roles (host/assistant/admin; the author on their own per policy — RBAC/host-check hides it for others, the server re-checks and a `403 DELETE_NOT_PERMITTED` routes to a notice), which calls `POST /chat/messages/:id/delete` and the message flips to **deleted** (tombstoned view — body cleared, "deleted" label) consistently via the `chat:deleted` socket delta (depends on T072)
- [X] T077 [US1] Wire all US1–US7 chat i18n keys into `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` under a `session.chat.*` namespace (room/announcement/private tab labels, compose placeholder + validation errors, "deleted" label, pinned-area + pin/unpin, canned/compliance picker, announce/DM/delete affordances + their error notices, non-color scope cues) — **no hardcoded strings** (cross-cutting, FR-029); participant-facing labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, niche-aware relabel deferred to the 011 template/i18n seam (depends on T072, T073, T074, T075, T076)
- [X] T078 [P] [US1] Create the chat a11y spec `apps/web/src/pages/session/chat-a11y.test.tsx` (SC-015, FR-030) — RTL + MSW: the message list + every chat control is **keyboard-operable**; new messages/announcements are surfaced to assistive technology via an **ARIA live region**; message scope (room/announcement/private) carries a **non-color cue** (icon + text, not color alone); focus is managed so a screen-reader user can read + compose; en+hi strings resolve (no hardcoded literals) (depends on T077)
- [X] T079 [P] [US1] Extend the chat-panel component spec `apps/web/src/pages/session/chat-panel.test.tsx` to cover the US2/US3/US4/US7 surfaces (RTL + MSW + mocked session socket): the announcement tab + `canAnnounce`-gated affordance + host policy control call the generated client; the private area shows only the caller's conversations + the DM compose offers permitted pairs; the pinned area + pin/unpin + canned/compliance picker call the client (empty sets render nothing); the moderation-delete affordance flips a message to deleted; a tombstoned message shows as "deleted"; all over the generated client + MSW, accessible + i18n'd (depends on T077)

**Checkpoint**: the web room presents the full chat surface — contextual room/announcement/private tabs by
role, compose with validation, pinned area, canned/compliance picker, and moderation delete — all over the
generated client + MSW + mocked socket, accessible and i18n'd (the SC-005/SC-015 paths).

---

## Phase 13: Admin — the compliance export affordance (read-only staff surface, US8)

**Purpose**: Surface the compliance **chat export** affordance on the admin session view (read-only), gated
to the `chat:export` permission, from the `@OrgScoped` export endpoint. The 004/005 admin staff-view
pattern; no new write surface.

- [X] T080 [US8] Create the admin chat-export hook `apps/admin/src/hooks/use-chat-export.ts` (TanStack Query over `@repo/api-client`): a query/mutation calling `GET /orgs/:orgId/session/:meetingId/chat/export` (org-scoped) returning the `ChatExportDto`; add the export operation handlers to the admin MSW layer; the affordance is shown only when the member holds `chat:export` (Owner/Admin/Auditor — the server re-checks and a `403 PERMISSION_DENIED` is surfaced as "not permitted") (depends on T066)
- [X] T081 [US8] Extend the admin session view `apps/admin/src/pages/sessions/index.tsx` (read-only) with the **compliance export** affordance per contracts/chat-export.md: gated to `chat:export` (hidden for members lacking it), it invokes `use-chat-export` and renders/downloads the artifact (author/timestamp/scope/recipient-scope per message; tombstoned shown as deleted); add the export i18n keys to `apps/admin/src/locales/en.ts` + `apps/admin/src/locales/hi.ts` (no hardcoded strings); keyboard-operable (depends on T080)

**Checkpoint**: an admin/auditor can export a session's chat as a compliance artifact (read-only,
tenant-isolated, permission-gated) from the staff session view — the SC-011 admin surface.

---

## Phase 14: Polish & Cross-Cutting Concerns

**Purpose**: The cross-cutting tenant-isolation + audit-coverage + template-seam suites, the i18n/a11y
completeness pass, the FR-031 extensibility assertion, the deferred-dependency closure note, the quickstart
walkthrough, and the final full gate.

- [X] T082 [P] Chat tenant-isolation suite `apps/api/test/chat-tenant-isolation.spec.ts` (CRITICAL PATH, SC-014, FR-025) — two orgs seeded; every chat surface (room post, history read, announcement, policy, private send, pin/unpin, staff-config, moderation delete, retention sweep, and the `@OrgScoped` export) returns 403/404/empty/refused for foreign resources — cross-tenant ids indistinguishable from nonexistent across all five new tenant-owned models; a HOST/auditor cannot read/post/moderate/export another org's meeting; a **non-party** private retrieval returns only the caller's own party rows (never another party's conversation); no chat state / message / record of one org/meeting is visible or actionable by another on any surface or on the wire (the per-identity socket scoping)
- [X] T083 [P] Chat audit-coverage + append-only suite `apps/api/test/chat-audit-coverage.spec.ts` (CRITICAL PATH, SC-012, FR-026/FR-027) — exercise every trust-relevant chat action and assert each emits through the **existing** `AuditRecorder`/`AuditPort` with **actor-or-system, target (room/message/participant), action, before/after where applicable, timestamp, and a correlation id**: `chat.announcement`/`chat.announce_denied`, `chat.private_message`/`chat.private_denied` (scope + parties, **never body**), `chat.policy_changed`, `chat.pinned`/`chat.unpinned`, `chat.message_deleted`/`chat.delete_denied`, `chat.retention_deleted` (SYSTEM), and `chat.exported` (the export **success**); assert a **refused export** emits the RBAC guard's standard **`access.denied`** event (attempted `chat:export`, the feature-001/002 convention) and **not** a chat-specific `*_denied` code (there is no `chat.export_denied` action); assert an **ordinary room message being posted emits NO audit event** (history, not audit — assert the trail is unchanged by a room post, FR-027); assert no audit payload contains a token/secret or a **private message body**; assert there is **no application path** to update or delete a `chat.*` `AuditEvent` (append-only; storage hardening is 009) and that the `ChatModerationEvent` rows are likewise written with no destructive-edit path; structure the suite around `CHAT_ACTIONS` so a future gap surfaces
- [X] T084 [P] Chat template-seam test `apps/api/test/chat-template-seam.spec.ts` (SC-006, FR-007/FR-015) — bind a `TemplateChatPolicyPort` stub returning a non-default config (e.g. `HOST_AND_ASSISTANT` announce + a canned set + a compliance-prompt set, simulating a vertical template) and assert the room's initial `announceMode` matches it on first chat action and `GET /chat/staff` surfaces the sets; with the **default** `DefaultChatPolicyAdapter` the safe `HOST_ONLY` + empty sets apply; a host's later explicit `PUT /chat/policy` **overrides** the template default and is recorded (`chat.policy_changed`) — the seam is consumed with a safe default and replaced, not rebuilt, when 011/012 land
- [X] T085 [P] Chat audit-catalog completeness test `apps/api/test/chat-audit-catalog.spec.ts` (SC-012) — assert every action string in `CHAT_ACTIONS` (`packages/shared/src/audit.ts`) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/chat-events.ts`) and is in the recorder's `KNOWN_ACTIONS` allowlist (T014), and that `chat.message` is **deliberately absent** (an ordinary room message is history, FR-027) — guaranteeing SC-012 has no silent gaps and no accidental over-auditing as the feature grows (depends on T013 + all backend phases)
- [X] T086 [P] Assisted-moderation extensibility (FR-031 / SC-016) assertion test `apps/api/test/chat-extensibility.spec.ts` — assert the message + moderation/record model accommodates a future **assisted-moderation** layer (profanity/PII detection, auto-redaction) **without reshaping**: the `ChatModerationEventType`/`ChatDeletionReason` enums are open (a future automated actor is just a new `actorType`/reason — additive), the tombstone primitive already carries `deletedByType`/`deletionReason` so an automated deletion is a new reason value, and **no automated moderation behavior/affordance exists at MVP/V1** (no auto-moderation event type is emitted, no detection endpoint exists, moderation is manual) — the design-review proof that the seam is present and unused (no partial auto-moderation surface ships, FR-021/SC-016); also assert **no message-edit endpoint exists** (a correction is a new message; removal is tombstoned — C9/FR-004)
- [X] T087 [P] i18n completeness pass: every new chat string resolves from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; cross-cutting, FR-029); participant-facing labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, with niche-aware relabel deferred to the 011 template/i18n seam; the chat model (scope enum, announce-mode enum, deletion-reason enum) stays invariant across verticals (relabel = i18n only)
- [X] T088 [P] WCAG 2.2 AA review + fixes on the chat surfaces — `apps/web/src/pages/session/chat-panel.tsx` (room/announcement/private tabs, compose, pinned area + pin/unpin, canned/compliance picker, announce/DM/delete affordances) + `apps/admin/src/pages/sessions/index.tsx` (export affordance): labels, **keyboard-operability of every chat control**, focus management so new messages/announcements are **announced to assistive technology** (ARIA live region), message scope (room/announcement/private) carries a **non-color cue** (icon + text, not color alone), contrast, and keyboard-only completion (FR-030, SC-015, cross-cutting)
- [X] T089 Verify the deferred-dependency seams are recorded and testable: add/confirm focused notes/tests that the `TemplateChatPolicyPort` (011/012, host-only + empty-sets default — proven by T084), the `RetentionPolicyPort` (014, meeting-end + org-window default + legal-hold — proven by T057/T058), the `FileLinkPort` (010, reference-renders-no-access default — proven by T047/T048), the `AuditRecorder` (009, events through the existing interface — proven by T083), and the `ChatMessage`/`ChatModerationEvent` timeline-feed (013, the data shape carried, no view built here) are consumed via ports/seams with safe defaults and **replaced, not rebuilt**, when their owning feature lands (plan "Deferred dependencies"); and that this feature **OWNS** in-meeting chat (no earlier-feature stub is replaced — all seams are forward dependencies) (depends on T017, T018, T019, T013)
- [X] T090 Final client regeneration + drift check: `pnpm --filter @repo/api openapi:emit` → `pnpm --filter @repo/api-client generate`; commit the final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify the web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on all backend phases)
- [X] T091 DEFERRED (manual, not CI-automatable in the autonomous run): the `specs/006-chat/quickstart.md` §6 realtime smoke (two browser sessions joined to the same live room → post a room message, host announcement, refused participant↔participant DM, pin, moderation delete visible in both) and the retention §6 observation require a human observing two live clients with a running SFU + socket. The equivalent **contract** behavior is fully covered automatically: room chat + history by `us1-chat-room-history`/`chat-history-fallback`, announcements + default-deny by `us2-chat-announcements`, private matrix by `us3-chat-private-matrix`, pin/canned/compliance by `us4-chat-pin-canned`, file links by `us5-chat-file-link`, moderation tombstone by `us7-chat-moderation`/`chat-tombstone-invariant`, retention by `us6-chat-retention-tombstone`, export by `us8-chat-export`, propagation by the chat socket fixture test (T070), and audit by `chat-audit-coverage`. The history read + post were exercised against the dev stack with `SESSION_REALTIME_ENABLED=false` during the integration run
- [X] T092 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks). STATUS: ALL FOUR GATES GREEN. typecheck ✓ (6/6 projects), lint ✓ (6/6, no any/console.log), build ✓ (6/6; web+admin vite prod builds OK — only advisory chunk-size warnings), **test ✓ (full `pnpm -r test`)**: packages/shared 37, packages/database 30, packages/api-client 1, apps/web 129, apps/admin 43, and **apps/api 482 tests across 115 files** — every feature-001…006 suite incl. all 13 feature-006 integration suites (us1-chat-room-history, us2-chat-announcements, us3-chat-private-matrix, us4-chat-pin-canned, us5-chat-file-link, us6-chat-retention-tombstone, us7-chat-moderation, us8-chat-export, chat-tenant-isolation, chat-audit-coverage, chat-template-seam, chat-tombstone-invariant, chat-history-fallback).
  FIX-ROUND 2026-06-12: The earlier "test gate not completable / environmental DB outage" conclusion was INCORRECT. The Docker dev DB (port 5434) was indeed down, but the gate was completable by standing up a disposable, isolated PostgreSQL-18 cluster (the already-installed `D:\dev\postgres\bin` binaries) in a project-local scratch dir `.tmp-pg/` on the expected port 5434 with the `videomeet`/`videomeet`/`videomeet` role+db — touching NO system service and NO `pg_hba.conf`. `prisma migrate deploy` applied all 7 migrations against this fresh DB (independently re-proving T005's fresh-DB build-order requirement: the chat migration sorts after 005's MediaSession and all FKs resolve). Running the suites then surfaced **TWO REAL DEFECTS the prior review never saw** (its env died at signup before any chat code executed): (1) **us7 — missing audit coverage**: `ChatControlService.clearPinIfTargeted` (invoked when a *pinned* message is tombstoned) wrote a `ChatModerationEvent` but never emitted the `chat.unpinned` audit event its own JSDoc promised — an Article XIV gap (clearing a pin is a trust-relevant state change). FIXED: it now records `ChatEvents.unpinned` in the same transaction; the call site passes the resolved `MediaActor`. (2) **us1 — test-isolation defect**: the "an ordinary room post is NOT audited" assertion filtered `findAuditEvents` by `action: 'chat.announcement'` only (no org scope), so announcement events from sibling suites sharing the sequential dev DB leaked into the count. FIXED: the assertion is now scoped to the test's own `organizationId`. (3) **test-determinism defect (Article X, harness-wide)**: the full `pnpm -r test` was intermittently RED (`Worker exited unexpectedly` / "1 unhandled error", ~1 run in 3; reproduced 3 back-to-back as pass / FAIL / —). ROOT CAUSE: `apps/api/src/app.module.ts` mounts `ScheduleModule.forRoot()` UNCONDITIONALLY, so all **7** `@Cron` sweepers across features 001-006 (invitation-expiry, lobby-idle, materialization, session, reminder, session-reconcile, **chat-retention**) run in the test harness; the EVERY_MINUTE ones fire 3-4× during the ~3.7-min API run against the single shared sequential dev DB, and a sweep transaction in flight when a suite's `afterAll` closes the app/pg-pool rejects as an unhandled rejection that crashes the vitest worker. Feature 006 ADDED the 7th EVERY_MINUTE sweeper, raising the collision rate, but the latency is pre-existing in 001-005. FIXED at the harness level: `app.module.ts` now skips `ScheduleModule.forRoot()` when `NODE_ENV==='test'` (`...(process.env['NODE_ENV']==='test' ? [] : [ScheduleModule.forRoot()])`) — every sweeper is covered by DIRECT invocation in its spec (e.g. `lobby-idle-sweep`, `us6-chat-retention-tombstone` call `.sweep()`/`sweepDueMessages()`), so no coverage changes; also `apps/api/test/setup.ts` now sets `CHAT_RETENTION_SWEEP_ENABLED='false'` (belt-and-suspenders, matching lines 29/78). Validated by repeated green full `pnpm -r test` runs (apps/api 115 files / 482 tests, zero unhandled errors). All four fixes verified green individually and in the full repo-wide run.

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (env example) / T002 (env loader) can start immediately; T002
  should land before any service reads `CHAT_MESSAGE_MAX_CHARS`/`CHAT_RETENTION_DEFAULT_DAYS`/
  `CHAT_RETENTION_SWEEP_ENABLED`.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T003 → T004 → T005 (schema + migration, **after 005**) → T006 → T007 (tenant registration + test);
  T008 → T009 → T010 → T011 (shared catalog + RBAC permission + tests); T012, T013 (error codes / chat audit
  constructors — both [P]) → T014 (the runtime recorder allowlist — sequential, edits the single recorder
  file, must land before any chat audit event is emitted); T015 → T016 (realtime port + no-op/recording
  adapter), T017, T018, T019 (cross-feature ports) — T015/T017/T018/T019 independent, all [P].
- **US1 (Phase 3)**: after Foundational. **First story (chat spine)** — room post + authoritative history +
  the lazy `ChatChannel`/`ChatPolicy` + the audit-vs-history split + the `chat.mappers` projection. Everything
  else reuses its service, rows, mappers, and ports.
- **US2 (Phase 4)**: after US1 (announcements reuse the message-post path + the policy state; default-deny on
  who may announce). Critical-path SC-003. Lands the `PUT /chat/policy` endpoint US3 extends.
- **US3 (Phase 5)**: after US2 (private matrix layered on the room channel + the policy toggles; the
  per-identity room is the realtime addition). Critical-path SC-004/SC-005.
- **US4 (Phase 6)**: after US3 (pin + canned/compliance reuse the `ChatPolicy` pin field + the message-post
  path + the template seam). V1.
- **US5 (Phase 7)**: after US4 (file links wire the `FileLinkPort` access resolution onto the `fileRef`
  column US1 already persists). V1.
- **US7 (Phase 8)**: after US5 — **before US6** (moderation delete introduces the **tombstone primitive** the
  retention sweeper reuses; the deletion-vs-audit invariant is proven here first). Critical-path SC-009/SC-010.
- **US6 (Phase 9)**: after US7 (the sweeper composes the proven tombstone primitive; idempotency +
  legal-hold + missing-policy default). Critical-path SC-008. **No HTTP surface** (server-scheduled,
  Article X) — no client regen.
- **US8 (Phase 10)**: after US1–US7 (export depends on messaging + history + tombstone state; the only
  `@OrgScoped` staff surface; consumes the `chat:export` permission). Critical-path SC-011.
- **Realtime (Phase 11)**: after the user-story REST plane (the gateway re-emits committed REST deltas; it
  carries no mutations). The five `SessionRealtimePort` methods shipped in Foundational so services already
  publish through them; this phase adds the gateway emitters + the per-identity-room handshake + the web
  socket-hook handling.
- **Frontend (Phase 12)**: after the V1 backend + client regen (consolidated chat panel for US1–US7 so the
  tabs + compose + pinned + canned/compliance + moderation ship coherently; the plan's frontend mapping).
  Each surface tagged by its story.
- **Admin (Phase 13)**: after US8 client regen (read-only compliance export affordance).
- **Polish (Phase 14)**: after all desired stories + realtime + frontend; T092 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration →
frontend (consolidated in Phase 12, tagged by story). Backend always precedes client regeneration; client
regeneration always precedes the frontend that consumes the new operations (binding rule, Articles XI/XIX).
The pure resolver tests (T036 private-matrix, T048 file-link port, T058 retention-due) are unit tests with no
HTTP and no client dependency. **US6 (retention) carries no client-regen step** (no HTTP surface — the
sweeper is server-scheduled; its only client-visible effect is the `chat:deleted` socket delta + tombstoned
rows in the existing reads). The socket `/session` channel is push-only and **not** part of the OpenAPI
contract (chat-realtime.md) — it never gates client regeneration.

### Critical path (plan Constitution Check XV + quickstart §7)

Foundational (T003–T019) → recorder allowlist (T014) → room post + history + audit-vs-history split (T025) →
private-matrix default-deny + non-party isolation + client bypass (T035, T036) → tombstone primitive +
tombstone-not-erase incl. admin hard delete (T052, T053, T054) → retention idempotency + legal-hold +
missing-policy default (T057, T058, T060) → export authorization + private-to-compliance-only (T061) → audit
coverage + append-only (T083) → tenant isolation (T082). These carry required tests and **must never be
deferred**. The five headline critical paths are **(a)** the private-message matrix default-deny
(T035/T036/T038), **(b)** the tombstone-not-erase invariant across retention + moderation incl. admin hard
delete (T052/T053/T054/T057/T060), **(c)** retention idempotency (T057/T058/T060), **(d)** export
authorization + privacy (T061/T065), and **(e)** audit coverage + append-only (T083/T085).

---

## Parallel Examples

```text
# Phase 2, after T005 (migration) + T010 (shared barrel) land — independent foundational tracks:
Track A: T006 → T007                 (tenant registration + test, packages/database)
Track B: T009 → T011                 (RBAC chat:export permission + matrix test, packages/shared)
Track C: T012, T013 → T014           (error codes / chat audit constructors; T014 widens the runtime
                                      recorder allowlist after T013, sequential)
Track D: T015 → T016, T017, T018, T019 (realtime port + no-op/recording adapter; template/retention/file-link ports)

# Phase 3 (US1): the integration suites + the frontend spec in parallel, before implementation:
T020 us1-chat-room-history | T021 chat-history-fallback | T022 chat-panel.test.tsx

# Phase 5 (US3): the matrix suite + the pure resolver unit test in parallel before/with implementation:
T035 us3-chat-private-matrix | T036 chat-private-matrix-resolution

# Phase 8 (US7): the moderation suite + the isolated tombstone-invariant suite in parallel:
T052 us7-chat-moderation | T053 chat-tombstone-invariant

# Phase 9 (US6): the retention suite + the pure due-time unit test in parallel:
T057 us6-chat-retention-tombstone | T058 chat-retention-due

# Phase 12 frontend: the per-story panel extensions in parallel after T072 (the panel shell) lands:
T073 announcement (US2) | T074 private (US3) | T075 pinned+canned (US4) | T076 moderation (US7)

# Phase 14: the cross-cutting suites in parallel:
T082 tenant-isolation | T083 audit-coverage | T084 template-seam | T085 audit-catalog | T086 extensibility

# Story-level parallelism after the MVP slice (US1+US2) completes (if capacity allows):
Developer A: Phase 5 (US3) | Developer B: Phase 6 (US4) → Phase 7 (US5) | Developer C: Phase 11 (realtime)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): the env vars, the additive schema + migration (**after 005**) + tenant
   registration, the shared `CHAT_ACTIONS` catalog + the `chat:export` permission, the error codes + chat
   audit constructors + the recorder allowlist, the five `SessionRealtimePort` chat methods, and the
   template-policy + retention + file-link ports with safe defaults — nothing downstream works without it.
2. **Chat spine + broadcast = US1 → US2** (Phases 3–4): the authorized room post + authoritative history with
   the audit-vs-history split (US1), then host announcements with default-deny + the template announce
   default (US2, the SC-003 critical path). Stop, run the SC-001/SC-002/SC-003 suites, validate. **This is
   the demoable MVP backend** ("the room can chat; the host can broadcast; only the right person can").
3. **Confidential coordination = US3** (Phase 5): the private-message role-pair matrix enforced server-side
   (default-deny, participant↔participant off, host-governed pairs per policy), delivered only to the parties
   via per-identity rooms, a forbidden send blocked + recorded incl. client bypass, non-party isolation (the
   SC-004/SC-005 critical path).
4. **Productivity + references = US4 → US5** (Phases 6–7): host pin (LWW, recorded) + one-click
   canned/compliance from the template/consent seam (US4, SC-006), then file-link references resolved through
   the `FileLinkPort` seam with the tombstone-clears-`fileRef` rule (US5, SC-007).
5. **The compliance spine = US7 → US6 → US8** (Phases 8–10): manual moderation delete that introduces the
   **tombstone primitive** with the tombstone-not-erase invariant incl. admin hard delete (US7, SC-009/SC-010),
   then server-authoritative retention that **reuses** the primitive — idempotent, legal-hold-aware,
   missing-policy-safe (US6, SC-008, Article X), then the compliance export gated to a compliance role with
   private-to-compliance-only + the evidence-pack seam (US8, SC-011). **This completes the V1 backend and the
   compliance guarantees.**
6. **Realtime + frontend + admin** (Phases 11–13): the five `/session` chat push events + the per-identity
   room on the existing gateway (push-only; tests use the recording adapter — no live socket), then the
   consolidated web chat panel (room/announcement/private tabs, compose, pinned, canned/compliance,
   moderation — over the generated client + MSW + mocked socket), then the admin compliance-export affordance.
7. **Polish** (Phase 14): the tenant-isolation + audit-coverage + template-seam + audit-catalog +
   extensibility suites, the i18n/a11y pass, the deferred-dependency closure, and the final full gate (T092).
8. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T092 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams):
**persistent cross-meeting messaging** (a standing inbox outside sessions — out of scope; chat is in-meeting);
**assisted/automated moderation** (profanity/PII detection, auto-redaction, sentiment, banned-word lists —
V2; the record model is *designed to accommodate* it via the open `ChatModerationEventType`/`ChatDeletionReason`
+ the `deletedByType`/`deletionReason` columns, FR-031/SC-016 — proven by T086; **no auto-moderation behavior
ships**); **reactions, threads/replies, typing indicators, read receipts, message editing, rich media/embeds**
(out of scope — chat is plain text + file-reference links + the structured announcement/pin/canned/compliance
affordances; **editing is excluded** so history stays append-friendly — a correction is a new message, removal
is tombstoned); **per-breakout chat scoping** (until feature 007 — chat operates in the main room at MVP,
recorded against the room in which it occurs). Cross-feature **seams** consumed with safe defaults and replaced
(not rebuilt) when their owning feature lands: **011/012** per-vertical announce/private default +
canned/compliance content via `TemplateChatPolicyPort` (host-only + empty-sets default; consent **acceptance**
is 012's, this feature surfaces/records the prompt only); **014** retention value + legal hold via
`RetentionPolicyPort` (meeting-end + org-window default); **010** file access via `FileLinkPort`
(reference-renders-no-access default); **009** audit backbone (events through the existing `AuditRecorder` — the
recorded Article XIV exception from 001 — + the export artifact composed for 009's evidence pack); **013**
session timeline (the `ChatMessage`/`ChatModerationEvent` rows carry the data; no timeline view built here).

This feature **OWNS** in-meeting chat (the first feature to do so) — **no earlier-feature stub is replaced**:
every dependency above is a forward (later-feature-owned) dependency consumed with a safe default, and chat
continues to emit through the **existing** 001 `AuditRecorder` port (the recorded Article XIV exception) rather
than building 009's hash-chained store. It is a **NEW `ChatModule`** (a 004 **sibling**, NOT an extension of
`MediaModule`) that **REUSES** feature 004's `/session` socket.io gateway (extended with five chat events + a
per-identity room), `SessionRealtimePort`, `AuditRecorder`, the public token-in-handler pattern, the
`@OrgScoped`/`TenantPrismaService` pattern, the `MediaSession`/`ParticipantMediaState` roster, and the
`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweeper shape — rather than duplicating any of it.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (post room message → delivered real-time, attributed + timestamped, in history) | T020, T022 |
| US1-AS2 (open chat / join / reconnect → retrieve history authoritatively) | T020, T021 |
| US1-AS3 (posting does not affect audio/video or room controls) | T021 (media plane unchanged), T022 |
| US1-AS4 (live channel down → history still authoritative; reconnect no dup/loss) | T021 |
| US1-AS5 (guest author attributed to resolved guest identity) | T020 |
| US1-AS6 (empty/over-length rejected, nothing posted or recorded) | T020, T022 |
| US2-AS1 (host announcement reaches all, visually distinct) | T029, T073 |
| US2-AS2 (announcement recorded: host, scope, timestamp, correlation) | T029, T083 |
| US2-AS3 (non-permitted announce blocked + recorded denied, no broadcast) | T029 |
| US2-AS4 (announcement in history with marking for a later joiner) | T029 |
| US2-AS5 (template announce default applied; host-only when none; policy change governs + recorded) | T029, T084 |
| US3-AS1 (host↔assistant private delivered to parties only + recorded scope/parties) | T035, T036 |
| US3-AS2 (host-governed pair per policy; blocked + recorded when policy disallows) | T035, T036 |
| US3-AS3 (participant↔participant denied by default + recorded; client bypass refused) | T035, T036 |
| US3-AS4 (non-party never sees the private conversation — server-side scope) | T035, T082 |
| US3-AS5 (mid-session policy change governs subsequent sends + recorded) | T035 |
| US3-AS6 (private to a recipient who left stays scoped; retrievable on rejoin) | T035 |
| US4-AS1 (pin → prominently visible until changed; recorded actor/target/timestamp) | T041, T075 |
| US4-AS2 (unpin/replace → prior cleared/replaced + recorded) | T041, T075 |
| US4-AS3 (canned message sent with one action, posts as recorded message) | T041, T075 |
| US4-AS4 (compliance prompt delivered + recorded with seam content; consent is 012's) | T041, T084 |
| US4-AS5 (no template set → safe defaults, no error; pinning available to host) | T041, T084 |
| US4-AS6 (pinned message tombstoned → pin cleared sensibly + recorded) | T041, T052 |
| US5-AS1 (file-link message delivered + recorded with reference only, no content) | T047, T048 |
| US5-AS2 (recipient with access can reach the file via 010 seam) | T047 |
| US5-AS3 (recipient without access not exposed; chat link grants nothing) | T047, T048 |
| US5-AS4 (tombstoned message clears the file reference with the body) | T047, T052 |
| US5-AS5 (010 seam not available → reference renders safely, no access) | T047, T048 |
| US6-AS1 (retention tombstones on schedule; body+fileRef cleared, metadata retained) | T057, T058 |
| US6-AS2 (idempotent across re-run/missed/overlapping tick; exactly once) | T057, T060 |
| US6-AS3 (no policy → safe default; eventually deleted, never indefinite) | T057, T058 |
| US6-AS4 (tombstoned shown as deleted with metadata in history/export) | T057, T061 |
| US6-AS5 (retention deletion recorded; act provable) | T057, T083 |
| US6-AS6 (legal-hold override suppresses retention deletion) | T057, T058 |
| US7-AS1 (permitted delete → tombstoned, removed from live view, metadata retained) | T052, T053 |
| US7-AS2 (deletion recorded: moderator, target, timestamp, reason, correlation) | T052, T083 |
| US7-AS3 (non-permitted delete blocked + recorded; message unchanged) | T052 |
| US7-AS4 (admin hard delete STILL tombstones; audit proof never erased) | T052, T053 |
| US7-AS5 (deleted shows as deleted consistently for all viewers on refetch) | T052, T079 |
| US7-AS6 (self-delete tombstoned + recorded the same way; no bypass) | T052 |
| US8-AS1 (compliance export lists author/timestamp/scope/recipient-scope per message) | T061, T062 |
| US8-AS2 (tombstoned shown as deleted with metadata, no body/file content) | T061 |
| US8-AS3 (export recorded + composed for the evidence pack) | T061, T083 |
| US8-AS4 (non-permitted export denied + recorded — default-deny) | T061 |
| US8-AS5 (private included for the compliance role only, parties identified, server-side) | T061 |
| US8-AS6 (tenant isolation — only that org's session chat) | T061, T082 |
| SC-001 (room delivery + history, incl. guest author) | T020, T021, T022 |
| SC-002 (server-authoritative history; fallback no dup/loss on reconnect) | T021, T070 |
| SC-003 (announcement reaches all + recorded; non-permitted blocked + recorded) | T029 |
| SC-004 (private matrix 100%; client bypass refused; non-party check) | T035, T036 |
| SC-005 (non-party never sees a private conversation; contextual panels scoped) | T035, T074, T082 |
| SC-006 (pin/unpin recorded; canned/compliance one-action; safe defaults) | T041, T084 |
| SC-007 (file reference only, access via seam, cleared on tombstone) | T047, T048 |
| SC-008 (retention tombstones exactly once, idempotent, safe default, legal-hold, recorded) | T057, T058, T060 |
| SC-009 (tombstone-not-erase across retention + moderation incl. admin hard delete) | T052, T053, T057 |
| SC-010 (moderation recorded; non-permitted blocked + recorded; no auto-moderation) | T052, T086 |
| SC-011 (export artifact; tombstoned shown deleted; private-for-compliance; non-permitted denied) | T061, T062 |
| SC-012 (all trust actions audited w/ fields; ordinary message NOT audited; append-only) | T083, T085 |
| SC-013 / FR-028 (chat-control state propagated authoritatively; no contradictory state; LWW/idempotent) | T032, T043, T068, T070 |
| SC-014 (zero cross-org/cross-meeting exposure across every chat surface) | T082 |
| SC-015 (accessible + i18n: keyboard, live region, non-color scope cue, en+hi) | T078, T079, T087, T088 |
| SC-016 (no persistent inbox, no auto-moderation; model accommodates assisted layer) | T086 |
| FR-027 (ordinary room message is history, NOT audit — audit-vs-history split) | T020, T083, T085 |
| FR-031 (model accommodates assisted moderation without reshape; no edit endpoint) | T086 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry no story label (per the checklist format), except the consolidated
  frontend tasks which are tagged by the story whose surface they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail
  before implementation (Article XV). The five highest-coverage **critical paths** carry negatives: the
  private-message matrix default-deny (forbidden send blocked + recorded with nothing delivered, client
  bypass refused, non-party isolation), the tombstone-not-erase invariant across retention + moderation (incl.
  admin hard delete — body cleared, row+record never erased), retention idempotency (exactly-once,
  re-run/missed/overlapping tick, legal-hold suppression, missing-policy default), export authorization
  (default-deny + private-to-compliance-only), and audit coverage + append-only (every trust action recorded
  incl. denials, ordinary message NOT audited, records immutable); plus tenant isolation.
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends
  consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles
  XIX/XX). The socket `/session` channel is push-only and NOT in the OpenAPI contract (chat-realtime.md) — it
  never gates client regeneration; the web socket hook reuses the generated DTO types and reconciles by
  cache-invalidation. **US6 (retention) has no HTTP surface** (server-scheduled, Article X) and carries no
  client-regen step.
- This feature is a **NEW `ChatModule`** (a 004 **sibling** under `apps/api/src/chat/`, NOT an extension of
  `MediaModule` — unlike 005, because chat is a distinct concern with its own retention sweeper + export
  surface): it **REUSES** the 004 `/session` gateway (`MediaGateway`, extended with five chat push events + a
  per-identity room join on the handshake), `SessionRealtimePort` (+5 chat methods), `AuditRecorder`, the
  public token-in-handler pattern, the `@OrgScoped`/`TenantPrismaService` pattern, the
  `MediaSession`/`ParticipantMediaState` roster + resolved-identity context, and the `@nestjs/schedule` +
  `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape — rather than duplicating any of it.
- The **tombstone primitive** (the guarded `updateMany WHERE deletedAt IS NULL` that clears body+fileRef and
  **never deletes the row**) is introduced by US7's moderation delete (T054) and **reused** by US6's retention
  sweeper (T060) — one tested primitive, two callers, the same tombstone-not-erase invariant (Articles
  IX/XIV). An **ordinary room message being posted is NOT audited** (history, not audit, FR-027) — `CHAT_ACTIONS`
  deliberately omits a `chat.message` entry (asserted by T085).
- The SFU is mocked at the `MediaServerPort` boundary and `LIVEKIT_*` is empty in tests,
  `SESSION_REALTIME_ENABLED=false` (recording realtime adapter), and `CHAT_RETENTION_SWEEP_ENABLED=false` (the
  sweeper is invoked directly) — the gates need no running SFU, Redis, or socket server (quickstart §4/§5).
- Deferred dependencies (011/012 template announce/private default + canned/compliance content + consent
  acceptance, 014 retention value + legal hold, 010 file access, 009 audit hardening + evidence pack, 013
  timeline, 007 breakout scoping) are consumed via ports/seams with safe defaults and recorded in plan.md
  "Deferred dependencies" — replaced, not rebuilt, when their owning feature lands. This feature OWNS
  in-meeting chat and replaces no earlier-feature stub.
- Standing decisions recorded: new `ChatModule` reusing 004's `/session` socket.io gateway + the per-identity
  private-delivery room; **default-deny** on every announce/private/pin/moderation/export path enforced at the
  **control plane** (not the UI); the private role-pair matrix (host↔assistant always; host↔participant &
  assistant↔participant per host policy; **participant↔participant denied by default**); **server-authoritative,
  idempotent, due-time-bucketed retention** via a `@nestjs/schedule` sweeper (Article X); **tombstone-not-erase**
  deletion for retention **and** moderation incl. admin hard delete (Articles IX/XIV); the compliance **export**
  gated to a compliance role (Owner/Admin/read-only Auditor) with private-to-compliance-only + the 009
  evidence-pack seam; per-vertical announce/private default + canned/compliance content via
  `TemplateChatPolicyPort` (011/012 seam, host-only + empty default; consent acceptance is 012's); retention
  value + legal hold via `RetentionPolicyPort` (014 seam, meeting-end + org-window default); file access via
  `FileLinkPort` (010 seam, reference-renders-no-access default); audit via the existing `AuditRecorder` (009
  seam); timeline data on `ChatMessage`/`ChatModerationEvent` (013 seam); persistent cross-meeting messaging,
  assisted moderation, reactions/threads/typing/read-receipts/editing/embeds — out of scope / V2, not built.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
