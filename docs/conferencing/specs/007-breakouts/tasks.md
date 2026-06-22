# Tasks: Breakout Rooms & Session Segmentation

**Input**: Design documents from `specs/007-breakouts/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `007-breakouts`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and the plan's Constitution Check XV + quickstart §7 flag **five compliance-spine
critical paths** for the highest coverage incl. negatives: **(a)** the **server-authoritative membership +
per-room credentialing** (a move/assign/return re-issues a *target-room* credential through 004's
`MediaServerPort`; the membership row is the truth; a media-plane-unavailable move still lands the
participant in the row's room — no half-move/stranded state, SC-002/SC-006); **(b)** **membership-scoped
confidentiality with no-invisible-observation** (a non-member — incl. a host who has *not* joined — cannot
read a breakout's roster/state; there is **no** endpoint that mints a breakout credential without writing a
roster-visible membership; a host/assistant who observes is **always** in the roster + recorded;
silent-monitoring has no path, SC-004/SC-005); **(c)** the **no-stranded return-all** (manual return-all and
the timer-driven auto-return bring **every** member back to main + close every room — zero stranded — incl.
a media-plane-unavailable reconcile, SC-003); **(d)** the **idempotent server-authoritative timer
auto-return** (a missed/duplicated/overlapping tick neither double-returns, errors, nor re-opens closed
rooms; a missed tick is recovered on the next run — Article X, SC-008); and **(e)** **audit coverage +
append-only across every breakout action + every denied control attempt** (open/close, room-created,
assign, move source→target, return-all manual + timer, auto-assign with placements, timer set/extend/expire,
observer join/leave, denials — actor-or-`SYSTEM`, target, before/after, timestamp, correlation; records
**membership/actions, never content**; `BreakoutEvent` append-only, SC-012). Plus **default-deny across
every control** (SC-011) and **tenant + meeting isolation** (SC-014). The template's "tests optional" rule
is overridden. Within each user-story phase the API test tasks come first and MUST fail before the
implementation tasks make them pass. The pure resolution tests (even-distribution split, timer due-time)
are **unit** tests (no HTTP, no SFU/socket); everything else is integration over a booted Nest app (the
001/002/003/004/005/006 `apps/api/test/helpers.ts` pattern) with the **SFU mocked at the `MediaServerPort`
boundary** (the default `LocalLiveKitAdapter` computes a room-scoped token locally — no connection), the
realtime gateway bound to the **recording** `SessionRealtimePort` adapter (**no live socket, no live SFU**),
the `BreakoutChatScopePort` / `ConsentInheritancePort` / `RecordingInheritancePort` bound to stubs, and the
**timer sweeper invoked directly** (`sweepDueTimers()` with the clock advanced — no `@Cron` wait). Tests run
with `SESSION_REALTIME_ENABLED=false` and `BREAKOUT_TIMER_SWEEP_ENABLED=false`, so the gates need no running
media server, Redis, or socket server (quickstart §2/§4/§5).

**Organization**: Tasks are grouped by user story (US1–US8 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is a NEW `BreakoutModule`** (a 004
**sibling** under `apps/api/src/breakout/`, the feature-006 `ChatModule` pattern — NOT a `media/` extension):
it **REUSES — does not duplicate** — 004's `MediaServerPort` token-mint seam (the per-breakout, room-scoped
credential is minted through the **existing** adapter: `mintToken({ roomName: <breakout room name>, … })`,
the same role→grant mapping), the exported `SESSION_REALTIME_PORT` (the push-only `/session` socket.io
gateway, extended with four breakout push methods + reusing the per-identity socket room added by 006), the
`AuditRecorder` port (Article XIV), the public **token-verified-in-handler** pattern for participant/host
surfaces (the `org`-claim-scoped **raw** `PrismaClient`), the `TenantPrismaService` pattern for the admin
staff read, the `MediaSession`/`ParticipantMediaState` roster + resolved-identity context (004), and the
`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape (004's
`SessionReconcileSweeper` / 006's `ChatRetentionSweeper`). New persistence is **additive only**
(`BreakoutSession`, `BreakoutRoom`, `BreakoutMembership`, `BreakoutEvent` + 4 enums); no existing model is
rewritten.

**Build order within the feature is fixed by the plan's "Phase 2 — Task planning approach" + the tasks
note** ("MVP = create + assign/move + return-all + audit. Auto-assignment and timed breakouts V1;
templates/conditional rules V2"). The **MVP slice** (the server-authoritative membership + per-room
credentialing, the no-stranded return-all, the membership-scoped confidentiality incl. no-invisible
observation, full default-deny + audit coverage) ships first and is composed of **US1 → US2 → US3 → US4**
(with the cross-cutting **default-deny authorization** woven through every control as it is built). The
**V1 slice** follows as **US5 (auto-assign) → US6 (timed breakout + idempotent auto-return) → US7
(breakout-scoped chat via the 006 seam) → US8 (recording/consent/sharing policy inheritance)**. Phase
numbering therefore sequences **US1 → US2 → US3 → US4 → US5 → US6 → US7 → US8** (story-number order **is**
dependency order here). **US3 (return-all) is sequenced before US4 (confidentiality/observe)** because the
**shared return-all path** (`BreakoutReturnService` — guarded `OPEN→CLOSED`, every membership → `roomId=null`,
every room `CLOSED`, no stranded) is introduced by the manual return-all and **reused** by the observer-leave
and the US6 timer sweeper; landing it first means the observer and the timer compose the proven primitive.
The four new push-only `/session` breakout events are a **dedicated phase after the REST plane** (they carry
no mutations; the four `SessionRealtimePort` methods ship in Foundational so services already publish through
them).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US8 — present only on user-story phase tasks; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry none (per the checklist format), except the consolidated frontend tasks
  which are tagged by the story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The socket `/session` channel is push-only and **not**
  part of the OpenAPI contract (breakout-realtime.md) — it never gates client regeneration.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's new environment scaffolding. **No new runtime dependency is introduced** —
`socket.io`/`@nestjs/websockets`/`@nestjs/schedule`/`livekit-server-sdk` (backend) and
`socket.io-client`/`livekit-client` (web) are all present from feature 004/006; this feature only augments
their use. No behavior changes.

- [X] T001 [P] Add the feature-007 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §2: `BREAKOUT_CLOSING_WARNING_SEC=60` (the grace-warning window surfaced before a timed auto-return, FR-013) and `BREAKOUT_TIMER_SWEEP_ENABLED=true` (mount the breakout-timer `@Cron` sweeper; tests set `false` and invoke `sweepDueTimers()` directly). Reuse the existing 004 `SESSION_REALTIME_ENABLED` switch (already documented) for the four breakout push events on the `/session` gateway — do **not** redefine it; reuse `LIVEKIT_URL` (empty in dev/test ⇒ the breakout credential `serverUrl` is `null` ⇒ the client renders "media plane unavailable" and never opens a real join). All have safe defaults so dev/test work with none set, exactly as 004/005/006.
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `BREAKOUT_CLOSING_WARNING_SEC` (`z.coerce.number().int().min(0).default(60)`) and `BREAKOUT_TIMER_SWEEP_ENABLED` (boolean parsed from `"true"`/`"false"`, default `true`, mirroring the existing `CHAT_RETENTION_SWEEP_ENABLED` entry) to `envSchema`, to the `ApiEnv` interface (`readonly breakoutClosingWarningSec: number; readonly breakoutTimerSweepEnabled: boolean;`), and to the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation; mirrors the 004/005/006 env blocks). No new secret is introduced; reuse the existing `SESSION_REALTIME_ENABLED` entry unchanged.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive Prisma schema + migration (timestamped **after** 004's `media_session` and the 006
`chat` migration), the tenant-model registration, the shared `BREAKOUT_ACTIONS` audit catalog, the
error-code extensions, the typed breakout audit-event constructors + recorder allowlist widening, the
**export of `MEDIA_SERVER_PORT` from `MediaModule`** (so `BreakoutModule` injects the SAME adapter), the four
new `SessionRealtimePort` breakout push methods (port + no-op + recording test adapter + gateway-delta
payload shapes), and the three cross-feature ports (`BreakoutChatScopePort` 006, `RecordingInheritancePort`
008, `ConsentInheritancePort` 012) with their safe **non-weakening** default adapters. Per the plan's
Structure Decision this blocks **every** user story — no breakout behavior can be built until the schema, the
audit catalog, the error codes, the shared `MediaServerPort` export, the realtime port methods, and the
deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the 4 new enums (`BreakoutSessionStatus`, `BreakoutRoomStatus`, `BreakoutMemberRole`, `BreakoutEventType`) and 4 new models (`BreakoutSession`, `BreakoutRoom`, `BreakoutMembership`, `BreakoutEvent`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 007 — breakout rooms & session segmentation" block, exactly per [data-model.md](./data-model.md) — including every field; the `BreakoutSession.mediaSessionId @unique` (1:1 with the 004 `MediaSession`) + the server-authoritative timer columns (`timerEndsAt`/`closingWarningAt`/`warningEmittedAt`/`timerSetByAccountId`/`timerSetAt`); the `BreakoutRoom.roomName @unique` (the parent-namespaced SFU sub-room name `"<parentRoomName>__brk_<id>"`) + `sequence`; the `BreakoutMembership @@unique([breakoutSessionId, resolvedIdentityKey])` (one current placement per identity per session — the idempotent-move + reconcile key), the `roomId String?` (null = the MAIN room), and the `role BreakoutMemberRole` (MEMBER | OBSERVER); the append-only `BreakoutEvent` (actor columns reusing the **001 `AuditActorType`** enum — ACCOUNT|GUEST|SYSTEM, `sourceRoomId`/`targetRoomId`, `previousValue`/`newValue` Json, `correlationId`); every `@@index` (notably `BreakoutSession @@index([status, timerEndsAt])` + `@@index([status, closingWarningAt])` for the sweeper's due-row claims, `BreakoutMembership @@index([organizationId, breakoutSessionId, roomId])` for a breakout roster + `@@index([roomId, role])` for observer-presence scans, `BreakoutEvent @@index([organizationId, mediaSessionId, createdAt])` + `@@index([organizationId, meetingId, createdAt])` for the 013 timeline); and `onDelete: Cascade` on the `mediaSession`/`breakoutSession`/`room` relations; additive only (no feature-001…006 model is altered in this task)
- [X] T004 Add the back-relation fields only (no scalar columns) to the existing models in `packages/database/prisma/schema.prisma` per data-model.md "Relations added to existing models": `Organization` → `breakoutSessions BreakoutSession[]`, `breakoutRooms BreakoutRoom[]`, `breakoutMemberships BreakoutMembership[]`, `breakoutEvents BreakoutEvent[]`; `MediaSession` → `breakoutSession BreakoutSession?` (the 1:1 back-relation); `GuestIdentity` → `breakoutMemberships BreakoutMembership[]`. No existing column changes type or nullability (Article XVI additive migration) (depends on T003)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name breakouts` (filed with a **2026-06-12** timestamp prefix `20260612xxxxxx_breakouts` with `xxxxxx` later than `000000` so it sorts **after** 004's `20260611150602_media_session` **and** the 006 `20260612000000_chat` migration), then regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`); **no `migrations-extra` SQL is required for 007** (`BreakoutEvent` is append-only by service convention now — no update/delete code path; hardened by feature 009's append-only trigger later, exactly as 005's `ScreenShareEvent` / 006's `ChatModerationEvent`). **Build-order constraint (Article XVI, the 005/006 lesson):** the migration timestamp prefix MUST sort *after* `20260611150602_media_session` (and `20260612000000_chat`) because the new models FK to `MediaSession`/`ParticipantMediaState` (004), `GuestIdentity`/`Organization` (001) and reuse the `AuditActorType` enum (001) — otherwise a fresh `prisma migrate deploy` fails with `relation "MediaSession" does not exist`. Verify with a **fresh-DB** `prisma migrate deploy` of all migrations (`pnpm --filter @repo/database exec prisma migrate deploy` against a clean DB), not just `migrate status` against the dev DB (the dev DB can hide the defect when 004/005/006/007 tables were created out-of-band during overlapping development) (depends on T004)
- [X] T006 Register the 4 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`BreakoutSession`, `BreakoutRoom`, `BreakoutMembership`, `BreakoutEvent`) and re-export the new model types + enums from `packages/database/src/index.ts` under a "Feature 007 — breakout rooms & session segmentation" block (`BreakoutSessionStatus`, `BreakoutRoomStatus`, `BreakoutMemberRole`, `BreakoutEventType`; `type BreakoutSession`, `type BreakoutRoom`, `type BreakoutMembership`, `type BreakoutEvent`) per data-model.md "Tenant scoping" (Article VII — the admin staff read goes through the request-scoped tenant client that is forcibly org-scoped; the public token-verified host/participant surfaces use the `org`-claim-scoped **raw** client, the 004/005/006 split) (depends on T005)
- [X] T007 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `breakoutSession`, `breakoutRoom`, `breakoutMembership`, and `breakoutEvent`, and that addressing another org throws `TenantIsolationError` (mirrors the 001/002/003/004/005/006 coverage) (depends on T006)

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `BREAKOUT_ACTIONS` const-array export with the breakout actions from contracts/errors.md "Audit linkage" + data-model.md `BreakoutEventType` (`breakout.opened`, `breakout.closed`, `breakout.room_created`, `breakout.assigned`, `breakout.moved`, `breakout.returned_all`, `breakout.auto_assigned`, `breakout.timer_set`, `breakout.timer_extended`, `breakout.timer_expired`, `breakout.observer_joined`, `breakout.observer_left`, `breakout.action_denied`), add the derived `BreakoutAction` type (`(typeof BREAKOUT_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to include `BreakoutAction` (alongside the existing identity/meeting/lobby/media/screen-share/chat unions) so the typed breakout constructors (T014) type-check against the port. NOTE: a breakout `GET …/me` self-read is **NOT** an audit action (a self-read is not trust-relevant — the 004/006 convention), so there is **no** `breakout.read` entry. Compile-time type only — the API recorder's runtime allowlist is widened separately in T015
- [X] T009 [P] Add a short comment block in `packages/shared/src/audit.ts` above `BREAKOUT_ACTIONS` documenting that a timer-driven auto-return emits `breakout.timer_expired` + `breakout.returned_all` + `breakout.closed` with `actorType=SYSTEM` (the actor is the server, not a participant — FR-021/FR-023), and that every **denied** control attempt emits `breakout.action_denied` (default-deny, FR-004) — so the catalog's SYSTEM/denial semantics are explicit for the recorder and the audit-coverage suite (T079). No code change beyond the comment + the array from T008 (depends on T008)
- [X] T010 Re-export the `BREAKOUT_ACTIONS` / `BreakoutAction` additions from `packages/shared/src/index.ts` if not surfaced wholesale (confirm they surface from the barrel, alongside the already-exported `CHAT_ACTIONS`/`PERMISSIONS`/`ROLE_PERMISSIONS`) and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T008)
- [X] T011 [P] Extend `packages/shared/src/index.test.ts` (or the `audit` test sibling): assert `BREAKOUT_ACTIONS` contains exactly the 13 expected action strings and that `BreakoutAction` is assignable into the shared `AuditEventInput.action` union (the compile-time-surface guard, mirroring the 004/005/006 coverage); assert `breakout.read` is **deliberately absent** (a self-read is not audited) and that the three SYSTEM-or-denial actions (`breakout.timer_expired`, `breakout.returned_all`, `breakout.action_denied`) are present (depends on T010)

### API foundation (`apps/api`)

- [X] T012 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the new codes from contracts/errors.md with their bound HTTP statuses: `BREAKOUT_NOT_PERMITTED` (403), `BREAKOUT_OBSERVE_NOT_PERMITTED` (403), `BREAKOUT_ALREADY_OPEN` (409), `BREAKOUT_NOT_OPEN` (409), `BREAKOUT_TOO_FEW_ROOMS` (409), `BREAKOUT_CLOSED` (409), `BREAKOUT_NO_TIMER` (409); the reused codes (`INVALID_TOKEN` 403, `NOT_FOUND` 404, `VALIDATION_FAILED` 422, and the 004 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED` reused when breakouts are opened on a terminal/inactive parent room) keep their existing meaning and are **not** redefined; the existing global exception filter envelope (`{ statusCode, code, message, correlationId }`) is reused unchanged
- [X] T013 [P] Export `MEDIA_SERVER_PORT` from `apps/api/src/media/media.module.ts`: add `MEDIA_SERVER_PORT` to the `MediaModule` `exports` array (it currently exports only `SESSION_REALTIME_PORT`) so `BreakoutModule` injects the **same** `LocalLiveKitAdapter` instance to mint the per-breakout, room-scoped credential through the existing seam (`mintToken({ roomName: <breakout room name>, … })`, the same role→grant mapping) — the plan's "MediaModule must add `MEDIA_SERVER_PORT` to its `exports`" decision (Deferred dependencies / 004 seam). Additive — no provider/behavior change; the default adapter still computes tokens locally and never connects to a live SFU
- [X] T014 [P] Create typed breakout audit-event constructors in new file `apps/api/src/audit/breakout-events.ts` mirroring `apps/api/src/audit/screen-share-events.ts` / `chat-events.ts`: one constructor per `BREAKOUT_ACTIONS` entry — `breakout.opened` (actor host, target meeting/session, `newValue: { roomCount }`), `breakout.room_created` (actor host, target room, `newValue: { name }`), `breakout.assigned` (actor host, target participant, `targetRoomId`), `breakout.moved` (actor host, target participant, `previousValue: { roomId }` source + `newValue: { roomId }` target), `breakout.returned_all` (actor host **or SYSTEM**, target session, `newValue: { reason, returnedCount }`), `breakout.closed` (actor host or SYSTEM, target session, `newValue: { reason }`), `breakout.auto_assigned` (actor host, target session, `newValue: { placements: [...] }` — ids only), `breakout.timer_set` (actor host, target session, `newValue: { endsAt }`), `breakout.timer_extended` (actor host, target session, `previousValue: { endsAt }` + `newValue: { endsAt }`), `breakout.timer_expired` (actor **SYSTEM**, target session), `breakout.observer_joined` (actor host/assistant, target room + participant), `breakout.observer_left` (actor host/assistant, target room + participant), and `breakout.action_denied` (actor participant/guest, target meeting/breakout/participant, `newValue: { attemptedAction, reason }`); each structurally excludes tokens/secrets and stores **no media/chat content** and **no breakout body** (only ids, types, room/timer before-after — FR-018); all emit through the existing `AuditRecorder` port (the recorded Article XIV exception inherited from 001) (depends on T008)
- [X] T015 Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media + screen-share + chat action arrays and throws `Unknown audit action` for anything absent. Add `...BREAKOUT_ACTIONS` (importing from `@repo/shared`) so breakout events pass the allowlist at runtime. WITHOUT this, every `breakout.*` emission throws at runtime and all backend breakout tests fail. The `scrub()` backstop is unchanged. (depends on T008; must land in Foundational before any user-story backend phase emits a breakout audit event)

### Realtime port + cross-feature ports (Deferred dependencies — plan)

- [X] T016 [P] Extend `apps/api/src/media/dto/session-events.dto.ts`: add the four breakout delta payload shapes per contracts/breakout-realtime.md "Payload shapes" — `BreakoutStateDelta` (`meetingId`, `breakoutSessionId`, `status`, `rooms: { id, name, status, memberCount }[]`, `timer: { endsAt, closingWarningAt } | null`, optional `membershipMap?: { participantId, roomId, role }[]` present **only** on the staff-room copy), `BreakoutMovedPayload` (`meetingId`, `breakoutSessionId`, `roomId: string|null`, `roomName: string|null`, `role: 'MEMBER'|'OBSERVER'`, `reason: 'assigned'|'moved'|'observer_joined'`), `BreakoutClosingWarningPayload` (`meetingId`, `breakoutSessionId`, `endsAt`, `graceSec`), and `BreakoutReturnedPayload` (`meetingId`, `breakoutSessionId`, `reason: 'host_return_all'|'timer_expired'|'parent_ended'`) — all fields `readonly`, PII-minimal, **never** breakout content (the token is never sent over the socket); alongside the existing 004/005/006 delta types
- [X] T017 [P] Extend `apps/api/src/media/session-realtime.port.ts`: add the four breakout push methods to the `SessionRealtimePort` interface per contracts/breakout-realtime.md "Port interface additions" — `breakoutState(meetingId: string, delta: BreakoutStateDelta): void` (layout → whole room; the `membershipMap` only on the `:staff` copy), `breakoutMoved(meetingId: string, identityKeys: readonly string[], payload: BreakoutMovedPayload): void` (→ the affected participant/observer's identity room ONLY), `breakoutClosingWarning(meetingId: string, identityKeys: readonly string[], payload: BreakoutClosingWarningPayload): void` (→ the members' identity rooms), and `breakoutReturned(meetingId: string, identityKeys: readonly string[] | null, payload: BreakoutReturnedPayload): void` (`null` ⇒ whole-room layout flip; a non-null list ⇒ those returned members' identity rooms). This **edits the 004 port file** (the `SessionRealtimePort` is reused, the 005/006 pattern) — additive, no existing method changes (depends on T016)
- [X] T018 [P] Extend the no-op adapter `apps/api/src/media/session-realtime.noop.ts`: implement the four new breakout methods as no-ops so `SESSION_REALTIME_ENABLED=false` and the unit suites stay socket-free (the 004/005/006 pattern); also extend the **recording** in-memory adapter used by `apps/api/test/helpers.ts` so every integration test can assert the four breakout deltas were published (the exact 004/005/006 `SessionRealtimePort` test approach — no socket opened), including the **per-identity recipient keys** for `breakoutMoved`/`breakoutClosingWarning`/`breakoutReturned` so the confidentiality tests assert a non-member identity key never received the frame (depends on T017)
- [X] T019 [P] Create `apps/api/src/breakout/breakout-chat-scope.port.ts`: the `BreakoutChatScopePort` interface (`scopeFor(meetingId: string, roomId: string): Promise<{ channelAvailable: boolean }>` and the membership-scoped delivery hook the gateway already provides via the per-identity `chatPrivate` mechanism) + `BREAKOUT_CHAT_SCOPE_PORT` symbol + the default `UnavailableBreakoutChatAdapter` returning `{ channelAvailable: false }` (the safe **no-op** default — breakout media/membership work without chat; safe degradation, FR-014/US7-AS6). 006's `ChatChannel` is today 1:1 with `MediaSession` (no per-breakout channel column); wiring real breakout chat needs a **006-owned** additive change (a channel scope/kind) which is **006's to make**, not 007's (strict build order — do not rewrite 006's models). When 006 adds breakout-channel scope, the adapter binds without reshaping 007. Mirrors 006's `UnavailableFileLinkAdapter` shape
- [X] T020 [P] Create `apps/api/src/breakout/recording-inheritance.port.ts`: the `RecordingInheritancePort` interface (`recordingStateFor(meetingId: string): Promise<{ recordingActive: boolean }>`) + `RECORDING_INHERITANCE_PORT` symbol + the default `NoRecordingInheritanceAdapter` returning `{ recordingActive: false }` (the safe **non-weakening** default — never weakening, never blocking; 008 owns capture/indicator, FR-019/FR-020). The breakout reads this to surface the **inherited** recording posture (read-through, never a per-breakout control). The 008 seam — documented, not implemented; reuses the 005 recording-state shape and replaces the binding when 008 lands without reshaping the model
- [X] T021 [P] Create `apps/api/src/breakout/consent-inheritance.port.ts`: the `ConsentInheritancePort` interface (`consentStateFor(meetingId: string): Promise<{ consentRequired: boolean }>`) + `CONSENT_INHERITANCE_PORT` symbol + the default `NoConsentInheritanceAdapter` returning `{ consentRequired: false }` (the safe **non-weakening** default — no extra gate; 012 owns capture/versioning/gating, FR-019/FR-020). The breakout reads this to surface the **inherited** consent requirement (read-through, never captured here). The 012 seam — documented, not implemented; replaces the binding when 012 lands without reshaping the model. NOTE: the **sharing** posture is read directly from 005's `ScreenSharePermissionMode` on the parent `ScreenShareState` (read for display only) and needs no new port (it is already a 004/005 model this feature can read via the raw client) — record this in the mapper task (T026), not a port

**Checkpoint**: Schema migrated (after 004/006) + tenant-scoped, shared `BREAKOUT_ACTIONS` catalog + the
breakout audit constructors + the runtime recorder allowlist widened (T015), error codes added,
`MEDIA_SERVER_PORT` exported from `MediaModule` (T013), the four `SessionRealtimePort` breakout methods (port
+ no-op + recording test adapter + delta payloads), and the chat-scope + recording-inheritance +
consent-inheritance ports with safe non-weakening defaults — user-story phases can begin.

---

## Phase 3: User Story 1 — A host splits the session into named breakout rooms and assigns participants (Priority: P1) 🎯 MVP (the breakout spine, sequenced first)

**Goal**: A host in an active session creates two (or more) breakout rooms, names them, and assigns
participants into them; each assigned participant's media is **re-credentialed to their breakout sub-room**
(they leave the main room and join the breakout) while the breakout is **private to its members**; the host
sees the breakout layout + who is where; a guest member is attributed by their resolved guest identity;
create + each assign are **recorded**; only the host (default-deny for others) can create/assign; and no
organization's (or other meeting's) breakouts are visible/actionable by another.

**Independent Test** (spec US1): connect a host + ≥2 participants to a session; the host creates two named
rooms and assigns one participant to each; confirm each assigned participant is re-credentialed to their
breakout sub-room (target-room token) and removed from main; confirm a breakout is private to its member (a
non-member does not see/hear it); confirm the create + assign actions are recorded; confirm a non-host cannot
create or assign (blocked + recorded); confirm cross-org isolation.

**Why first** (plan Phase 2 sequence + tasks note "create + assign/move = MVP"): the lifecycle open
(create+name) + the server-authoritative membership row + the **per-room credential mint via the
`MediaServerPort`** is the spine every later story composes on. This phase lands the
`BreakoutSession`/`BreakoutRoom`/`BreakoutMembership` rows, the `GET …/me` placement+credential read the
frontend consumes, the `breakout.mappers` projection point the later stories reuse, and the
membership-scoped confidentiality boundary (a non-member cannot read a breakout). **This establishes that the
only way into a breakout's media is a roster-visible membership row (FR-015 by construction).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T022 [P] [US1] Integration test `apps/api/test/us1-breakout-create-assign.spec.ts` (CRITICAL PATH, SC-001, FR-001/FR-002/FR-005/FR-021/FR-022) — **US1-AS1 (open + name)**: a host `POST /session/:meetingId/breakouts { sessionToken, rooms:[{name:'Group A'},{name:'Group B'}] }` → 201 `BreakoutStateDto` (status `OPEN`, two rooms with names + `sequence`, `timer:null`, `inheritedPolicy`, host `memberships` present); a `BreakoutSession` (OPEN) + two `BreakoutRoom` rows persisted with parent-namespaced `roomName`; the recording realtime adapter received a `breakoutState` delta; `breakout.opened` + one `breakout.room_created` per room **recorded** (actor host, target, timestamp, correlation) + `BreakoutEvent` OPENED + ROOM_CREATED rows; **US1-AS2 (assign re-credentials)**: a host `POST /session/:meetingId/breakouts/assign { sessionToken, participantId, roomId }` → 200 `MovePlacementDto` (`roomId` = the target, `role:'MEMBER'`); the `BreakoutMembership` row is written to the target room; the assigned participant's `GET /session/:meetingId/breakouts/me` (Bearer their token) returns `roomId`/`roomName` + a **target-room** `mediaToken` + `serverUrl` (the room-scoped credential minted through the `MediaServerPort`) + a `roomMembers` roster; `breakout.assigned` recorded + a `breakoutMoved` delta to the participant's identity room ONLY; **US1-AS3 (membership-scoped confidentiality)**: a **non-member** participant's `GET …/me` does NOT include the other breakout's roster, and a non-member is not in the target room's `roomMembers` (private to its members, server-side); **US1-AS5 (guest attribution)**: a `guest_session`-token participant assigned to a breakout is attributed by their `guest:<id>` resolved identity on the membership row + the `BreakoutEvent`/audit (accountable), credentialed like any member; **US1-AS4 (default-deny)**: a non-host `POST …/breakouts` and `POST …/assign` → 403 `BREAKOUT_NOT_PERMITTED`, **nothing created/placed**, `breakout.action_denied` recorded + `BreakoutEvent` ACTION_DENIED; **US1-AS6 (tenant isolation)**: a host of org B addressing org A's meeting → 404 `NOT_FOUND`; opening with `< 2` rooms → 409 `BREAKOUT_TOO_FEW_ROOMS`; opening on a terminal/inactive parent → 409 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`; opening when a session is already OPEN → 409 `BREAKOUT_ALREADY_OPEN`
- [X] T023 [P] [US1] Integration test `apps/api/test/breakout-confidentiality-construction.spec.ts` (CRITICAL PATH [no-invisible-observation by construction], SC-004, FR-015) — assert the **structural** confidentiality guarantee that US1 establishes: the **only** way a participant obtains a breakout's room-scoped media credential is via `GET …/me` reading their **own** roster-visible `BreakoutMembership` row (there is no endpoint that returns a breakout credential without a membership row); a participant with **no** membership in a breakout gets `roomId:null` + no breakout `mediaToken` from `GET …/me`; a participant can never fetch **another** participant's `GET …/me` (it is identity-scoped to the caller's token); the host read (`GET …/breakouts`) returns the membership **map** (who→where) but **never** another participant's media token (default-deny on the wire — a host never receives another's credential). This pins FR-015's "no invisible observation path" before the observe-join story (US4) builds on it

### Backend implementation for User Story 1

- [X] T024 [P] [US1] Create the breakout DTOs in `apps/api/src/breakout/dto/breakout.dto.ts`: the wire enums (`BreakoutSessionStatusDto` = `'OPEN'|'CLOSED'`, `BreakoutRoomStatusDto` = `'OPEN'|'CLOSED'`, `BreakoutMemberRoleDto` = `'MEMBER'|'OBSERVER'`), `OpenBreakoutsRequest` (`sessionToken`, `rooms: { name: string }[]` ≥2 each 1..120 chars, optional `timer: { durationSec: number }` 30..86400), `AssignRequest` (`sessionToken`, `participantId`, `roomId`), `CreateRoomRequest` (`sessionToken`, `name`), `BreakoutRoomDto` (`id`, `name`, `status`, `sequence`, `memberCount`), `BreakoutMembershipDto` (`participantId`, `roomId: string|null`, `role`, `displayName`), `InheritedPolicyDto` (`recordingActive`, `consentRequired`, `sharePermissionMode`), `BreakoutTimerDto` (`endsAt`, `remainingSec`, `closingWarningAt`, `warningEmitted`, `setByActor`), `BreakoutStateDto` (`meetingId`, `breakoutSessionId`, `status`, `openedAt`, `rooms: BreakoutRoomDto[]`, `timer: BreakoutTimerDto|null`, `inheritedPolicy`, optional host-only `memberships?: BreakoutMembershipDto[]`), `MovePlacementDto` (`participantId`, `roomId: string|null`, `role`, `assignedAt`), and `MyBreakoutPlacementDto` (`meetingId`, `breakoutSessionId: string|null`, `roomId: string|null`, `roomName: string|null`, `role`, `mediaToken: string|null`, `serverUrl: string|null`, `expiresAt: string|null`, `roomMembers: { participantId, displayName, role }[]`, `timer: BreakoutTimerDto|null`) per contracts/breakout-lifecycle.md + breakout-membership.md, with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata); the room-name length + ≥2-rooms + duration-range rules enforced by class-validator decorators (global ValidationPipe whitelist + forbidNonWhitelisted)
- [X] T025 [P] [US1] Create `apps/api/src/breakout/breakout.mappers.ts` (the single DTO projection point for state/room/membership/placement/event + the realtime-delta projections): `toBreakoutState(session, rooms, memberships?, timer, inheritedPolicy)` → `BreakoutStateDto` (host: `memberships` populated; participant: omitted), `toBreakoutRoom(room, memberCount)` → `BreakoutRoomDto`, `toMovePlacement(membership)` → `MovePlacementDto`, `toMyPlacement(membership, room, credential, roomMembers, timer)` → `MyBreakoutPlacementDto` (a non-breakout placement projects `roomId:null` + `mediaToken:null`; an OBSERVER row is **included** in `roomMembers` — never omitted, FR-016), `toBreakoutTimer(session, now)` → `BreakoutTimerDto` (server-computed `remainingSec`), and the realtime projections `toBreakoutStateDelta`/`toBreakoutMovedPayload`/`toBreakoutClosingWarningPayload`/`toBreakoutReturnedPayload` — the only place breakout rows become DTOs/deltas so no handler hand-rolls a shape; the `membershipMap` is attached to the delta only for the staff copy (depends on T024)
- [X] T026 [P] [US1] Create `apps/api/src/breakout/breakout-policy.reader.ts` (the inherited-policy read-through, FR-019/FR-020): `readInheritedPolicy(meetingId)` → `InheritedPolicyDto` by calling `RecordingInheritancePort.recordingStateFor` (008 seam, safe default `recordingActive:false`), `ConsentInheritancePort.consentStateFor` (012 seam, safe default `consentRequired:false`), and reading the parent **005** `ScreenShareState.permissionMode` directly via the raw `PrismaClient` org-claim scope (read-only; safe default `HOST_ONLY` when no share state) — **no per-breakout policy column**, never a control that weakens the parent (the read is the only surface; full inheritance attaches when 008/012 land). Used by the lifecycle service + `GET …/me`/`GET …/breakouts` (depends on T020, T021, T024)
- [X] T027 [US1] Create `apps/api/src/breakout/breakout.service.ts` (lifecycle + the shared principal/session resolution + ensure helpers): `resolvePrincipal(sessionToken, meetingId)` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + role + `resolvedIdentityKey` exactly as the 004 media service does (the 004/005/006 token-in-handler pattern), scoping every query by the token's `org` claim via the **raw `PrismaClient`** (never `TenantPrismaService`); `requireHost(principal)` — the default-deny gate (host token, else throw the path that records `breakout.action_denied` + `BreakoutEvent` ACTION_DENIED and returns 403 `BREAKOUT_NOT_PERMITTED`, FR-004) — the **single** authorization helper every control reuses; `openBreakouts({ sessionToken, meetingId, rooms, timer })` — `requireHost`, require a **live** `MediaSession` (else 409 `MEDIA_SESSION_NOT_ACTIVE`/terminal, the 004 `ensureState` pattern), require ≥2 rooms (else 409 `BREAKOUT_TOO_FEW_ROOMS`), reject if a `BreakoutSession` is already OPEN for this `MediaSession` (409 `BREAKOUT_ALREADY_OPEN`; the prior CLOSED session is history), create the `BreakoutSession` (OPEN, `openedByAccountId`) + the `BreakoutRoom` rows (parent-namespaced `roomName`, 0-based `sequence`), set the timer if supplied (delegating to `BreakoutTimerService`, US6 — a no-op stub field-set at MVP), record `breakout.opened` + per-room `breakout.room_created` + `BreakoutEvent` OPENED/ROOM_CREATED, publish a `breakoutState` delta, return `BreakoutStateDto`; `createRoom({ sessionToken, meetingId, name })` — `requireHost`, require an OPEN session (else 409 `BREAKOUT_NOT_OPEN`), append a `BreakoutRoom`, record `breakout.room_created`, publish `breakoutState`, return `BreakoutRoomDto`; `getState({ sessionToken, meetingId })` — resolve the caller; a **host** sees rooms + the full membership map + timer; a **participant** sees rooms (names + counts) + timer + `inheritedPolicy` but **not** the membership map (their own placement is `GET …/me`); when no session is OPEN return `{ status:'CLOSED', rooms:[], timer:null, … }` (depends on T013, T017, T024, T025, T026, T014)
- [X] T028 [US1] Create `apps/api/src/breakout/breakout-membership.service.ts` (assign/move — the server-authoritative membership write + the target-room credential mint): `assign({ sessionToken, meetingId, participantId, roomId })` — `requireHost`, require an OPEN session + an OPEN target room (else 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_CLOSED`, FR-009), resolve the target participant's `ParticipantMediaState` → `resolvedIdentityKey` + display name + role (404 `NOT_FOUND` if not in this session), **guarded upsert** of the single `BreakoutMembership` row keyed `@@unique([breakoutSessionId, resolvedIdentityKey])` setting `roomId`/`role:MEMBER`/`assignedByAccountId`/`assignedAt` (idempotent — assigning to the room they are already in is a `200` same-placement no-op), **mint the target-room credential** via `MediaServerPort.mintToken({ roomName: <target BreakoutRoom.roomName>, identity, role })` and stamp `credentialIssuedAt`/`credentialExpiresAt` (the **token itself is never stored** — the 004/005 rule; the participant fetches it from `GET …/me`), record `breakout.assigned` + `BreakoutEvent` ASSIGNED (targetRoom), publish a `breakoutMoved` delta to the participant's **identity room only**, return `MovePlacementDto`. The `move` path is added in US2 (same service). Raw `PrismaClient` org-claim scoping (depends on T027)
- [X] T029 [US1] Create `apps/api/src/breakout/breakout-membership.controller.ts` (PUBLIC, token-verified in-handler) per contracts/breakout-membership.md — at MVP US1 it exposes `POST /session/:meetingId/breakouts/assign` (`AssignRequest`; 200 `MovePlacementDto`; 403 `BREAKOUT_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_CLOSED`) and `GET /session/:meetingId/breakouts/me` (Bearer session token; 200 `MyBreakoutPlacementDto` — the caller's **own** placement + the **target-room** credential minted/read for the room the server says they are in + the membership-scoped `roomMembers` roster incl. any visible OBSERVER; **no audit** — a self-read is not trust-relevant, the 004/006 convention; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`). `GET …/me` builds the credential by re-minting via `MediaServerPort` for the current room (or `null` when in the main room — the client uses the 004 token endpoint there). The move/observe endpoints are added in US2/US4 (depends on T028)
- [X] T030 [US1] Create the public lifecycle controller `apps/api/src/breakout/breakout.controller.ts` (PUBLIC, token-verified in-handler) per contracts/breakout-lifecycle.md — at MVP US1 it exposes `POST /session/:meetingId/breakouts` (`OpenBreakoutsRequest`; 201 `BreakoutStateDto`; 403 `BREAKOUT_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `BREAKOUT_TOO_FEW_ROOMS`/`BREAKOUT_ALREADY_OPEN`/`MEDIA_SESSION_NOT_ACTIVE`/terminal), `GET /session/:meetingId/breakouts` (Bearer session token; 200 `BreakoutStateDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`), and `POST /session/:meetingId/breakouts/rooms` (`CreateRoomRequest`; 201 `BreakoutRoomDto`; 403 `BREAKOUT_NOT_PERMITTED`; 409 `BREAKOUT_NOT_OPEN`) — both verify the session token in-handler, never `@OrgScoped` (the 004/005/006 pattern). The auto-assign + close (return-all) endpoints are added in US5/US3 (depends on T027)
- [X] T031 [US1] Create the new `apps/api/src/breakout/breakout.module.ts` (a 004 **sibling** module — NOT an extension of `MediaModule`): register `BreakoutController` + `BreakoutMembershipController` + `BreakoutService` + `BreakoutMembershipService` + `BreakoutMappers` + `BreakoutPolicyReader` + the three new ports (`BreakoutChatScopePort`→`UnavailableBreakoutChatAdapter`, `RecordingInheritancePort`→`NoRecordingInheritanceAdapter`, `ConsentInheritancePort`→`NoConsentInheritanceAdapter`); `imports: [AuthModule, RbacModule, AuditModule, MediaModule]` so it injects the **shared** `MEDIA_SERVER_PORT` + `SESSION_REALTIME_PORT` from `MediaModule` (the plan's "imports MediaModule to reuse the seams" decision — do **not** create a second gateway or a second SFU adapter). Register `BreakoutModule` in `apps/api/src/app.module.ts` (after `ChatModule`). Keep the `SESSION_REALTIME_PORT` binding tolerant of `SESSION_REALTIME_ENABLED=false` (no-op-safe) (depends on T029, T030, T019, T020, T021)

### API client regeneration (after US1 backend)

- [X] T032 [US1] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T030, T029)

**Checkpoint**: US1 — a host opens ≥2 named breakout rooms and assigns participants; each assigned
participant is re-credentialed to their sub-room (the target-room token from `GET …/me`) and removed from
main; a breakout is private to its members (a non-member cannot read its roster, by construction); a guest is
attributed; create + each assign recorded; a non-host is denied + recorded; cross-org isolated. **The MVP
breakout spine + the structural confidentiality guarantee.** (Frontend lands in the consolidated frontend
phase after the V1 backend so the panel shows create/assign/move/auto-assign/return-all/timer together.)

---

## Phase 4: User Story 2 — The host moves a participant between rooms, promptly and reliably (Priority: P1) 🎯 MVP (re-credentialing + reconcile)

**Goal**: During a breakout session the host moves a participant from one breakout to another (or back to
the main room); the move takes effect **promptly** — the source-room credential is voided (server membership
change + short TTL) and a new **target-room** credential is minted, so they leave the source and join the
target without a full manual rejoin; the move is **recorded** source→target; a participant moved out loses
access to the source breakout's media/chat (membership-scoped); and if the media plane briefly cannot
complete the re-credential, the **membership row is the truth** so the participant reconciles to the target
room on reconnect (no half-moved/stranded state). Participants do not self-move (default-deny).

**Independent Test** (spec US2): place a participant in breakout A (US1); the host moves them A→B then
B→main; after each move confirm they are in exactly the target (re-credentialed: source left, target joined)
and not the source; confirm prompt effect; confirm each move recorded with actor/participant/source/target/
timestamp; confirm a media-plane-unavailable move still lands them in the target (the row is truth).

**Why after US1** (plan + tasks note "assign and move = MVP"): the move reuses the US1 membership write +
the `MediaServerPort` mint, adds the **source→target** event + the **server-authoritative reconcile** that
proves the re-credentialing model (SC-002/SC-006). It is the operation a lawyer uses to pull a client into a
side-room mid-hearing. **CRITICAL PATH (server-authoritative membership + per-room credentialing + reconcile
— Articles X/XIII).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T033 [P] [US2] Integration test `apps/api/test/us2-breakout-move.spec.ts` (CRITICAL PATH, SC-002/SC-006/SC-013, FR-005/FR-007/FR-008/FR-024) — **US2-AS1 (A→B re-credential)**: with a participant in breakout A (assigned in US1), a host `POST /session/:meetingId/breakouts/move { sessionToken, participantId, roomId:B }` → 200 `MovePlacementDto` (`roomId:B`); the membership row's `roomId` is now B; the participant's `GET …/me` returns a **breakout-B** `mediaToken` (a new room-scoped credential) + B's `roomMembers`, and is **not** in A's roster; `breakout.moved` recorded with `previousValue:{roomId:A}` + `newValue:{roomId:B}` + `BreakoutEvent` MOVED (sourceRoom→targetRoom); a `breakoutMoved` delta to the participant's identity room ONLY; **US2-AS2 (B→main)**: `move { roomId:null }` → 200 (`roomId:null`); `GET …/me` returns `roomId:null` + `mediaToken:null` (back in the parent room — uses the 004 token endpoint); recorded; **US2-AS3 (access ends with membership)**: after the move out of A the participant's `GET …/me` no longer exposes A's roster/credential (membership-scoped, FR-008); **US2-AS4 (default-deny / no self-move)**: a non-host (and a participant trying to move themselves) `POST …/move` → 403 `BREAKOUT_NOT_PERMITTED`, the membership **unchanged**, `breakout.action_denied` recorded; **US2-AS5 / SC-006 (media-plane-unavailable reconcile)**: with the `MediaServerPort` mint stubbed to throw/fail, the membership row is **still** written to the target (the intended room is the row) and the move returns deterministically (the participant reconciles to the target on reconnect via `GET …/me`) — assert **no half-moved state** (the row names exactly one room, never both/neither); **idempotent move**: moving to the room they are already in → 200 same placement (no error, no duplicate event); a move into a CLOSED room/session → 409 `BREAKOUT_CLOSED`/`BREAKOUT_NOT_OPEN` (the race, FR-009); cross-org/wrong-meeting → 404 `NOT_FOUND`; **concurrent-control determinism (SC-013/FR-024)**: two co-hosts moving the **same** participant to **different** rooms (issued back-to-back against the single guarded `BreakoutMembership` row keyed `@@unique([breakoutSessionId, resolvedIdentityKey])`) resolve **deterministically** to **one coherent membership state** — the **last committed write wins**, the row names exactly one room (never both/neither, no contradictory/duplicated placement), each move is recorded `source→target` in `BreakoutEvent` order, and `GET …/me` reflects the last-write room (the membership truth, never a stale/forked view)

### Backend implementation for User Story 2

- [X] T034 [P] [US2] Add the move DTO to `apps/api/src/breakout/dto/breakout.dto.ts` (extend): `MoveRequest` (`sessionToken`, `participantId`, `roomId: string | null` — `null` = back to the MAIN room) with explicit `@ApiProperty({ type })` (`roomId` nullable) per contracts/breakout-membership.md
- [X] T035 [US2] Extend `apps/api/src/breakout/breakout-membership.service.ts` with the move path: `move({ sessionToken, meetingId, participantId, roomId })` — `requireHost`, resolve the target participant's current `BreakoutMembership` (404 `NOT_FOUND` if none), validate the target (`roomId:null` ⇒ main room always allowed; a non-null `roomId` must be an **OPEN** room in this OPEN session, else 409 `BREAKOUT_CLOSED`/`BREAKOUT_NOT_OPEN`, FR-009), **idempotent** no-op `200` if already in the target room, else a **guarded** update of the single membership row (`roomId`/`assignedByAccountId`/`assignedAt`), **mint the target-room credential** via `MediaServerPort` (or clear it when `roomId:null` — the participant uses the 004 main-room token), record `breakout.moved` (`previousValue`/`newValue` room ids) + `BreakoutEvent` MOVED (sourceRoom→targetRoom), publish a `breakoutMoved` delta to the participant's identity room; **server-authoritative reconcile (SC-006)**: the membership row is written to the target **regardless** of whether the credential mint succeeds (the row is the truth; the participant ends in the row's room on reconnect — never stranded between rooms). Raw `PrismaClient` org-claim scoping (depends on T028)
- [X] T036 [US2] Add the move endpoint to the breakout-membership controller `apps/api/src/breakout/breakout-membership.controller.ts` (extend, PUBLIC) per contracts/breakout-membership.md: `POST /session/:meetingId/breakouts/move` (`MoveRequest`; 200 `MovePlacementDto`; 403 `BREAKOUT_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `BREAKOUT_CLOSED`/`BREAKOUT_NOT_OPEN`) (depends on T035)

### API client regeneration (after US2 backend)

- [X] T037 [US2] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T036)

**Checkpoint**: US1 + US2 — the host moves a participant breakout↔breakout and breakout↔main; after each
move they are in exactly the target (re-credentialed) and not the source; the move takes effect promptly and
is recorded source→target; access to a left breakout ends with membership; a media-plane-unavailable move
reconciles to the target (no half-move/stranded); two co-hosts moving the same participant resolve
deterministically to one coherent membership row (last-write-wins, no contradictory state — SC-013/FR-024).
**The server-authoritative membership + per-room credentialing is proven (SC-002/SC-006).**

---

## Phase 5: User Story 3 — The host returns everyone to the main room at once (Priority: P1) 🎯 MVP (the shared no-stranded return-all primitive)

**Goal**: The host ends the breakout session and brings **everyone** back to the main room in a single
action; every member of every breakout is re-credentialed back to the parent room and the breakout
sub-rooms are closed — **no participant left behind**; a joined observer is returned too; return-all is a
host action, recorded, and **idempotent** (a second call on an already-closed session is a `200` no-op); a
closed breakout confers no lingering access.

**Independent Test** (spec US3): split a session into breakouts with members in each (US1); the host
return-all; confirm every member is re-credentialed back to main (none remains in a breakout); confirm the
sub-rooms are closed; confirm the action recorded with actor + timestamp; confirm a non-host return-all is
blocked + recorded; confirm a closed breakout is unreachable.

**Why before US4** (plan Phase 2 sequence): the **shared `BreakoutReturnService.returnAll(...)` primitive**
— the guarded `status OPEN→CLOSED`, every membership → `roomId=null`, every room `CLOSED`, the
no-stranded guarantee — is introduced here by the manual return-all and **reused** by the observer-leave
(US4) and the **timer-driven auto-return** (US6 sweeper). Landing it first means the observer + the timer
compose the proven primitive and the no-stranded invariant is tested once for all callers. **CRITICAL PATH
(no-stranded return-all + idempotency — Articles X/XII).**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T038 [P] [US3] Integration test `apps/api/test/us3-breakout-return-all.spec.ts` (CRITICAL PATH, SC-003, FR-006/FR-008) — **US3-AS1 (return-all)**: with members in two breakouts (US1), a host `DELETE /session/:meetingId/breakouts { sessionToken }` → 200 `ReturnAllResultDto` (`status:'CLOSED'`, `closedAt`, `returnedCount` = every member); every `BreakoutMembership` row is now `roomId:null` (back in the main room), the `BreakoutSession` is `CLOSED`, **every** `BreakoutRoom` is `CLOSED`; each returned participant's `GET …/me` returns `roomId:null`/`breakoutSessionId:null`; `breakout.returned_all` + `breakout.closed` recorded (actor host, timestamp, correlation) + `BreakoutEvent` RETURNED_ALL + CLOSED; a `breakoutReturned` delta (whole-room layout flip + the members' identity rooms); **US3-AS2 (zero stranded)**: assert **no** membership row has a non-null `roomId` after return-all and **no** room is OPEN (the no-stranded invariant); **US3-AS3 (observer returned)**: a host/assistant who had observe-joined a breakout (US4 — exercised here via a seeded OBSERVER row, or cross-referenced) is also returned (their OBSERVER membership ends), recorded; **US3-AS4 (default-deny)**: a non-host `DELETE …/breakouts` → 403 `BREAKOUT_NOT_PERMITTED` + recorded, breakouts **unchanged**; **US3-AS5 (closed confers no access)**: after close, a `GET …/me` / `GET …/breakouts` shows CLOSED + no reachable breakout media/chat; **idempotent**: a second `DELETE …/breakouts` on the already-closed session → 200 no-op (no error, no double-return, no re-open) — the Article XII safe retry
- [X] T039 [P] [US3] Integration test `apps/api/test/breakout-no-stranded-reconcile.spec.ts` (CRITICAL PATH [no-stranded under media-plane fault], SC-003/SC-006, FR-006/FR-007) — the **no-stranded guarantee under a degraded media plane**: with the `MediaServerPort` mint (the main-room re-credential) stubbed to throw, a return-all **still** flips every membership to `roomId:null` + closes every room + the session (membership truth is server-side, FR-007) — assert the rows are correct even though a media op failed, and the participant reconciles to the main room on reconnect (`GET …/me` → `roomId:null`); there is **no application path** that leaves a member in a closed room (assert the post-return state has zero OPEN rooms and zero non-null memberships regardless of the media-plane outcome) — the load-bearing reliability assertion the plan flags

### Backend implementation for User Story 3

- [X] T040 [P] [US3] Add the return-all DTO to `apps/api/src/breakout/dto/breakout.dto.ts` (extend): `CloseBreakoutsRequest` (`sessionToken`) and `ReturnAllResultDto` (`meetingId`, `breakoutSessionId`, `status:'CLOSED'`, `closedAt`, `returnedCount`) with explicit `@ApiProperty({ type })` per contracts/breakout-lifecycle.md
- [X] T041 [US3] Create `apps/api/src/breakout/breakout-return.service.ts` (introduces the **shared return-all primitive** reused by US4 observer-leave + the US6 timer sweeper): `returnAll({ session, actor, reason, tx? })` — the guarded `updateMany(where:{ id: session.id, status:'OPEN' }, data:{ status:'CLOSED', closedAt, closedReason })` (**exactly-once**: a duplicate/overlapping call affects 0 rows → no-op, FR-006/Article XII), and in the winning transaction set **every** `BreakoutMembership` of the session to `roomId:null` (back in the main room — re-credential to the parent on the next `GET …/me`/004 token), set **every** `BreakoutRoom` to `CLOSED`, record `breakout.returned_all` + `breakout.closed` (actor host **or SYSTEM** for the timer/parent-end path) + `BreakoutEvent` RETURNED_ALL + CLOSED, publish a `breakoutReturned` delta (whole-room flip + the members' identity rooms); **no-stranded (SC-003/SC-006)**: membership truth is server-side, so the rows are flipped regardless of whether any main-room re-credential mint completes (the reconcile happens on reconnect; the media op is best-effort, the row is the truth — FR-007). `reason` is `'host_return_all'|'timer_expired'|'parent_ended'`. Expose `closeForManualReturn({ sessionToken, meetingId })` — `requireHost`, resolve the OPEN session (idempotent `200` no-op if none/already-closed), call `returnAll(reason:'host_return_all')`, return `ReturnAllResultDto`. Raw `PrismaClient` org-claim scoping (depends on T027, T028)
- [X] T042 [US3] Add the close (return-all) endpoint to the lifecycle controller `apps/api/src/breakout/breakout.controller.ts` (extend, PUBLIC) per contracts/breakout-lifecycle.md: `DELETE /session/:meetingId/breakouts` (`CloseBreakoutsRequest`; 200 `ReturnAllResultDto`; 403 `BREAKOUT_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`) — wire `BreakoutReturnService` into `BreakoutModule` (depends on T041)

### API client regeneration (after US3 backend)

- [X] T043 [US3] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T042)

**Checkpoint**: US3 — the host returns everyone to the main room in one action; every member of every
breakout is re-credentialed back to main + every room closed with **zero stranded** (incl. under a degraded
media plane — the row is truth); a joined observer is returned too; return-all recorded; a non-host
return-all blocked + recorded; idempotent on re-call. **The shared no-stranded return-all primitive is proven
and ready for US4 (observer-leave) + US6 (timer) to reuse (SC-003).**

---

## Phase 6: User Story 4 — A confidential breakout is private to its members; observation is visible (Priority: P1) 🎯 MVP (the legal/therapy confidentiality guarantee)

**Goal**: A breakout is **private to its members** — only the participants placed in it (and a host/assistant
who has **explicitly joined** it) can see or hear its media/chat; **no** other participant, and **no**
host/assistant who has not joined, can observe it; a host/assistant may observe **only by explicitly
joining** (re-credentialed like any move), and when they do their **presence is visible** to the breakout's
members (an OBSERVER row in the roster) — there is **no invisible/silent monitoring**; their join + leave are
**recorded**; an assistant's ability to observe follows the 001 role/permission model (default-deny unless
permitted) and **no** role bypasses the visibility rule; this feature records **membership/actions, never
content**.

**Independent Test** (spec US4): place two participants in a confidential breakout; confirm a third
participant (and a host who has **not** joined) cannot read its roster/state; have the host explicitly join
and confirm the breakout's members can see the host is present (the join is surfaced, not hidden); confirm
the host observes only while joined; confirm the join + subsequent leave are recorded; confirm records carry
no content.

**Why after US3** (plan + tasks note: confidentiality is MVP intent, a critical path): the observe-join is a
**visible** placement (an OBSERVER `BreakoutMembership` row, in the roster) built on US1's membership +
credential model, and the observe-**leave** reuses US2's move + (for return-all) US3's primitive — so it
composes the proven membership/credential/return machinery while enforcing the no-invisible-observation rule
structurally. **CRITICAL PATH (membership-scoped confidentiality + no-invisible-observation + visible-
observation recorded — Articles I/VI/VII).**

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T044 [P] [US4] Integration test `apps/api/test/us4-breakout-confidentiality.spec.ts` (CRITICAL PATH, SC-004/SC-005, FR-015/FR-016/FR-017/FR-018) — **US4-AS1 (membership-scoped, server-side)**: with two participants in a confidential breakout, a **third** participant (and a host who has **not** joined) calling `GET …/me` does NOT receive that breakout's roster/credential, and is not in its `roomMembers`; **silent-monitoring-attempt**: there is **no** request that returns a breakout credential/roster for a room the caller has no membership in (assert a non-member cannot obtain the breakout's media token by any breakout endpoint — access requires a membership row, server-side); **US4-AS2 (visible observe-join)**: a host `POST /session/:meetingId/breakouts/observe { sessionToken, roomId }` → 200 `MyBreakoutPlacementDto` (the host's own placement + a **target-room** credential + the roster) with `role:'OBSERVER'`; the breakout's **members** now see the host in their `roomMembers` (the OBSERVER row is in the roster — presence is visible, never hidden, FR-016); `breakout.observer_joined` recorded + `BreakoutEvent` OBSERVER_JOINED + a `breakoutMoved` delta (`reason:'observer_joined'`) to the observer's identity room + a roster update to the members' identity rooms; **US4-AS3 (observe only while joined; leave ends access + recorded)**: the host `POST …/move { roomId:null }` (return to main) or another `roomId` → their access to the breakout ends (`GET …/me` no longer exposes it), `breakout.observer_left` recorded + `BreakoutEvent` OBSERVER_LEFT (FR-017); **US4-AS5 (assistant follows the role model; no bypass)**: an assistant **without** the observe permission `POST …/observe` → 403 `BREAKOUT_OBSERVE_NOT_PERMITTED` + `breakout.action_denied` recorded; an assistant **with** the permission observes **visibly** exactly like a host (in the roster + recorded — no role bypasses the visibility rule); **US4-AS6 / FR-018 (records not content)**: assert the `BreakoutEvent`/audit rows for the observe-join/leave carry **ids/types/room only** — no media/chat body, no content (the confidentiality-of-content guarantee); observe into a CLOSED room/session → 409 `BREAKOUT_CLOSED`/`BREAKOUT_NOT_OPEN`
- [X] T045 [P] [US4] Integration test `apps/api/test/breakout-observer-roster-visibility.spec.ts` (CRITICAL PATH [no-invisible-observation], SC-005, FR-016) — the **no-invisible-observation** invariant isolated: an OBSERVER `BreakoutMembership` row is **always** included in the breakout's `roomMembers` projection (the mapper never omits an OBSERVER — assert the DTO surfaces `role:'OBSERVER'` to the members); there is **no** field/flag that hides an observer, and **no** code path that mints a breakout credential without writing a roster-visible membership row (cross-check with T023's construction guarantee); a host cannot be in a breakout's media without appearing in its roster — the structural proof that observation is never silent (FR-016/SC-005)

### Backend implementation for User Story 4

- [X] T046 [P] [US4] Add the observe DTO to `apps/api/src/breakout/dto/breakout.dto.ts` (extend): `ObserveRequest` (`sessionToken`, `roomId`) with explicit `@ApiProperty({ type })` per contracts/breakout-membership.md (the response reuses `MyBreakoutPlacementDto`)
- [X] T047 [US4] Create `apps/api/src/breakout/breakout-observer.service.ts` (the **visible** host/assistant observe-join): `observe({ sessionToken, meetingId, roomId })` — verify the token + role, **authorize the observe (default-deny, FR-016)**: caller is host (always) OR an assistant **with** the 001 observe permission — else **403 `BREAKOUT_OBSERVE_NOT_PERMITTED` + `breakout.action_denied` recorded**; require an OPEN session + OPEN target room (else 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_CLOSED`); **guarded upsert** of the observer's single `BreakoutMembership` row with `role:'OBSERVER'` and `roomId` = the target (the OBSERVER row is **roster-visible** — never a hidden flag, FR-016), **mint the target-room credential** via `MediaServerPort`, record `breakout.observer_joined` + `BreakoutEvent` OBSERVER_JOINED, publish a `breakoutMoved` delta (`reason:'observer_joined'`) to the observer's identity room + a roster update to the breakout members' identity rooms (so they see the host appear), return `MyBreakoutPlacementDto`. The observer **leaves** by calling `POST …/move` (US2) with `roomId:null` or another `roomId`; the move path records `breakout.observer_left` + `BreakoutEvent` OBSERVER_LEFT **when the moved row's role was OBSERVER** (extend `breakout-membership.service.ts` `move` to emit the observer-left event in that case — FR-017). Raw `PrismaClient` org-claim scoping (depends on T028, T035)
- [X] T048 [US4] Add the observe endpoint to the breakout-membership controller `apps/api/src/breakout/breakout-membership.controller.ts` (extend, PUBLIC) per contracts/breakout-membership.md: `POST /session/:meetingId/breakouts/observe` (`ObserveRequest`; 200 `MyBreakoutPlacementDto`; 403 `BREAKOUT_OBSERVE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_CLOSED`) — wire `BreakoutObserverService` into `BreakoutModule` (depends on T047)

### API client regeneration (after US4 backend)

- [X] T049 [US4] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T048)

**Checkpoint**: US4 — a breakout is private to its members (a non-member, incl. a host who has not joined,
cannot read it — server-side, by construction); a host/assistant observes **only by explicitly joining**, is
**visible** in the roster (no silent monitoring), and the join + leave are recorded; an assistant's observe
follows the role model (default-deny) and no role bypasses visibility; records carry no content — the
SC-004/SC-005 critical path. **The complete MVP confidentiality guarantee.** With US1–US4 the
demoable MVP backend is done: "split into private rooms, move people, bring everyone back, and any observer
is seen."

---

## Phase 7: User Story 5 — The host auto-assigns participants across breakouts in one action (Priority: P2) — V1

**Goal**: Instead of placing each participant by hand, the host **auto-assigns** the session's participants
across a set of breakout rooms in one action — an **even distribution** across N rooms, or a **supplied
grouping** (which participants go together); the result is the **same** membership + re-credentialing model
as manual assignment (US1); a subsequent manual move (US2) **overrides** the auto-assignment for that
participant; the auto-assignment action + the resulting placements are recorded; and **no** conditional/
rule-based assignment or participant self-selection surface ships (V2).

**Independent Test** (spec US5): connect a host + several participants; the host creates N breakouts and
auto-assigns (even distribution); confirm participants are distributed across the breakouts and each is
re-credentialed to their assigned room (same as manual); confirm a supplied grouping is honored when
provided; confirm the auto-assignment action + placements recorded; confirm no conditional/self-selection
surface exists.

**Why after the MVP slice** (plan + tasks note "auto-assignment = V1"): auto-assignment is a convenience
layer that produces the **same** membership/credential model as manual assignment (US1) + move (US2), so it
reuses their write + mint + audit paths in a batch. It is the host's "break a class into groups in one
click." V1.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T050 [P] [US5] Integration test `apps/api/test/us5-breakout-auto-assign.spec.ts` (SC-007/SC-016, FR-010/FR-011) — **US5-AS1 (even distribution)**: with several connected non-host participants and N open rooms, a host `POST /session/:meetingId/breakouts/auto-assign { sessionToken, strategy:'EVEN' }` → 200 `AutoAssignResultDto` (host `BreakoutStateDto` + a `placements: { participantId, roomId }[]`); the participants are distributed across the N rooms (round-robin, balanced) and each has a `BreakoutMembership` to their assigned room (the **same** model as manual — each fetches their target-room credential from `GET …/me`); `breakout.auto_assigned` recorded (newValue carries the placement list, ids only) + a `BreakoutEvent` ASSIGNED/MOVED per placement; **US5-AS2 (supplied grouping)**: `auto-assign { groups:[{roomId, participantIds:[...]}, …] }` → the supplied grouping is honored (each named participant placed in the named room), recorded with placements; **US5-AS3 (manual override)**: after an even auto-assign, a manual `POST …/move` of one participant overrides their placement (one coherent membership state — the row reflects the last write), recorded; **US5-AS4 (default-deny)**: a non-host auto-assign → 403 `BREAKOUT_NOT_PERMITTED` + recorded, nothing placed; **US5-AS5 / SC-016 (no conditional/self-selection)**: assert the only auto-assign inputs are `EVEN` or a supplied `groups` list — there is **no** attribute/score/condition input and **no** participant self-selection endpoint (host-driven only); `auto-assign` with **both** or **neither** strategy → 422 `VALIDATION_FAILED`; a supplied `roomId` that is CLOSED → 409 `BREAKOUT_CLOSED`; on a not-open session → 409 `BREAKOUT_NOT_OPEN`
- [X] T051 [P] [US5] Pure unit test `apps/api/test/breakout-even-distribution.spec.ts` (SC-007, FR-010) — exercise the side-effect-free even-distribution helper `computeEvenDistribution(participantIds: string[], roomIds: string[])` → `{ participantId, roomId }[]`: N participants over K rooms is balanced (round-robin; sizes differ by ≤1); **more rooms than participants** leaves some rooms empty without error (the edge case); zero participants → empty placement; the assignment is deterministic given a stable input order — pins the distribution rule without a DB

### Backend implementation for User Story 5

- [X] T052 [P] [US5] Add the auto-assign DTOs to `apps/api/src/breakout/dto/breakout.dto.ts` (extend): the mutually-exclusive `AutoAssignRequest` = `{ sessionToken; strategy: 'EVEN' }` **or** `{ sessionToken; groups: { roomId: string; participantIds: string[] }[] }` (validated so exactly one of `strategy`/`groups` is present — both/neither → 422), and `AutoAssignResultDto` extends `BreakoutStateDto` with `placements: { participantId: string; roomId: string }[]` (the host receives **placements (who→where) but NOT** other participants' media tokens — each placed participant fetches their own from `GET …/me`, default-deny on the wire), with explicit `@ApiProperty({ type })` per contracts/breakout-lifecycle.md
- [X] T053 [US5] Create `apps/api/src/breakout/breakout-auto-assign.service.ts`: the pure `computeEvenDistribution(...)` helper (used by the service + tested by T051) + `autoAssign({ sessionToken, meetingId, strategy?, groups? })` — `requireHost`, require an OPEN session (else 409 `BREAKOUT_NOT_OPEN`), resolve the connected non-host participants from the 004 roster (`ParticipantMediaState`), compute the placement list (`EVEN` → `computeEvenDistribution` over the open rooms; `groups` → the supplied mapping, validating each `roomId` is an OPEN room in this session else 409 `BREAKOUT_CLOSED`), apply each placement via the **shared** membership write + `MediaServerPort` mint (reusing `BreakoutMembershipService` so it is the **same** model as manual — a per-placement guarded upsert + target-room credential), record `breakout.auto_assigned` (newValue: the placement list, ids only) + a `BreakoutEvent` ASSIGNED/MOVED per placement, publish a `breakoutState` delta + a `breakoutMoved` delta to each placed participant's identity room, return `AutoAssignResultDto`. A subsequent manual move (US2) overrides a placement (the row is last-write — FR-010). Raw `PrismaClient` org-claim scoping (depends on T028, T035)
- [X] T054 [US5] Add the auto-assign endpoint to the lifecycle controller `apps/api/src/breakout/breakout.controller.ts` (extend, PUBLIC) per contracts/breakout-lifecycle.md: `POST /session/:meetingId/breakouts/auto-assign` (`AutoAssignRequest`; 200 `AutoAssignResultDto`; 403 `BREAKOUT_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_CLOSED`; 422 `VALIDATION_FAILED`) — wire `BreakoutAutoAssignService` into `BreakoutModule` (depends on T053)

### API client regeneration (after US5 backend)

- [X] T055 [US5] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T054)

**Checkpoint**: US5 — the host auto-assigns participants across N breakouts (even distribution + supplied
grouping) producing the **same** membership/credential model as manual assignment; a manual move overrides; the
action + placements recorded; **no** conditional/self-selection surface ships — the SC-007/SC-016 convenience
layer.

---

## Phase 8: User Story 6 — The host runs a timed breakout; everyone is auto-returned on expiry (Priority: P2) — V1 (server-authoritative idempotent timer)

**Goal**: The host gives the breakout session a time limit; the server runs an **authoritative countdown**;
members see the remaining time and, shortly before expiry, a **closing warning with a short grace period**;
the host can **extend** or **end early**; on expiry the server **auto-returns** everyone to the main room
(the same reliable return-all) **idempotently** — a missed/duplicated/overlapping tick never double-returns,
errors, or re-opens closed rooms, and a missed tick is recovered on the next run; **clients never own the
countdown**.

**Independent Test** (spec US6): start a breakout session with a short time limit; confirm members see the
countdown + a closing warning with a grace period before expiry; advance the schedule past expiry; confirm
everyone is auto-returned to main **idempotently** (a re-run/duplicated tick does not double-return or
error); confirm the host can extend (delaying auto-return) and end early (immediate return-all); confirm the
timer set/extend/expire/auto-return actions are recorded.

**Why after US3** (plan Phase 2 sequence): the timer-driven auto-return **reuses** the shared
`BreakoutReturnService.returnAll(...)` primitive US3 introduced (so the no-stranded + exactly-once guarantees
hold identically for manual and timed return). It is a `@nestjs/schedule` `@Cron` + `FOR UPDATE SKIP LOCKED`
sweeper modeled on 004's `SessionReconcileSweeper` / 006's `ChatRetentionSweeper`; **app.module.ts skips
`ScheduleModule.forRoot()` under `NODE_ENV==='test'`, so the sweeper is exercised by DIRECT invocation**
(`sweepDueTimers()`, the 006 pattern). **CRITICAL PATH (server-authoritative idempotent auto-return +
closing-warning + missed-tick recovery — Article X).**

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T056 [P] [US6] Integration test `apps/api/test/us6-breakout-timer-auto-return.spec.ts` (CRITICAL PATH, SC-008, FR-012/FR-013) — the sweeper is **invoked directly** (no `@Cron` wait; `BREAKOUT_TIMER_SWEEP_ENABLED=false`): **US6-AS1 (server-authoritative countdown)**: a host opens breakouts with `timer:{durationSec:300}` (or sets it via `PUT …/timer`) → the `BreakoutSession` carries `timerEndsAt`/`closingWarningAt`; `GET …/me` + `GET …/breakouts` report a `BreakoutTimerDto` with a server-computed `remainingSec` (clients do not own it); **US6-AS2 (closing-warning once, with grace)**: advance the clock past `closingWarningAt` (but before `timerEndsAt`) and invoke `sweepDueTimers()` → a `breakoutClosingWarning` delta to the **members' identity rooms** with a `graceSec`, and `warningEmittedAt` is set (idempotent guard — a second sweep does **not** re-warn); **US6-AS3 (auto-return on expiry)**: advance past `timerEndsAt` and `sweepDueTimers()` → all members auto-returned to main (the shared `returnAll`, `reason:'timer_expired'`), `breakout.timer_expired` + `breakout.returned_all` + `breakout.closed` recorded with **actorType=SYSTEM** + `BreakoutEvent` TIMER_EXPIRED/RETURNED_ALL/CLOSED, a `breakoutReturned` delta; **US6-AS4 (idempotent / exactly-once)**: invoking `sweepDueTimers()` **again** (a re-run / overlapping / duplicated tick) returns members **exactly once** — the guarded `OPEN→CLOSED` matches 0 rows on the second run → no error, no double-return, no re-open of closed rooms; a **missed tick** (the session whose `timerEndsAt` is already in the past when the first sweep runs) is **recovered** on that run (the claim predicate is `timerEndsAt <= now AND status=OPEN`); **US6-AS5 (extend / end-early)**: a host `PATCH /session/:meetingId/breakouts/timer { extendBySec:120 }` → auto-return fires at the **new** `timerEndsAt` (not the old — no premature return), `breakout.timer_extended` recorded (old→new); a host `DELETE …/breakouts` (end early) → immediate return-all (FR-013); a `PUT …/timer` set → `breakout.timer_set` recorded; a `DELETE …/breakouts/timer` (clear) keeps breakouts open with no auto-return; extending with no timer → 409 `BREAKOUT_NO_TIMER`; **US6-AS6 (untimed)**: with no timer, no auto-return runs and breakouts stay open until a manual return-all; non-host timer ops → 403 `BREAKOUT_NOT_PERMITTED` + recorded
- [X] T057 [P] [US6] Pure unit test `apps/api/test/breakout-timer-due.spec.ts` (SC-008, FR-012/FR-013) — exercise the side-effect-free timer computations: `computeTimerInstants(durationSec, now, closingWarningSec)` → `{ timerEndsAt, closingWarningAt }` (`closingWarningAt = timerEndsAt - closingWarningSec`, clamped ≥ now); `computeRemainingSec(timerEndsAt, now)` (≥0, server truth); and the sweeper claim predicates — a session is **warn-due** iff `status=OPEN AND closingWarningAt <= now AND warningEmittedAt IS NULL`; **return-due** iff `status=OPEN AND timerEndsAt <= now`; an **extend** rewrites `timerEndsAt` later (and re-arms the warning by clearing `warningEmittedAt` when the new warning instant is in the future) — pins the bucketing + idempotency-guard rules (a missed tick is still claimed; a re-run claims nothing) without a DB

### Backend implementation for User Story 6

- [X] T058 [P] [US6] Add the timer DTOs to `apps/api/src/breakout/dto/breakout.dto.ts` (extend): `SetTimerRequest` (`sessionToken`, `durationSec` 30..86400), `ExtendTimerRequest` (`sessionToken`, `extendBySec` 1..86400) per contracts/breakout-timer.md (the response reuses `BreakoutTimerDto` from T024; clear-timer reuses `CloseBreakoutsRequest`-style `{ sessionToken }`), with explicit `@ApiProperty({ type })`
- [X] T059 [US6] Create `apps/api/src/breakout/breakout-timer.service.ts` (set/extend/clear the server-authoritative timer — LWW): `setTimer({ sessionToken, meetingId, durationSec })` — `requireHost`, require an OPEN session (else 409 `BREAKOUT_NOT_OPEN`), compute `{ timerEndsAt, closingWarningAt }` via `computeTimerInstants` (using `BREAKOUT_CLOSING_WARNING_SEC` from env), **guarded LWW** update of the `BreakoutSession` timer columns (clearing `warningEmittedAt` so the warning re-arms), stamp `timerSetByAccountId`/`timerSetAt`, record `breakout.timer_set` (newValue `{ endsAt }`) + `BreakoutEvent` TIMER_SET, publish a `breakoutState` delta (the layout carries the new timer), return `BreakoutTimerDto`; `extendTimer({ sessionToken, meetingId, extendBySec })` — `requireHost`, require an OPEN session **with** a timer (else 409 `BREAKOUT_NO_TIMER`), add `extendBySec` to `timerEndsAt` (re-arm the warning), record `breakout.timer_extended` (old→new `endsAt`) + `BreakoutEvent` TIMER_EXTENDED, publish `breakoutState`, return `BreakoutTimerDto`; `clearTimer({ sessionToken, meetingId })` — `requireHost`, require an OPEN session, null the timer columns (breakouts stay open until manual return-all), record `breakout.timer_set` (newValue `{ endsAt:null }`), publish `breakoutState`, return `{ timer:null }`. This service is also called by `BreakoutService.openBreakouts` when a `timer` is supplied at open. Raw `PrismaClient` org-claim scoping (depends on T027, T057)
- [X] T060 [US6] Create the breakout-timer controller `apps/api/src/breakout/breakout-timer.controller.ts` (PUBLIC, token-verified in-handler) per contracts/breakout-timer.md: `PUT /session/:meetingId/breakouts/timer` (`SetTimerRequest`; 200 `BreakoutTimerDto`; 403 `BREAKOUT_NOT_PERMITTED`; 409 `BREAKOUT_NOT_OPEN`), `PATCH /session/:meetingId/breakouts/timer` (`ExtendTimerRequest`; 200 `BreakoutTimerDto`; 403 `BREAKOUT_NOT_PERMITTED`; 409 `BREAKOUT_NOT_OPEN`/`BREAKOUT_NO_TIMER`), `DELETE /session/:meetingId/breakouts/timer` (`{ sessionToken }`; 200 `{ timer:null }`; 403 `BREAKOUT_NOT_PERMITTED`; 409 `BREAKOUT_NOT_OPEN`) — note **end-early is NOT a timer endpoint** (it is `DELETE /session/:meetingId/breakouts`, the US3 return-all); wire `BreakoutTimerService` into `BreakoutModule` (depends on T059)
- [X] T061 [US6] Create the breakout-timer sweeper `apps/api/src/breakout/breakout-timer.sweeper.ts` (`@nestjs/schedule` `@Cron(EVERY_MINUTE)`, gated by `BREAKOUT_TIMER_SWEEP_ENABLED`, modeled on 004's `SessionReconcileSweeper` / 006's `ChatRetentionSweeper`): a directly-invocable `sweepDueTimers()` doing three `FOR UPDATE SKIP LOCKED` claims per run — **(1) closing-warning**: OPEN sessions where `closingWarningAt <= now AND warningEmittedAt IS NULL` → set `warningEmittedAt` (idempotent guard) + publish a `breakoutClosingWarning` delta to the members' identity rooms (FR-013); **(2) auto-return**: OPEN sessions where `timerEndsAt <= now` → call the **shared** `BreakoutReturnService.returnAll({ session, actor:SYSTEM, reason:'timer_expired' })` (guarded `OPEN→CLOSED`, every membership→`roomId=null`, every room CLOSED — **exactly-once**; a duplicate tick matches 0 rows; a missed tick is claimed by the `timerEndsAt <= now AND status=OPEN` predicate; never re-opens closed rooms, Article X) + record `breakout.timer_expired` (SYSTEM); **(3) parent ended**: OPEN sessions whose parent `MediaSession.endedAt IS NOT NULL` → `returnAll({ reason:'parent_ended' })` so a breakout never outlives its parent (FR-002). Emit a per-run heartbeat Pino log (`{ sweeper:'breakout-timer', ranAt, warned, returned }`) so a missed tick is detectable (Article X health-monitoring). Register the sweeper in `BreakoutModule`. **Tests invoke `sweepDueTimers()` directly** (the harness skips `ScheduleModule.forRoot()` under `NODE_ENV==='test'`) (depends on T041, T059)

> No API client regeneration for the **sweeper** (T061) — it has **no HTTP surface** (server-scheduled,
> Article X); its only client-visible effect is the `breakoutClosingWarning`/`breakoutReturned` socket deltas
> + the timer/closed state in the existing reads. The timer **endpoints** (T060) are covered by the US6 regen.

- [X] T062 [US6] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (for the three new timer endpoints); verify `pnpm -r typecheck` green (depends on T060)

**Checkpoint**: US6 — a timed breakout runs a server-authoritative countdown, fires a closing-warning once
(grace) before expiry, and on expiry the sweeper auto-returns everyone **exactly once** (idempotent across
re-run/overlap/missed-then-recovered ticks, never double-returning/erroring/re-opening) via the shared
return-all primitive; extend delays + end-early returns now; all timer actions recorded (SYSTEM on
auto-return); untimed breakouts stay open until manual return — the SC-008 compliance spine (Article X). The
sweeper also closes a breakout whose parent session ended (no breakout outlives its parent).

---

## Phase 9: User Story 7 — Members of a breakout chat privately within that breakout (Priority: P2) — V1 (reuses feature 006 via the scope seam)

**Goal**: Within a breakout, its members exchange **text chat scoped to that breakout** — a private channel
for the small group — by **reusing feature 006's chat scoped to the breakout channel** (via the
`BreakoutChatScopePort` seam); only the breakout's members (and a host/assistant who has joined it, visibly)
see this chat; it is **not** visible to the main room or other breakouts; the chat's own retention/tombstone/
record rules (006) apply; this feature **does not re-implement chat** — the breakout channel is the **scope**
passed to 006; and when the 006 scope seam is unavailable, breakout media/membership still function and chat
attaches when the seam lands (safe degradation).

**Independent Test** (spec US7): place two participants in a breakout (US1) with the chat seam scoped to the
breakout; confirm a message posted in the breakout is delivered to the breakout's members and **not** to the
main room or another breakout; confirm a non-member (and a host who has not joined) does not see the breakout
chat; confirm the chat uses 006's model (the breakout channel is a scope passed to 006), not a
re-implementation here; confirm safe degradation when the seam is the no-op default.

**Why after the V1 core** (plan + tasks note: breakout chat is a thin scoping layer on 006): breakout-scoped
chat is **feature 006's chat scoped to the breakout** via a seam — this feature owns no chat store. It
depends on the breakout **membership** (US1) as the delivery scope (the per-identity-room mechanism the 006
gateway already provides) and is independently testable by binding the `BreakoutChatScopePort` to a stub.
**The 006 model is reused; no chat store is built here (FR-014).**

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T063 [P] [US7] Integration test `apps/api/test/us7-breakout-chat-scope.spec.ts` (SC-009, FR-014) — with the `BreakoutChatScopePort` bound to a **stub** that reports the breakout channel available and resolves a breakout's current member identity keys: **US7-AS1 (member-scoped delivery)**: a message posted in a breakout (via the 006 chat path scoped to the breakout channel) is delivered to **that breakout's members' identity rooms only** (the per-identity mechanism) — assert the main room and another breakout's members do **NOT** receive it; **US7-AS2 (non-member excluded)**: a non-member (another participant, and a host who has **not** joined) does **not** see the breakout chat (membership-scoped, server-side, consistent with 006's scope rules); **US7-AS3 (visible observer sees it)**: a host/assistant who has visibly observe-joined the breakout (US4) **does** see the breakout chat (they are now a member); when they leave, they no longer see it (access ends with membership); **US7-AS4 (access ends with membership)**: a participant moved out of the breakout (US2) or returned to main (US3) loses access to the breakout chat with their membership (consistent with the media confidentiality rule); **US7-AS5 (006 owns the model)**: assert this feature does **not** create a chat store — the breakout channel is the **scope** passed to 006 (assert no new chat table/row is written by the breakout module; the seam is the only integration point); **US7-AS6 (safe degradation)**: with the **default** `UnavailableBreakoutChatAdapter` (`channelAvailable:false`), breakout media/membership still function (open/assign/move/return all pass) and breakout chat simply is not available — **no error**, and it attaches when the seam is bound

### Backend implementation for User Story 7

- [X] T064 [US7] Wire the `BreakoutChatScopePort` into the breakout module's read/state surface in `apps/api/src/breakout/breakout.service.ts` (+ `breakout.mappers.ts`): when projecting `MyBreakoutPlacementDto`/`BreakoutStateDto`, surface a `chatScope: { available: boolean; channelKey: string | null }` derived from `BreakoutChatScopePort.scopeFor(meetingId, roomId)` (available only when the caller is in a breakout **and** the 006 seam reports the channel available — FR-014) so the frontend knows whether to render the breakout chat; the **delivery** itself reuses the gateway's existing per-identity `chatPrivate` mechanism scoped to the breakout's current member identity keys (the port resolves the membership set), so **no chat store is created here** (006 owns storage/retention/tombstone — the breakout channel is the scope passed to 006). Add the `chatScope` field to the relevant DTOs (T024 extend) with explicit `@ApiProperty({ type })`. The default `UnavailableBreakoutChatAdapter` makes this a safe no-op (`available:false`) until 006 adds breakout-channel scope (depends on T019, T027, T025, T029)

### API client regeneration (after US7 backend)

- [X] T065 [US7] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json` (the `chatScope` field on the placement/state DTOs); verify `pnpm -r typecheck` green (depends on T064)

**Checkpoint**: US7 — breakout-scoped chat is **feature 006's chat scoped to the breakout channel** via the
`BreakoutChatScopePort` seam: member-scoped delivery (members + a visible observer only, never the main room
or another breakout), access ends with membership, **no chat store built here**, and safe degradation when
the seam is the no-op default — the SC-009 scoping layer. (When 006 adds breakout-channel scope, the adapter
binds without reshaping 007.)

---

## Phase 10: User Story 8 — A breakout inherits the main room's recording, consent, and sharing posture (Priority: P2) — V1

**Goal**: A session that was being recorded (or required consent, or restricted who may share) does **not**
lose that posture when the host opens breakouts: each breakout **inherits the main room's policies by
default** — the recording posture (008), the consent requirement (012), and the sharing permission posture
(005) **carry down**; this feature does **not** invent a separate per-breakout policy and exposes **no**
control that weakens the parent; when an owning-feature seam is unavailable, breakouts behave with a **safe
non-weakening default** (full inheritance attaches when the owning feature lands).

**Independent Test** (spec US8): configure a parent session's posture (recording on / consent required /
sharing restricted — via the owning-feature seams, mocked); open breakouts; confirm each breakout reports the
**inherited** posture (recorded carries down, consent carries down, sharing carries down) rather than a
reset/weaker posture; confirm this feature exposes **no** separate per-breakout policy control that would
override the inheritance; confirm a safe non-weakening default when a seam is absent.

**Why after US7** (plan + tasks note: inheritance is V1, depends on 005/008/012 via seams): policy
inheritance is a **read-through** of the parent posture (no per-breakout policy column) — it depends on the
`RecordingInheritancePort` (008) + `ConsentInheritancePort` (012) seams shipped in Foundational + the
parent's 005 `ScreenSharePermissionMode` (read directly), surfaced via the `BreakoutPolicyReader` (T026). It
is independently testable by stubbing the seams to a parent posture and asserting the inherited
`InheritedPolicyDto`. **No per-breakout policy is invented (FR-019/FR-020).**

### Tests for User Story 8 (write FIRST — must fail before implementation)

- [X] T066 [P] [US8] Integration test `apps/api/test/us8-breakout-policy-inheritance.spec.ts` (SC-010, FR-019/FR-020) — with the `RecordingInheritancePort`/`ConsentInheritancePort` stubbed to a parent posture and the parent 005 `ScreenShareState.permissionMode` seeded: **US8-AS1 (recording carries down)**: with `recordingStateFor → { recordingActive:true }`, opening breakouts → each breakout's `BreakoutStateDto.inheritedPolicy.recordingActive === true` (the recorded posture carries down; the indicator/capture stay 008's) — moving into a breakout does **not** drop it; **US8-AS2 (consent carries down)**: with `consentStateFor → { consentRequired:true }`, the breakout's `inheritedPolicy.consentRequired === true` (the requirement carries down; capture stays 012's); **US8-AS3 (sharing carries down)**: with the parent `permissionMode = 'HOST_ONLY'` (or `EXPLICIT_GRANT`), the breakout's `inheritedPolicy.sharePermissionMode` equals the parent's (who may share is inherited; the share lifecycle stays 005's); **US8-AS4 (no per-breakout override)**: assert there is **no** breakout endpoint/field that sets a per-breakout recording/consent/sharing policy (the `inheritedPolicy` is **read-through** only — a host cannot weaken the parent posture through any breakout surface); **US8-AS5 (safe non-weakening default)**: with the **default** `NoRecordingInheritanceAdapter`/`NoConsentInheritanceAdapter` (008/012 not built) and no parent share state, the breakout reports the safe non-weakening default (`recordingActive:false`, `consentRequired:false`, `sharePermissionMode:'HOST_ONLY'`) without error, and full inheritance attaches when the owning feature lands — assert the breakout never invents a **weaker** posture than the parent
- [X] T067 [P] [US8] Pure unit test `apps/api/test/breakout-policy-reader.spec.ts` (SC-010, FR-019/FR-020) — exercise `BreakoutPolicyReader.readInheritedPolicy` against stubbed ports: it returns exactly the parent posture the seams report (recording/consent) + the parent's 005 share mode (read); with the default adapters it returns the safe non-weakening default; assert the reader exposes **no setter** (read-through only — it cannot weaken the parent) — pins FR-020 without a full HTTP boot

### Backend implementation for User Story 8

- [X] T068 [US8] Confirm/extend the `inheritedPolicy` wiring across `apps/api/src/breakout/breakout.service.ts` + `apps/api/src/breakout/breakout-membership.service.ts` + `apps/api/src/breakout/breakout-policy.reader.ts` (the `BreakoutPolicyReader` from T026 already reads the three seams): ensure `BreakoutService.openBreakouts` + `getState` + `BreakoutMembershipService` `GET …/me` all surface the **inherited** `InheritedPolicyDto` (recording/consent read-through ports + the parent 005 share mode), and that **no** breakout write path in `apps/api/src/breakout/dto/breakout.dto.ts` accepts a recording/consent/sharing policy argument (FR-020 — the inheritance is the only surface). No new endpoint; this task verifies the read-through is consistently surfaced across the lifecycle/membership reads and adds the assertion that no per-breakout policy column/DTO field exists (depends on T026, T027, T029)

> No API client regeneration for US8 — the `inheritedPolicy` shape shipped on `BreakoutStateDto` in US1
> (T024/T032); US8 only **binds the seam values** into it (no new operation/field). If T064's `chatScope` or
> any DTO field changed the schema, the US7 regen already covered it.

**Checkpoint**: US8 — each breakout **inherits** the parent's recording/consent/sharing posture by default
(carries down, read-through via the 008/012 seams + the parent 005 share mode), with **no** per-breakout
policy control that weakens the parent and a safe non-weakening default when a seam is absent — the SC-010
compliance-inheritance guarantee. **The complete V1 backend.**

---

## Phase 11: Realtime — the four `/session` breakout push events (reuses the 004 gateway + the 006 per-identity room)

**Purpose**: Emit the four committed breakout deltas on the **existing** 004 `/session` socket.io gateway
(push-only); membership-scoped events (`breakoutMoved`/`breakoutClosingWarning`/`breakoutReturned`) go to the
**per-identity socket rooms** (the room join the 006 handshake already added — reused here, no new
handshake), and the layout (`breakoutState`) goes to the whole room (+ the membership map to the staff room
only). The four `SessionRealtimePort` methods shipped in Foundational (T017/T018) so the services already
publish through the port; this phase implements the gateway emitters + extends the web socket hook to
invalidate the breakout caches on each delta. No new namespace, no new client→server message, no new
authorization surface (the 004/006 handshake/room-join covers breakouts).

**Why after the REST plane** (plan: "extend the `/session` gateway with the breakout push events"): the
gateway re-emits committed REST deltas; it carries no mutations. Tests use the recording adapter (T018), so
the suite never opens a socket.

- [X] T069 [P] Extend the gateway `apps/api/src/media/media.gateway.ts` (the default `SessionRealtimePort` adapter): implement the four breakout emitters per contracts/breakout-realtime.md — `breakoutState` → `session:breakout_state` to `session:<meetingId>` (the layout) **plus** a copy carrying the `membershipMap` to `session:<meetingId>:staff` only (host detail; **no** membership map on the public channel, FR-015); `breakoutMoved` → `session:breakout_moved` to each affected participant/observer's identity room only (`identityRoom(meetingId, key)` — the existing helper); `breakoutClosingWarning` → `session:breakout_closing_warning` to the members' identity rooms; `breakoutReturned` → `session:breakout_returned` to the returned members' identity rooms (or `session:<meetingId>` when `recipientKeys` is null — the whole-room layout flip); **null-guard every emit** (`server` is undefined in unit tests that bind the recording adapter — the 004/005/006 pattern). **No handshake change** — the per-identity room join was added by 006 and is reused; no breakout mutation is accepted over the socket
- [X] T070 [P] Gateway breakout-emit unit test `apps/api/test/breakout-gateway.spec.ts` (SC-013, FR-015/FR-016) — against the gateway with a mocked `server`: assert `breakoutState` emits the layout to `session:<meetingId>` and the **membership map only** to `session:<meetingId>:staff` (a non-staff socket never receives the map); `breakoutMoved`/`breakoutClosingWarning` emit **only** to the affected/member identity rooms (assert a non-member identity room receives nothing — the server-side membership scope, SC-005); `breakoutReturned` emits to the identity rooms or the whole room per the null flag; every emit is null-safe when `server` is undefined; the payloads are PII-minimal (display name + ids + state, never breakout content) (depends on T069)
- [X] T071 [P] Create the web breakout socket integration in `apps/web/src/hooks/use-session-socket.ts` (extend): handle the four new breakout push events (`session:breakout_state`, `session:breakout_moved`, `session:breakout_closing_warning`, `session:breakout_returned`) by **invalidating the relevant TanStack Query cache** (the breakout-state + my-placement queries) so the room views refetch the authoritative `GET …/breakouts` + `GET …/breakouts/me` (the socket is a push hint; REST reconciles — the 004/005/006 `use-session-socket` pattern); on `breakout_moved`/`breakout_returned` the participant refetches `GET …/breakouts/me` to obtain the **target-room credential** (the token is never on the socket) and triggers the `lib/livekit` room switch; add breakout socket fixtures to `apps/web/src/test/msw.ts` (or a sibling socket-fixtures util) so component tests stay on MSW + fixtures, no live socket
- [X] T072 [P] Web breakout socket-hook component test `apps/web/src/pages/session/breakout-socket.test.tsx` (or extend `session-socket.test.tsx`) (SC-013) — a simulated `session:breakout_state` delta invalidates the breakout-state cache so the layout updates; a `session:breakout_moved` delta (to the viewer's identity) triggers a `GET …/breakouts/me` refetch + the mocked `lib/livekit` room switch; a `session:breakout_closing_warning` surfaces the grace warning; a `session:breakout_returned` clears the breakout UI + rejoins main; disabling the socket falls back to the REST poll (reconcile, no duplicate/loss) — via fixtures, no live socket (depends on T071)

**Checkpoint**: the four breakout push events ride the existing `/session` gateway (per-identity-room scoping
for membership-scoped events, the layout to the whole room + the membership map to staff only), the web hook
reconciles by cache-invalidation + drives the `lib/livekit` room switch on a move/return, and the REST poll
fallback is intact — server-authoritative breakout state propagated to all entitled participants (the SC-013
path), provable via fixtures with no live socket/SFU.

---

## Phase 12: Frontend — the breakout panel (host) + the in-breakout banner (participant) (US1–US8)

**Purpose**: The consolidated web room surface for the backend stories — the host breakout panel (create/name
rooms, assign/move via roster list / drag, auto-assign, return-all, the timer + countdown, the visible
observe-join) and the participant in-breakout banner (which breakout, the countdown + closing-warning, the
returning-to-main notice — **announced via an `aria-live` region** and **focus-managed across the room
switch**), plus the breakout TanStack Query hooks and the `lib/livekit` room-switch helper. This follows the
plan's Phase 1 frontend mapping. Each surface is tagged by the story it serves; frontends consume
`@repo/api-client` only (Article XIX) and mock HTTP via MSW from the OpenAPI contract (Article XX); the
session socket is mocked at the hook boundary and the LiveKit client is mocked at the `lib/livekit` boundary
so no live socket/media runs.

- [X] T073 [US1] Create the breakout-control hook `apps/web/src/hooks/use-breakouts.ts` (TanStack Query, control endpoints over `@repo/api-client` only): the state query (`GET /session/:meetingId/breakouts`) + the my-placement query (`GET …/breakouts/me`) + mutations for open (`POST …/breakouts`), create-room (`POST …/breakouts/rooms`), assign (`POST …/assign`), move (`POST …/move`), auto-assign (`POST …/auto-assign`), observe (`POST …/observe`), return-all (`DELETE …/breakouts`), and the timer (`PUT`/`PATCH`/`DELETE …/breakouts/timer`); extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the `/session/.../breakouts*` operations (single mock layer) (depends on T032, T037, T043, T049, T055, T062, T065)
- [X] T074 [P] [US1] Extend `apps/web/src/lib/livekit.ts` with a `switchRoom(serverUrl, token)` helper (mockable at the `lib/livekit` boundary — the 005 pattern): leave the current SFU room and join the target room with the breakout target-room credential (or rejoin the main room with the 004 token on return); with `LIVEKIT_URL` empty / `serverUrl` null it renders "media plane unavailable" and never opens a real join (the 004 behavior); the helper is the **only** place the breakout media plane is touched, mocked in all tests
- [X] T075 [US1] Create the host breakout panel `apps/web/src/pages/session/breakout-panel.tsx` (the create/assign/move slice + the panel shell extended by later stories): render a panel (host-only, gated by the session role) to **create + name** rooms (≥2), a **roster** of connected participants with **assign/move** controls (a button or drag to a room — the move/assign mutation), and the breakout layout (rooms + member counts + the host membership map from `GET …/breakouts`); a `session:breakout_state` socket delta (via `use-session-socket`) invalidates the state cache; mount the panel in the existing `apps/web/src/pages/session/room.tsx` (no new route — breakouts are in-room); the panel is keyboard-operable (depends on T073, T074)
- [X] T076 [P] [US1] Create the participant in-breakout banner `apps/web/src/pages/session/breakout-banner.tsx` (the participant surface): render which breakout the caller is in (from `GET …/breakouts/me`), the breakout's `roomMembers` roster (**including any visible OBSERVER** — the host/assistant is shown present, FR-016), and drive the `lib/livekit` `switchRoom` on a `session:breakout_moved` delta (fetch the target-room credential from `GET …/breakouts/me`); announce **"you have been moved to <room>"** via an `aria-live` region and **manage focus across the room transition** so a screen-reader user is not lost (WCAG 2.2 AA, FR-026); mount in `room.tsx` (depends on T073, T074)
- [X] T077 [P] [US5] Extend `apps/web/src/pages/session/breakout-panel.tsx` with the **auto-assign** affordance (host): an "auto-assign" control offering **even distribution** (and a supplied-grouping mode if surfaced) that calls `POST …/auto-assign` and reflects the resulting placements in the layout; no conditional/self-selection affordance is present (SC-016); keyboard-operable (depends on T075)
- [X] T078 [P] [US3] Extend `apps/web/src/pages/session/breakout-panel.tsx` with the **return-all** affordance (host): an "end breakouts / return all" control calling `DELETE …/breakouts` that returns everyone to main + clears the panel's open state on the `session:breakout_returned` layout flip; keyboard-operable (depends on T075)
- [X] T079 [P] [US6] Extend `apps/web/src/pages/session/breakout-panel.tsx` + `breakout-banner.tsx` with the **timer + countdown**: the host panel shows the countdown (server `remainingSec`) with **set / extend / clear** + **end-early** (the return-all) controls (`PUT`/`PATCH`/`DELETE …/breakouts/timer` + `DELETE …/breakouts`); the participant banner shows the countdown and, on a `session:breakout_closing_warning` delta, a **closing-warning with the grace window** — announced via the `aria-live` region; the countdown is rendered from server truth (the client never owns it); keyboard-operable (depends on T075, T076)
- [X] T080 [P] [US4] Extend `apps/web/src/pages/session/breakout-panel.tsx` with the **visible observe-join** affordance (host/assistant): a "join to observe" control on a room calling `POST …/observe` (re-credentialed via `lib/livekit` `switchRoom`); the host appears as an OBSERVER in that breakout's roster (the participant banner already surfaces observers — the host's presence is **visible**, never hidden, FR-016); keyboard-operable (depends on T075, T076)
- [X] T081 [P] [US8] Extend `apps/web/src/pages/session/breakout-panel.tsx` + `breakout-banner.tsx` with the **inherited-policy display** (read-only): show the breakout's inherited recording/consent/sharing posture from `inheritedPolicy` (e.g. a recording indicator inherited from the parent) — **read-only**, with **no** per-breakout policy control (the posture is inherited, never set here, FR-020); a non-color cue for the recording posture (WCAG 2.2 AA) (depends on T075, T076)
- [X] T082 [US1] Wire all US1–US8 breakout i18n keys into `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` under a `session.breakout.*` namespace (create/name rooms, the roster + assign/move, auto-assign, return-all / end-breakouts, the timer set/extend/clear + countdown + closing-warning + grace, "you have been moved to <room>", "returning to the main room", the observe-join, the inherited-policy labels) — **no hardcoded strings** (cross-cutting, FR-025); participant-facing labels default to the tele-therapy vocabulary (e.g. "Practitioner" for HOST, "private moment" framing) per Article II + the MVP-vertical standing decision, niche-aware relabel deferred to the 011 template/i18n seam (depends on T075, T076, T077, T078, T079, T080, T081)
- [X] T083 [P] [US1] Create the breakout a11y spec `apps/web/src/pages/session/breakout-a11y.test.tsx` (SC-015, FR-026) — RTL + MSW + mocked socket + mocked `lib/livekit`: every breakout control (create/name, assign/move, auto-assign, return-all, timer, observe) is **keyboard-operable**; room transitions (**moved-to-room**, **closing-warning/grace**, **returning-to-main**) are announced to assistive technology via an **ARIA live region**; **focus is managed across a room switch** so a screen-reader user is not lost when re-credentialed; nothing relies on color/motion alone (the recording posture carries a non-color cue); en+hi strings resolve (no hardcoded literals)
- [X] T084 [P] [US1] Create the breakout-panel + banner component spec `apps/web/src/pages/session/breakout.test.tsx` (RTL + MSW from the OpenAPI contract + mocked session socket + mocked `lib/livekit`) covering the US1–US8 surfaces: the host panel creates/names rooms + assigns/moves (calls the generated client) + auto-assigns + returns-all + sets/extends the timer + observe-joins; the participant banner shows the breakout + roster (incl. a visible observer) + countdown + closing-warning, switches rooms on a `breakout_moved` delta (mocked `switchRoom`), and clears on `breakout_returned`; a tombstoned/closed breakout renders correctly; the inherited-policy display is read-only with no per-breakout control; **no** conditional/self-selection affordance is present (SC-016); all over the generated client + MSW + mocked socket/media, accessible + i18n'd (depends on T082)

**Checkpoint**: the web room presents the full breakout surface — the host panel (create/name, assign/move,
auto-assign, return-all, timer + countdown, visible observe-join, read-only inherited-policy display) and the
participant banner (which breakout, roster incl. visible observers, countdown + closing-warning + grace,
move/return announcements) — all over the generated client + MSW + mocked socket + mocked `lib/livekit`,
accessible and i18n'd (the SC-005/SC-015 paths).

---

## Phase 13: Admin — the read-only breakouts view (staff surface)

**Purpose**: Surface a **read-only** "breakouts open + the membership map" view on the admin session view,
from the host breakout read (the staff copy of `GET …/breakouts` / the staff-room `breakoutState` delta). The
004/005/006 admin staff-view pattern; no new write surface.

- [~] T085 [US1] DEFERRED (no contract endpoint) — Create the admin breakout hook `apps/admin/src/hooks/use-breakouts-admin.ts` (TanStack Query over `@repo/api-client`): a query reading the breakout state (open breakouts + the membership map) for a session via the host read (org-scoped staff context); add the operation handlers to the admin MSW layer; the view is **read-only** (no breakout control from admin) (depends on T032). **BLOCKED**: the 007 backend (T027–T031) shipped only the **token-verified public** host read `GET /session/:meetingId/breakouts` (Bearer a meeting **session** token). It did **not** expose an **org-scoped admin** breakout endpoint (e.g. `GET /orgs/{orgId}/session/{meetingId}/breakouts` via `TenantPrismaService`, the 004 `/roster` pattern — the only org-scoped session op in `apps/api/openapi.json` is `/roster`). The admin SPA authenticates with an org/account session, not a meeting session token, so there is **no generated operation** it can consume. Per Article XIX (generated client only; no hand-written request types) and the strict-scope rule (the frontend stage must not invent a backend capability), this hook cannot be wired. **To unblock**: feature 007 backend adds an org-scoped staff breakout-read controller (the plan's "TenantPrismaService for the staff read" + the Structure-diagram `apps/admin/.../sessions` line) and regenerates `@repo/api-client`; the hook + panel then drop in unchanged.
- [~] T086 [US1] DEFERRED (depends on T085) — Extend the admin session view `apps/admin/src/pages/sessions/index.tsx` (read-only) with the **breakouts** panel: show whether breakouts are open, the rooms + member counts, and the **membership map** (who→where, incl. any visible OBSERVER) from `use-breakouts-admin`; add the breakout i18n keys to `apps/admin/src/locales/en.ts` + `apps/admin/src/locales/hi.ts` (no hardcoded strings); keyboard-operable; **no** content (media/chat bodies) is shown — membership/state only (FR-018) (depends on T085). **BLOCKED** on the same missing org-scoped admin breakout endpoint as T085 (the membership map is host-read-only on the wire; no admin contract operation exists to surface it).

**Checkpoint**: an admin/staff member sees a read-only "breakouts open + membership map" view on the session
view (tenant-isolated, membership/state only, no content) — the admin surface for breakout oversight.

---

## Phase 14: Polish & Cross-Cutting Concerns

**Purpose**: The cross-cutting authorization (default-deny) + tenant-isolation + audit-coverage suites, the
seam tests, the i18n/a11y completeness pass, the FR-027 V2-extensibility assertion, the deferred-dependency
closure note, the quickstart walkthrough, and the final full gate.

- [X] T087 [P] Breakout authorization (default-deny) suite `apps/api/test/breakout-authz.spec.ts` (CRITICAL PATH, SC-011, FR-004) — **default-deny across EVERY control** (open / create-room / assign / move / return-all / auto-assign / set-timer / extend-timer / clear-timer / observe): a non-permitted attempt (a non-host participant token; a guest token; an assistant without the observe permission for `observe`) is **blocked with a clear reason and recorded** (`breakout.action_denied` + `BreakoutEvent` ACTION_DENIED, carrying the attempted action + reason); assert **every** control is authorized **server-side** so a manipulated client cannot bypass it (a raw call without host authority is refused); assert the denial path leaves state **unchanged** (nothing opened/placed/moved/returned/timed); structure the suite around the full control list so a future new control without a default-deny gate surfaces
- [X] T088 [P] Breakout tenant + meeting isolation suite `apps/api/test/breakout-tenant-isolation.spec.ts` (CRITICAL PATH, SC-014, FR-022) — two orgs (and two meetings within an org) seeded; **every** breakout surface (open, read state, create-room, assign, move, return-all, auto-assign, my-placement, observe, the three timer ops, and the admin staff read) returns 403/404/empty/refused for a foreign org **or** a foreign meeting — cross-tenant/cross-meeting ids indistinguishable from nonexistent across all four new tenant-owned models; a **host** cannot open/assign/move/return/observe/time **another** host's meeting's breakouts; the membership-scoped reads never leak another org's/meeting's breakout state, credential, timer, or record on any surface or on the wire (the per-identity socket scoping); no breakout/room/membership/timer/event of one org/meeting is visible or actionable by another (FR-022/SC-014)
- [X] T089 [P] Breakout audit-coverage + append-only suite `apps/api/test/breakout-audit-coverage.spec.ts` (CRITICAL PATH, SC-012, FR-023/FR-018) — exercise **every** trust-relevant breakout action and assert each emits through the **existing** `AuditRecorder`/`AuditPort` with **actor-or-`SYSTEM`, target (meeting/breakout/room/participant), action, before/after where applicable (source→target room, old→new timer), timestamp, and a correlation id**: `breakout.opened`/`breakout.room_created`/`breakout.assigned`/`breakout.moved` (source→target)/`breakout.returned_all` (manual + timer SYSTEM)/`breakout.closed`/`breakout.auto_assigned` (placements)/`breakout.timer_set`/`breakout.timer_extended`/`breakout.timer_expired` (SYSTEM)/`breakout.observer_joined`/`breakout.observer_left`/`breakout.action_denied`; assert a **timer-driven** auto-return carries `actorType=SYSTEM` (not a participant); assert **records carry no content** — no media/chat body in any `BreakoutEvent`/`AuditEvent` payload (only ids/types/room/timer before-after, FR-018); assert a `GET …/breakouts/me` self-read emits **NO** audit event (not trust-relevant); assert there is **no application path** to update or delete a `breakout.*` `AuditEvent` or a `BreakoutEvent` (append-only; storage hardening is 009 — the app never mutates a record); structure the suite around `BREAKOUT_ACTIONS` so a future gap surfaces
- [X] T090 [P] Breakout audit-catalog completeness test `apps/api/test/breakout-audit-catalog.spec.ts` (SC-012) — assert every action string in `BREAKOUT_ACTIONS` (`packages/shared/src/audit.ts`) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/breakout-events.ts`) and is in the recorder's `KNOWN_ACTIONS` allowlist (T015), and that `breakout.read` is **deliberately absent** (a self-read is not audited) — guaranteeing SC-012 has no silent gaps and no accidental over-auditing as the feature grows (depends on T014 + all backend phases)
- [X] T091 [P] Breakout seam tests `apps/api/test/breakout-seams.spec.ts` (SC-009/SC-010, FR-014/FR-019/FR-020) — assert the three cross-feature ports are consumed with safe **non-weakening** defaults and are **replaced, not rebuilt**, when their owning feature lands: the `BreakoutChatScopePort` default (`UnavailableBreakoutChatAdapter` → `channelAvailable:false`; breakout media/membership work without chat — proven with US7's stub binding); the `RecordingInheritancePort` default (`NoRecordingInheritanceAdapter` → `recordingActive:false`, never weakening; a bound stub carries the parent posture down — US8); the `ConsentInheritancePort` default (`NoConsentInheritanceAdapter` → `consentRequired:false`, never weakening; a bound stub carries the requirement down — US8); and that binding a non-default stub flows the inherited posture/chat scope through **without reshaping** the breakout model (the seam is present and a drop-in replacement)
- [X] T092 [P] Breakout V2-extensibility (FR-027 / SC-016) assertion test `apps/api/test/breakout-extensibility.spec.ts` — assert the breakout/membership/credential/timer/record model accommodates a future **breakout-templates** (saved named layouts) + **conditional/rule-based or self-selection assignment** layer **without reshaping**: the `BreakoutEventType` enum is open (a template/conditional-assignment event attaches additively — a new event type), the membership model is identical for a conditional/template-driven placement (a placement is a `BreakoutMembership` row regardless of how it was decided), and **no** breakout-template or conditional-assignment/self-selection behavior/affordance exists at MVP/V1 (no saved-layout endpoint, no attribute/score/condition input, no participant self-selection endpoint — assignment is host-driven manual + simple group auto only) — the design-review proof that the seam is present and unused (no partial V2 surface ships, FR-011/FR-027/SC-016)
- [X] T093 [P] i18n completeness pass: every new breakout string resolves from `apps/web/src/locales/{en,hi}.ts` — no hardcoded literals (the en+hi `session.breakout.*` namespaces are complete and symmetric; the panel/banner use `t(...)` exclusively, asserted by `breakout-a11y.test.tsx` "strings resolve from i18n"; cross-cutting, FR-025); participant-facing labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, with niche-aware relabel deferred to the 011 template/i18n seam; the breakout model (the session/room/member-role/event-type enums) stays invariant across verticals (relabel = i18n only). NOTE: the `apps/admin/.../locales` breakout keys are part of the **deferred** admin surface (T085/T086 — no contract endpoint); they attach when that surface lands.
- [X] T094 [P] WCAG 2.2 AA review on the **web** breakout surfaces — `apps/web/src/pages/session/breakout-panel.tsx` (create/name, assign/move roster, auto-assign, return-all, timer, observe, inherited-policy display) + `apps/web/src/pages/session/breakout-banner.tsx` (which breakout, roster incl. visible observers, countdown + closing-warning, move/return): every control has an accessible name (`<label>`/`aria-label`) and is **keyboard-operable** (native `button`/`input`/`select` — no div-handlers), **focus is managed across a room transition** (the banner moves focus to the `tabIndex={-1}` heading on a placement change so a screen-reader user is not lost when re-credentialed), room transitions (**moved-to-room**, **returning-to-main**) are **announced** via an `aria-live="assertive"` region and the **closing-warning/grace** via an `aria-live` `role="alert"`, and nothing relies on color alone (the recording posture carries a non-color textual cue). Verified by `breakout-a11y.test.tsx` (keyboard-operability, the live-region announcement + focus move, the assertive closing-warning, the non-color recording cue). The `apps/admin/.../sessions` breakouts panel is part of the **deferred** admin surface (T085/T086).
- [X] T095 Verify the deferred-dependency seams are recorded and testable: add/confirm focused notes/tests that the `BreakoutChatScopePort` (006, no-op `channelAvailable:false` default — proven by T063/T091), the `RecordingInheritancePort` (008, `recordingActive:false` non-weakening default — proven by T066/T091), the `ConsentInheritancePort` (012, `consentRequired:false` non-weakening default — proven by T066/T091), the parent 005 `ScreenSharePermissionMode` read (sharing inheritance — proven by T066), the `AuditRecorder` (009, events through the existing interface — proven by T089), and the `BreakoutEvent` timeline-feed (013, the data shape carried, no view built here) are consumed via ports/seams with safe non-weakening defaults and **replaced, not rebuilt**, when their owning feature lands (plan "Deferred dependencies"); and that this feature **OWNS** breakout rooms (the first feature to introduce them — **no** earlier-feature stub is replaced; all seams are forward dependencies), and that **`MediaModule` now exports `MEDIA_SERVER_PORT`** so the breakout credential mints through the same 004 adapter (T013) (depends on T019, T020, T021, T014)
- [X] T096 Final client regeneration + drift check: ran `pnpm --filter @repo/api openapi:emit` → `pnpm --filter @repo/api-client generate`; the regen is **idempotent** — `apps/api/openapi.json` is byte-identical and `packages/api-client/src/schema.ts` carries only the 007 backend additions (the breakout paths/DTOs), no frontend-introduced drift; the web MSW layer typechecks against the final schema (`@repo/web` + `@repo/api-client` typecheck green). The orchestrator owns the commit of `schema.ts` + `openapi.json` (Articles XI/XIX/XX).
- [ ] T097 DEFERRED (manual, not CI-automatable in the autonomous run): the `specs/007-breakouts/quickstart.md` §6 realtime smoke (a host + two browser sessions joined to the same live room → open breakouts, assign/move a participant and see the room switch, observe-join visible to members, the timer countdown + closing-warning, a return-all bringing everyone back) requires a human observing live clients with a running SFU + socket. The equivalent **contract** behavior is fully covered automatically: create/assign by `us1-breakout-create-assign` + the construction guarantee, move/re-credential/reconcile by `us2-breakout-move`, no-stranded return-all by `us3-breakout-return-all` + `breakout-no-stranded-reconcile`, confidentiality + visible-observation by `us4-breakout-confidentiality` + `breakout-observer-roster-visibility`, auto-assign by `us5-breakout-auto-assign`, the idempotent timer auto-return by `us6-breakout-timer-auto-return`, breakout chat scope by `us7-breakout-chat-scope`, policy inheritance by `us8-breakout-policy-inheritance`, propagation by the breakout socket fixture test (T072), default-deny by `breakout-authz`, isolation by `breakout-tenant-isolation`, and audit by `breakout-audit-coverage`. The control plane was exercised against the dev stack with `SESSION_REALTIME_ENABLED=false` + `BREAKOUT_TIMER_SWEEP_ENABLED=false` (the sweeper invoked directly) during the integration run
- [X] T098 Quality gates from repo root: ran `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — **all green** (typecheck: 6/6 projects; lint: 6/6; test: api 572, web 150, admin 43, database 34, shared 41, api-client 1 — all pass; build: 6/6, only pre-existing chunk-size advisories). `DATABASE_URL` set to the dev DB on 5434 (reachable), `SESSION_REALTIME_ENABLED=false`, `BREAKOUT_TIMER_SWEEP_ENABLED=false`, `LIVEKIT_URL` empty (SFU mocked). (Article XVIII) (depends on all prior tasks). Set `$env:DATABASE_URL` to the dev DB before the DB-hitting tests; the SFU stays mocked (`LIVEKIT_URL` empty), `SESSION_REALTIME_ENABLED=false` (recording realtime adapter), and `BREAKOUT_TIMER_SWEEP_ENABLED=false` (the timer sweeper is invoked directly via `sweepDueTimers()`), so the gates need no running media server, Redis, or socket server. **DB resilience**: if a gate fails with a CONNECTION error (ECONNREFUSED / "Can't reach database server"), that is an ENVIRONMENT issue, not a code defect — verify `Test-NetConnection localhost 5434`, try `docker start videomeet-pg`, wait + retry; if the DB genuinely cannot be restored, report the test gate as BLOCKED-ON-DB (not a code failure) with the authored tests collecting cleanly via `vitest list` (the 006 lesson: the gate is completable by standing up a disposable isolated Postgres on 5434 if Docker is down)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (env example) / T002 (env loader) can start immediately; T002
  should land before any service reads `BREAKOUT_CLOSING_WARNING_SEC`/`BREAKOUT_TIMER_SWEEP_ENABLED`.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T003 → T004 → T005 (schema + migration, **after 004/006**) → T006 → T007 (tenant registration + test);
  T008 → T009 → T010 → T011 (shared catalog + tests); T012, T013, T014 (error codes / `MEDIA_SERVER_PORT`
  export / breakout audit constructors — all [P]) → T015 (the runtime recorder allowlist — sequential, edits
  the single recorder file, must land before any breakout audit event is emitted); T016 → T017 → T018
  (realtime delta payloads + port + no-op/recording adapter), T019, T020, T021 (cross-feature ports) —
  T016-track and T019/T020/T021 independent, all [P].
- **US1 (Phase 3)**: after Foundational. **First story (breakout spine)** — open (create+name) + the
  server-authoritative membership row + the per-room credential mint + the `GET …/me` placement read + the
  `breakout.mappers` projection + the structural confidentiality guarantee. Everything else reuses its
  service, rows, mappers, and ports.
- **US2 (Phase 4)**: after US1 (move reuses the US1 membership write + the `MediaServerPort` mint; adds
  source→target + the reconcile). Critical-path SC-002/SC-006.
- **US3 (Phase 5)**: after US2 — **before US4/US6** (return-all introduces the **shared `returnAll` primitive**
  the observer-leave + the timer sweeper reuse; the no-stranded invariant is proven here first).
  Critical-path SC-003.
- **US4 (Phase 6)**: after US3 (the visible observe-join is a placement built on US1's membership/credential;
  observe-leave reuses US2's move + US3's primitive). Critical-path SC-004/SC-005.
- **US5 (Phase 7)**: after US4 (auto-assign batches the US1/US2 membership write + mint). V1.
- **US6 (Phase 8)**: after US3 (the timer-driven auto-return **reuses** the shared `returnAll` primitive) +
  US5's batch is independent. Critical-path SC-008. The sweeper has **no HTTP surface** (server-scheduled,
  Article X) — only the timer **endpoints** carry a client regen.
- **US7 (Phase 9)**: after US1 (breakout chat is 006's chat **scoped to the breakout membership** via the
  seam; no chat store built here). V1.
- **US8 (Phase 10)**: after US1 (the `inheritedPolicy` read-through ships on `BreakoutStateDto` in US1; US8
  binds the 008/012 seam values + the parent 005 share mode). V1.
- **Realtime (Phase 11)**: after the user-story REST plane (the gateway re-emits committed REST deltas; it
  carries no mutations). The four `SessionRealtimePort` methods shipped in Foundational so services already
  publish through them; this phase adds the gateway emitters + the web socket-hook handling (the per-identity
  room join is reused from 006 — no handshake change).
- **Frontend (Phase 12)**: after the V1 backend + client regen (consolidated breakout panel + banner for
  US1–US8 so the create/assign/move + auto-assign + return-all + timer + observe + inherited-policy ship
  coherently; the plan's frontend mapping). Each surface tagged by its story.
- **Admin (Phase 13)**: after US1 client regen (read-only breakouts view).
- **Polish (Phase 14)**: after all desired stories + realtime + frontend; T098 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration → frontend
(consolidated in Phase 12, tagged by story). Backend always precedes client regeneration; client
regeneration always precedes the frontend that consumes the new operations (binding rule, Articles XI/XIX).
The pure resolver tests (T051 even-distribution, T057 timer-due, T067 policy-reader) are unit tests with no
HTTP and no client dependency. **US6's sweeper carries no client-regen step** (no HTTP surface — the sweeper
is server-scheduled; its only client-visible effect is the `breakoutClosingWarning`/`breakoutReturned` socket
deltas + the timer/closed state in the existing reads); the US6 timer **endpoints** carry the regen (T062).
**US8 carries no client-regen step** (the `inheritedPolicy` field shipped in US1's regen; US8 only binds the
seam values). The socket `/session` channel is push-only and **not** part of the OpenAPI contract
(breakout-realtime.md) — it never gates client regeneration.

### Critical path (plan Constitution Check XV + quickstart §7)

Foundational (T003–T021) → recorder allowlist (T015) + `MEDIA_SERVER_PORT` export (T013) → open + the
server-authoritative membership + per-room credential + the construction confidentiality guarantee (T027,
T028, T023) → move + re-credential + the media-plane-unavailable reconcile (T033, T035) → the shared
no-stranded return-all primitive (T038, T039, T041) → membership-scoped confidentiality + no-invisible-
observation + visible-observation recorded (T044, T045, T047) → the idempotent server-authoritative timer
auto-return + closing-warning + missed-tick recovery (T056, T057, T061) → default-deny across every control
(T087) → audit coverage + append-only (T089) → tenant + meeting isolation (T088). These carry required tests
and **must never be deferred**. The five headline critical paths are **(a)** the server-authoritative
membership + per-room credentialing + reconcile (T028/T033/T035/T039), **(b)** membership-scoped
confidentiality with no-invisible-observation (T023/T044/T045), **(c)** the no-stranded return-all
(T038/T039/T041), **(d)** the idempotent timer auto-return (T056/T057/T061), and **(e)** audit coverage +
append-only across every action + denial (T089/T090).

---

## Parallel Examples

```text
# Phase 2, after T005 (migration) + T010 (shared barrel) land — independent foundational tracks:
Track A: T006 → T007                       (tenant registration + test, packages/database)
Track B: T008 → T009 → T011                (shared BREAKOUT_ACTIONS catalog + tests, packages/shared)
Track C: T012, T013, T014 → T015           (error codes / MEDIA_SERVER_PORT export / breakout audit
                                            constructors; T015 widens the runtime recorder allowlist after
                                            T014, sequential)
Track D: T016 → T017 → T018, T019, T020, T021 (realtime payloads + port + no-op/recording adapter; chat-scope
                                            + recording- + consent-inheritance ports)

# Phase 3 (US1): the integration suites + the construction guarantee in parallel, before implementation:
T022 us1-breakout-create-assign | T023 breakout-confidentiality-construction

# Phase 5 (US3): the return-all suite + the no-stranded-reconcile suite in parallel:
T038 us3-breakout-return-all | T039 breakout-no-stranded-reconcile

# Phase 6 (US4): the confidentiality suite + the observer-roster-visibility invariant in parallel:
T044 us4-breakout-confidentiality | T045 breakout-observer-roster-visibility

# Phase 7 (US5): the auto-assign suite + the pure even-distribution unit test in parallel:
T050 us5-breakout-auto-assign | T051 breakout-even-distribution

# Phase 8 (US6): the timer suite + the pure timer-due unit test in parallel:
T056 us6-breakout-timer-auto-return | T057 breakout-timer-due

# Phase 12 frontend: the per-story panel/banner extensions in parallel after T075/T076 (the shells) land:
T077 auto-assign (US5) | T078 return-all (US3) | T079 timer (US6) | T080 observe (US4) | T081 inherited-policy (US8)

# Phase 14: the cross-cutting suites in parallel:
T087 authz | T088 tenant-isolation | T089 audit-coverage | T090 audit-catalog | T091 seams | T092 extensibility

# Story-level parallelism after the MVP slice (US1–US4) completes (if capacity allows):
Developer A: Phase 7 (US5) → Phase 8 (US6) | Developer B: Phase 9 (US7) → Phase 10 (US8) | Developer C: Phase 11 (realtime)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): the env vars, the additive schema + migration (**after 004/006**) +
   tenant registration, the shared `BREAKOUT_ACTIONS` catalog, the error codes + the `MEDIA_SERVER_PORT`
   export + the breakout audit constructors + the recorder allowlist, the four `SessionRealtimePort` breakout
   methods, and the chat-scope + recording-inheritance + consent-inheritance ports with safe non-weakening
   defaults — nothing downstream works without it.
2. **The breakout spine = US1 → US2 → US3 → US4** (Phases 3–6, the MVP slice): the authorized open
   (create+name) + the server-authoritative membership + the per-room credential mint via the `MediaServerPort`
   + the structural confidentiality guarantee (US1); then the move + re-credential + the media-plane-unavailable
   reconcile (US2, SC-002/SC-006); then the **shared no-stranded return-all primitive** (US3, SC-003); then
   membership-scoped confidentiality with **visible (never invisible) observation** (US4, SC-004/SC-005). Stop,
   run the SC-001/002/003/004/005 suites + the default-deny (`breakout-authz`) + isolation suites, validate.
   **This is the demoable MVP backend** ("split into private rooms, move people, bring everyone back, and any
   observer is seen").
3. **Convenience + timing = US5 → US6** (Phases 7–8, V1): simple group auto-assignment producing the **same**
   membership/credential model as manual (US5, SC-007), then the server-authoritative timed breakout that
   **reuses** the return-all primitive — idempotent auto-return, closing-warning + grace, extend/end-early,
   missed-tick recovery (US6, SC-008, Article X). The sweeper is invoked directly in tests (the harness skips
   `ScheduleModule.forRoot()` under `NODE_ENV==='test'`).
4. **Chat scope + policy inheritance = US7 → US8** (Phases 9–10, V1): breakout-scoped chat as 006's chat
   **scoped to the breakout** via the `BreakoutChatScopePort` seam (no chat store built here, safe degradation —
   US7, SC-009), then the recording/consent/sharing **inheritance** read-through via the 008/012 seams + the
   parent 005 share mode (no per-breakout policy invented — US8, SC-010). **This completes the V1 backend.**
5. **Realtime + frontend + admin** (Phases 11–13): the four `/session` breakout push events on the existing
   gateway (push-only, membership-scoped via the 006 per-identity room — tests use the recording adapter, no
   live socket), then the consolidated web breakout panel + participant banner (create/assign/move,
   auto-assign, return-all, timer + countdown + closing-warning, visible observe-join, read-only
   inherited-policy — over the generated client + MSW + mocked socket + mocked `lib/livekit`, with aria-live
   move/return announcements + focus management), then the admin read-only breakouts view.
6. **Polish** (Phase 14): the default-deny authz + tenant-isolation + audit-coverage + audit-catalog + seam +
   extensibility suites, the i18n/a11y pass, the deferred-dependency closure, and the final full gate (T098).
7. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T098 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams):
**breakout templates / saved named layouts** (V2 — the `BreakoutEventType` enum + the membership model are
*designed to accommodate* them additively, FR-027/SC-016 — proven by T092; **no** saved-layout surface ships);
**conditional/rule-based assignment** (by attribute/score/external condition) and **participant
self-selection** of breakouts (V2 — assignment is host-driven manual + simple group auto only; no
conditional/self-selection surface ships, FR-011/SC-016 — proven by T050/T092); **per-breakout recording
policy beyond what feature 008 defines** (out of scope — inheritance only, FR-019/FR-020). Cross-feature
**seams** consumed with safe non-weakening defaults and replaced (not rebuilt) when their owning feature
lands: **006** breakout-scoped chat via `BreakoutChatScopePort` (no-op `channelAvailable:false` default — 006
owns the chat store + retention/tombstone; the breakout channel is the **scope** passed to 006, and 006 makes
the additive breakout-channel change, not 007); **008** recording inheritance via `RecordingInheritancePort`
(`recordingActive:false` non-weakening default; 008 owns capture/indicator); **012** consent inheritance via
`ConsentInheritancePort` (`consentRequired:false` non-weakening default; 012 owns capture/versioning/gating);
**005** sharing inheritance via the parent `ScreenSharePermissionMode` read (read-only; 005 owns the share
lifecycle); **009** audit backbone (events through the existing `AuditRecorder` — the recorded Article XIV
exception from 001 — the same `breakout.*` events flow through the hash-chained store when 009 lands); **013**
session timeline (the `BreakoutEvent` rows carry actor/target/action/source→target room/before-after
timer/timestamp/correlation; no timeline view built here); **011** niche templates (breakout labels/prompts +
which affordances a vertical surfaces consumed via the template/i18n seam; the default en+hi keys until 011
lands).

This feature **OWNS** breakout rooms (the first feature to introduce them) — **no earlier-feature stub is
replaced**: every dependency above is a forward (later-feature-owned) dependency consumed with a safe
non-weakening default, and breakouts continue to emit through the **existing** 001 `AuditRecorder` port (the
recorded Article XIV exception) rather than building 009's hash-chained store. It is a **NEW `BreakoutModule`**
(a 004 **sibling** under `apps/api/src/breakout/`, the feature-006 `ChatModule` pattern, NOT a `media/`
extension) that **REUSES** feature 004's `MediaServerPort` token-mint seam (the per-breakout, room-scoped
credential — `MediaModule` now exports `MEDIA_SERVER_PORT`), the exported `SESSION_REALTIME_PORT` (`/session`
gateway, extended with four breakout push events + reusing the 006 per-identity room), `AuditRecorder`, the
public token-in-handler pattern, the `@OrgScoped`/`TenantPrismaService` pattern (the admin read), the
`MediaSession`/`ParticipantMediaState` roster + resolved-identity context, and the `@nestjs/schedule` +
`FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape — rather than duplicating any of it.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (host creates ≥2 named rooms → exist under the parent + recorded) | T022, T084 |
| US1-AS2 (assign → participant re-credentialed to the breakout sub-room + recorded) | T022, T084 |
| US1-AS3 (breakout private to its member — non-member cannot see/hear) | T022, T023, T044 |
| US1-AS4 (non-host create/assign blocked + recorded — default-deny) | T022, T087 |
| US1-AS5 (guest member attributed by resolved guest identity) | T022 |
| US1-AS6 (tenant + meeting isolation — host sees only own meeting's breakouts) | T022, T088 |
| US2-AS1 (move A→B re-credentials to B; leave A, join B; recorded source→target) | T033, T084 |
| US2-AS2 (move back to main → re-credentialed to the parent room; recorded) | T033, T084 |
| US2-AS3 (moved-out participant loses access to the source breakout) | T033 |
| US2-AS4 (non-host / self-move blocked + recorded) | T033, T087 |
| US2-AS5 (media-plane-unavailable → reconciles to the target, no half-move) | T033, T039 |
| US3-AS1 (return-all → every member back to main + rooms closed) | T038, T084 |
| US3-AS2 (zero stranded; recorded actor + timestamp) | T038, T039 |
| US3-AS3 (a joined observer is returned too; recorded) | T038, T044 |
| US3-AS4 (non-host return-all blocked + recorded) | T038, T087 |
| US3-AS5 (closed breakout confers no lingering access) | T038 |
| US4-AS1 (non-member — incl. host not joined — cannot observe; server-side) | T044, T023, T045 |
| US4-AS2 (host joins → placed + VISIBLE in the roster, never hidden) | T044, T045, T080 |
| US4-AS3 (observe only while joined; leave ends access + recorded) | T044 |
| US4-AS4 (join/leave recorded — actor/breakout/action/timestamp) | T044, T089 |
| US4-AS5 (assistant observe per role model; no role bypasses visibility) | T044, T087 |
| US4-AS6 (records carry membership/actions, NOT content) | T044, T089 |
| US5-AS1 (even distribution → same membership/credential model as manual; recorded) | T050, T051 |
| US5-AS2 (supplied grouping honored; recorded with placements) | T050 |
| US5-AS3 (a later manual move overrides; one coherent membership state) | T050 |
| US5-AS4 (non-host auto-assign blocked + recorded) | T050, T087 |
| US5-AS5 (no conditional/self-selection surface — host-driven only) | T050, T092 |
| US6-AS1 (server-authoritative countdown; clients do not own it) | T056, T057 |
| US6-AS2 (closing-warning with grace once before expiry) | T056, T057 |
| US6-AS3 (auto-return on expiry → all members back to main; recorded SYSTEM) | T056, T061 |
| US6-AS4 (idempotent / exactly-once; missed tick recovered; no re-open) | T056, T057, T061 |
| US6-AS5 (extend delays; end-early returns now; recorded) | T056 |
| US6-AS6 (untimed → no auto-return; open until manual return-all) | T056 |
| US7-AS1 (breakout message → that breakout's members only, not main/another) | T063 |
| US7-AS2 (non-member — incl. host not joined — does not see the breakout chat) | T063 |
| US7-AS3 (a visibly-joined host/assistant sees it; leaving ends access) | T063 |
| US7-AS4 (moved-out / returned participant loses chat access with membership) | T063 |
| US7-AS5 (reuses 006's model — the breakout channel is the scope; no store here) | T063 |
| US7-AS6 (006 seam unavailable → media/membership still work; safe degradation) | T063, T091 |
| US8-AS1 (recording posture carries down) | T066, T067 |
| US8-AS2 (consent requirement carries down) | T066, T067 |
| US8-AS3 (sharing posture carries down) | T066, T067 |
| US8-AS4 (no separate per-breakout policy weakens the parent) | T066, T067, T081 |
| US8-AS5 (safe non-weakening default when an owning-feature seam is absent) | T066, T067, T091 |
| SC-001 (create ≥2 named + assign → re-credentialed to sub-room + recorded, incl. guest) | T022, T023 |
| SC-002 (move breakout↔breakout/↔main → exactly target, re-credentialed, prompt, recorded) | T033 |
| SC-003 (return-all → 100% back + rooms closed, zero stranded, recorded) | T038, T039 |
| SC-004 (membership-scoped confidentiality 100%; silent-monitoring-attempt negative) | T044, T023 |
| SC-005 (no invisible observation; observer visible + join/leave recorded) | T044, T045, T070 |
| SC-006 (server-authoritative membership; media-plane-unavailable reconcile; recoverable) | T033, T039 |
| SC-007 (auto-assign even + grouping → same model; recorded; no conditional/self-selection) | T050, T051, T092 |
| SC-008 (timed countdown + warning; idempotent exactly-once auto-return; extend/end-early) | T056, T057, T061 |
| SC-009 (breakout chat to members only; reuses 006; access ends with membership) | T063 |
| SC-010 (inherits recording/consent/sharing; no weakening per-breakout policy; safe default) | T066, T067, T091 |
| SC-011 (default-deny on every control; blocked + recorded; server-side) | T087, T022, T033, T038, T050, T056 |
| SC-012 (all trust actions audited w/ fields; SYSTEM on timer; self-read NOT audited; append-only) | T089, T090 |
| SC-013 (breakout state propagated authoritatively; no contradictory state; concurrent-action determinism) | T033, T070, T072 |
| SC-014 (zero cross-org/cross-meeting exposure across every breakout surface) | T088 |
| SC-015 (accessible + i18n: keyboard, aria-live move/return, focus mgmt, non-color, en+hi) | T083, T084, T093, T094 |
| SC-016 (no templates / no conditional/self-selection; model accommodates them later) | T092, T050 |
| FR-004 (default-deny + recorded denial across every control, server-side) | T087, T089 |
| FR-007 (server-authoritative membership; reconcile; clients do not own truth) | T033, T039 |
| FR-015/FR-016 (membership-scoped confidentiality; no-invisible-observation by construction) | T023, T044, T045 |
| FR-018 (records membership/actions, never content) | T044, T089 |
| FR-019/FR-020 (policy inheritance read-through; no weakening per-breakout policy) | T066, T067, T091 |
| FR-024 (server-authoritative live state; deterministic concurrent-control resolution) | T033, T070, T072 |
| FR-027 (model accommodates templates/conditional assignment without reshape; no V2 surface) | T092 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry no story label (per the checklist format), except the consolidated
  frontend tasks which are tagged by the story whose surface they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail
  before implementation (Article XV). The five highest-coverage **critical paths** carry negatives: the
  server-authoritative membership + per-room credentialing (re-credential on move + the media-plane-unavailable
  reconcile, no half-move/stranded), membership-scoped confidentiality with no-invisible-observation (a
  non-member — incl. a host not joined — cannot observe; an observer is always roster-visible + recorded;
  silent-monitoring has no path), the no-stranded return-all (manual + timer bring every member back, zero
  stranded, incl. under a degraded media plane), the idempotent server-authoritative timer auto-return
  (exactly-once across re-run/overlap/missed-then-recovered tick, never double-returning/erroring/re-opening),
  and audit coverage + append-only (every trust action recorded incl. denials with actor-or-SYSTEM, SYSTEM on
  the timer, self-read NOT audited, records immutable + no content); plus default-deny across every control
  and tenant + meeting isolation.
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends
  consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles
  XIX/XX). The socket `/session` channel is push-only and NOT in the OpenAPI contract (breakout-realtime.md) —
  it never gates client regeneration; the web socket hook reuses the generated DTO types and reconciles by
  cache-invalidation + drives the `lib/livekit` room switch on a move/return. **US6's sweeper has no HTTP
  surface** (server-scheduled, Article X) and carries no client-regen step; **US8 carries no client-regen
  step** (the `inheritedPolicy` field shipped in US1's regen — US8 binds the seam values).
- This feature is a **NEW `BreakoutModule`** (a 004 **sibling** under `apps/api/src/breakout/`, the
  feature-006 `ChatModule` pattern, NOT a `media/` extension — because breakouts add a new resource tree
  (rooms, membership, a timer) + a sweeper, so a sibling module keeps `media/` focused): it **REUSES** the 004
  `MediaServerPort` token-mint seam (the per-breakout room-scoped credential — `MediaModule` now exports
  `MEDIA_SERVER_PORT`, T013), the 004 `/session` gateway (`MediaGateway`, extended with four breakout push
  events; the 006 per-identity room is reused, no new handshake), `SessionRealtimePort` (+4 breakout methods),
  `AuditRecorder`, the public token-in-handler pattern, the `@OrgScoped`/`TenantPrismaService` pattern (the
  admin read), the `MediaSession`/`ParticipantMediaState` roster + resolved-identity context, and the
  `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape — rather than duplicating
  any of it.
- The **shared no-stranded return-all primitive** (the guarded `status OPEN→CLOSED` + every membership →
  `roomId=null` + every room `CLOSED`, the server-authoritative membership truth) is introduced by US3's
  manual return-all (T041) and **reused** by the US4 observer-leave path and the **US6 timer sweeper** (T061) —
  one tested primitive, three callers, the same no-stranded + exactly-once invariant (Articles X/XII). A
  breakout `GET …/me` **self-read is NOT audited** (not trust-relevant, the 004/006 convention) — `BREAKOUT_ACTIONS`
  deliberately omits a `breakout.read` entry (asserted by T090).
- **No-invisible-observation is structural**: the only way into a breakout's media is a roster-visible
  `BreakoutMembership` row (a credential is minted only when a membership row is written), and an OBSERVER row
  is **always** included in the roster (the mapper never omits it) — so a host/assistant cannot be in a
  breakout's media without appearing in its roster (FR-016/SC-005, proven by T023/T045).
- The SFU is mocked at the `MediaServerPort` boundary and `LIVEKIT_*` is empty in tests,
  `SESSION_REALTIME_ENABLED=false` (recording realtime adapter), and `BREAKOUT_TIMER_SWEEP_ENABLED=false` (the
  timer sweeper is invoked directly via `sweepDueTimers()` — the harness skips `ScheduleModule.forRoot()`
  under `NODE_ENV==='test'`, so a `@Cron` never fires in the suite) — the gates need no running SFU, Redis, or
  socket server (quickstart §2/§4/§5).
- Deferred dependencies (006 breakout-scoped chat scope, 008 recording inheritance, 012 consent inheritance,
  005 sharing inheritance read, 009 audit hardening + evidence pack, 013 timeline, 011 niche templates) are
  consumed via ports/seams with safe **non-weakening** defaults and recorded in plan.md "Deferred
  dependencies" — replaced, not rebuilt, when their owning feature lands. This feature OWNS breakout rooms and
  replaces no earlier-feature stub; it adds `MEDIA_SERVER_PORT` to `MediaModule`'s exports (the one 004 change).
- Standing decisions recorded: each breakout is a **sub-room/track-group via the 004 `MediaServerPort`** and
  moving a participant **re-issues a scoped media token for the target room** (re-using 004's admission-gated
  credential model); the **server-authoritative breakout TIMER** (Article X, idempotent sweeper) drives
  auto-return + manual return-all is also supported; breakouts **inherit the main room's policies by default**
  (recording/consent/sharing carry down — no separate per-breakout policy); **membership-scoped confidentiality**
  with **visible (never invisible) observation** (a host/assistant may join/observe only if explicitly done and
  their presence is visible to members — the legal/therapy confidentiality guarantee); breakout-scoped chat
  **reuses 006** scoped to a breakout channel via a port; **all breakout actions audited** (through the existing
  `AuditRecorder`); **default-deny** on every control enforced at the control plane (not the UI); breakout
  templates + conditional/rule-based + self-selection assignment — out of scope / V2, not built (the model is
  designed to accommodate them later without reshaping it).
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
