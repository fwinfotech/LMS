# Tasks: Audio/Video Session Experience

**Input**: Design documents from `specs/004-av-session/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md) (R1–R12), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `004-av-session`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every
acceptance criterion non-optional, and this feature has two **critical paths** that the spec/plan
flag for the highest coverage incl. negatives: (a) **admission-gated, role-scoped media access** (US6 —
the security spine; non-admitted refused, expired refused, observer cannot publish, capacity refused,
tenant isolation), and (b) **resilience** (US3 — graceful degradation never silent disconnect, bounded
reconnect within the window, roster reconciliation). The template's "tests optional" rule is overridden.
Within each user-story phase the API test tasks come first and MUST fail before the implementation tasks
make them pass. The role→grant mapping and the participant-lifecycle guard are **pure unit** tests (no
HTTP, no live SFU); everything else is integration over HTTP through the real guard chain (the 001/002/003
`test/helpers.ts` pattern) with the SFU mocked at the `MediaServerPort` boundary; the socket gateway has a
single focused unit test against the recording in-memory `SessionRealtimePort` adapter — **no live socket
and no live SFU in the suite** (R1/R8). Tests run with `SESSION_REALTIME_ENABLED=false` and empty
`LIVEKIT_*` (local token mint), so the gates need no running media server, Redis, or socket server
(quickstart §7).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an
independently implementable, independently testable increment. **Build order within the feature is fixed
by the plan's "Phase 2 — Task planning approach" + the tasks note** ("control-plane tokens + signaling,
then client media, then adaptive modes (V1); mark reconnect/low-bandwidth as critical-path with tests").
The MVP slice (core A/V + mic/camera self-control + bounded reconnect + basic grid/active-speaker layout +
admission-gated role-scoped media access) ships first and is composed of **US6 → US1 → US2 → US3 → US5**;
the V1 slice (adaptive room modes, device-test polish, noise suppression) follows as **US4 → US7**. Phase
numbering therefore sequences **US6 → US1 → US2 → US3 → US5 → US4 → US7** (dependency order), not raw
story-number order. **US6 is sequenced first** because the admission-gated media token is the spine every
other story composes on — there is no room to join, no self-state to flip, and no mode to change until a
participant can mint a credential; sequencing it first also lands the `ParticipantMediaState` row, the
identity resolution from 003's handoff, and the audit catalog the later stories accumulate into. The
push-only `/session` socket.io channel is a **dedicated phase after the REST plane** (it carries no
mutations; the `SessionRealtimePort` ships in Foundational so services already publish through it).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The socket `/session` channel is push-only and
  **not** part of the OpenAPI contract (session-realtime.md) — it never gates client regeneration. The
  `livekit-client` media SDK is the media-plane transport, used directly (R12, Article XIX applies to the
  API client, not a media transport SDK).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Install the feature's new (pure-JS) dependencies and add the new environment scaffolding. No
behavior changes.

- [X] T001 Install the backend SFU token-mint dependency — run `pnpm --filter @repo/api add livekit-server-sdk` (updates `apps/api/package.json`; `livekit-server-sdk` is pure-JS server-side only — no native build, no `pnpm-workspace.yaml allowBuilds` change per research R1 and plan Primary Dependencies; used solely to compute role-scoped access tokens, never to open a connection)
- [X] T002 [P] Install the frontend media client SDK — run `pnpm --filter @repo/web add livekit-client` (updates `apps/web/package.json`; used only by the media hook `use-livekit-room.ts` behind the mockable `lib/livekit.ts` boundary, R11/R12 — `apps/admin` needs no media client SDK, its observation surface is REST read-only; `socket.io-client` is already present from 003)
- [X] T003 [P] Add the feature-004 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §2: `LIVEKIT_URL=""`, `LIVEKIT_API_KEY=""`, `LIVEKIT_API_SECRET=""` (EMPTY in dev/test ⇒ the default adapter computes tokens locally and never connects, `serverUrl` returned `null`), `MEDIA_TOKEN_TTL_SEC=300` (short media-credential lifetime; renewal re-mints), `MEDIA_RECONNECT_WINDOW_SEC=60` (bounded auto-reconnect window — within it presence is preserved, after it the participant is `DISCONNECTED` and `LobbyArrival.droppedAt` is set, R9/FR-017/FR-018), `MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC=8` (sustained-low-bandwidth duration before the client forces audio-first, R3/FR-015), and `SESSION_REALTIME_ENABLED=true` (mount the `/session` gateway? `false` ⇒ REST poll only; tests use `false` + a recording adapter; reuses `JWT_SECRET` — no new secret)
- [X] T004 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` (`z.string().default("")` — empty is valid in dev/test), `MEDIA_TOKEN_TTL_SEC` (`z.coerce.number().int().min(30).default(300)`), `MEDIA_RECONNECT_WINDOW_SEC` (`z.coerce.number().int().min(5).default(60)`), `MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC` (`z.coerce.number().int().min(1).default(8)`), and `SESSION_REALTIME_ENABLED` (boolean parsed from `"true"`/`"false"`, default `true`) to `envSchema`, to the `ApiEnv` interface, and to the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation; mirrors the existing 003 lobby env block). Treat `LIVEKIT_API_SECRET`/the minted token as secrets — redacted in logs (Article XIII)

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Additive schema + migration, shared RBAC/audit extensions, error-code extensions, the typed
media audit-event constructors + recorder allowlist widening, and the four cross-feature/internal ports
with their safe default adapters. Per the plan's Structure Decision this blocks **every** user story — no
media behavior can be built until the schema, the extended guard inputs, the audit catalog, and the
deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T005 Add the 3 new enums (`MediaRoomMode`, `MediaConnectionState`, `MediaParticipantRole`) and 2 new models (`MediaSession`, `ParticipantMediaState`) to `packages/database/prisma/schema.prisma` exactly per [data-model.md](./data-model.md) — including every `@@index` (notably `MediaSession @@index([organizationId, meetingId])` and `@@index([organizationId, endedAt])`; `ParticipantMediaState @@index([organizationId, mediaSessionId, connectionState])` for roster render/counts and `@@index([connectionState, lastSeenAt])` for the reconcile sweeper claim), every `@@unique` (`MediaSession.roomName`, `MediaSession @@unique([meetingId, occurrenceId])`, `ParticipantMediaState @@unique([mediaSessionId, resolvedIdentityKey])`), and `onDelete: Cascade` on the participants relation; **no token column** (only `credentialIssuedAt`/`credentialExpiresAt` timestamps — minimization Article IX); additive only (no feature-001/002/003 model altered in this task)
- [X] T006 Add the back-relation fields only (no scalar columns) to the existing models in `packages/database/prisma/schema.prisma` per data-model.md "Existing-model touches": `Organization` → `mediaSessions MediaSession[]`, `participantMediaStates ParticipantMediaState[]`; `GuestIdentity` → `mediaStates ParticipantMediaState[]`; **confirm `LobbyArrival.droppedAt` already exists (003) — it is NOT added or altered here**, only written by this feature's services/sweeper (T037/T060); `Meeting.layoutMode` is read-only (seeds `mode`), not altered — no existing column altered or removed (Article XVI additive migration) (depends on T005)
- [X] T007 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name media_session`, then regenerate the client (`pnpm --filter @repo/database db:generate` / `postinstall`); no `migrations-extra` SQL is required for 004 (the append-only audit trigger is feature 009's — data-model.md) (depends on T006)
- [X] T008 Register the 2 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`mediaSession`, `participantMediaState`) and re-export the new model types + enums from `packages/database/src/index.ts` (`MediaRoomMode`, `MediaConnectionState`, `MediaParticipantRole`; `type MediaSession`, `type ParticipantMediaState`) per data-model.md "Exports" (Article VII — every query via the request-scoped tenant client is forcibly org-scoped) (depends on T007)
- [X] T009 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `mediaSession` and `participantMediaState` and that addressing another org throws `TenantIsolationError` (mirrors the 001/002/003 coverage) (depends on T008)

### Shared packages (`packages/shared`)

- [X] T010 [P] Extend `packages/shared/src/rbac.ts`: add `session:read` to the `PERMISSIONS` union (the member/admin observation surface — staff watching live roster/quality for owned meetings) and **reserve `session:moderate`** (added to the union but granted to no role tonight — future host-moderation seam, C9/R5); add the `session:read` grants to `ROLE_PERMISSIONS` (OWNER/ADMIN → `session:read`; **HOST → `session:read`** for own meetings — own-scope is a service/data-layer filter, not a guard concern; PARTICIPANT/ASSISTANT/AUDITOR → none). **Do NOT add `session:read` to `PRIVILEGED_PERMISSIONS`** (it is non-privileged like `lobby:read` — no MFA step-up; contracts/session-room.md notes `MFA_ENROLLMENT_REQUIRED` is not applied). `session:moderate` is not granted to any role and is **not** in `MUTATING_PERMISSIONS` (reserved, unused — R5)
- [X] T011 [P] Extend `packages/shared/src/audit.ts`: add a `MEDIA_ACTIONS` const-array export with the 4 media actions from research R10 / data-model.md "Control / Media Audit Event" (`media.mode_changed`, `media.mode_change_denied`, `media.credential_issued`, `media.access_refused`), add the derived `MediaAction` type (`(typeof MEDIA_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to include `MediaAction` (alongside the existing `IdentityAccessAction | MeetingAction | LobbyAction`) so the typed media constructors (T016) type-check against the port (R10). NOTE: compile-time type only — the API recorder's runtime allowlist is widened separately in T016b
- [X] T012 Export the extended `rbac` + `audit` additions from `packages/shared/src/index.ts` if not already re-exported wholesale (confirm `MEDIA_ACTIONS`/`MediaAction` and the new `session:*` permissions surface from the barrel) and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T010, T011 — single shared barrel)
- [X] T013 [P] Extend `packages/shared/src/rbac.test.ts`: assert `session:read`'s role grants against `ROLE_PERMISSIONS` (OWNER/ADMIN and HOST hold `session:read`; **PARTICIPANT, ASSISTANT, and AUDITOR hold ZERO `session:*` permissions**), assert `session:read` is **not** in `PRIVILEGED_PERMISSIONS`, and assert `session:moderate` is granted to **no** role and is not in `MUTATING_PERMISSIONS` (the reserved-but-unused invariant — R5) (depends on T012)

### API foundation (`apps/api`)

- [X] T014 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` with the 3 new codes from contracts/errors.md (`NOT_ADMITTED` 403, `MEDIA_CAPACITY_REACHED` 409, `INVALID_MEDIA_STATE` 409) with their bound HTTP statuses; the reused codes (`INVALID_TOKEN`, `PERMISSION_DENIED`, `NOT_FOUND`, `MEETING_ENDED`, `MEETING_CANCELLED`, `ROOM_LOCKED`) keep their existing meaning and are **not** redefined; the existing global exception filter envelope is reused unchanged
- [X] T015 [P] Confirm the feature-002 `meeting_host` and `guest_session` token purposes in `apps/api/src/auth/token.service.ts` are sufficient for the media-access path (this feature **consumes** them and mints no new join token — plan "Owned capability"); add **no** new token purpose. Record in a one-line code comment that the media controllers verify these in-handler exactly as `lobby.controller.ts`/`join.controller.ts` do (R6). (No code change beyond the comment if the purposes already exist — this task is the explicit verification of the inbound seam from 003)
- [X] T016 [P] Create typed media audit-event constructors in new file `apps/api/src/audit/media-events.ts` mirroring `apps/api/src/audit/lobby-events.ts`: one constructor per `MEDIA_ACTIONS` entry — `media.credential_issued` (actor = participant/guest, target = room, carries `participantRole` in `newValue`, **never the token**), `media.access_refused` (carries the refusal reason `not_admitted`/`capacity`/`meeting_ended` in `newValue`), `media.mode_changed` (carries previous mode in `oldValue` + new mode in `newValue` + acting host), `media.mode_change_denied` (carries the attempted mode in `newValue` + actor); each structurally excludes tokens/secrets and any PII beyond claimed display name; all emit through the existing `AuditRecorder` port (R10, recorded Article XIV exception inherited from 001) (depends on T011)
- [X] T016b Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby action arrays and throws `Unknown audit action` for anything absent. Add `...MEDIA_ACTIONS` (importing `MEDIA_ACTIONS` from `@repo/shared`) so media events pass the allowlist at runtime. WITHOUT this, every `media.*` emission throws at runtime and all backend media tests fail. The `scrub()` backstop is unchanged. (depends on T011; must land in Foundational before any user-story backend phase emits a media audit event)

### Cross-feature + internal ports + default adapters (Deferred dependencies — plan)

- [X] T017 [P] Create `apps/api/src/media/media-server.port.ts`: the `MediaServerPort` interface (`mintToken({ roomName, identity, displayName, participantRole, ttlSec }): { token: string; serverUrl: string | null; expiresAt: Date }` + the role→grant mapping from contracts/media-access.md "Role → grant mapping") and the default `LocalLiveKitAdapter` that computes a room-scoped, role-scoped, short-lived access token with `livekit-server-sdk`'s `AccessToken` and **never opens a connection** — `serverUrl` is `LIVEKIT_URL` or `null` when empty (dev/test). Observer grant = `{ canPublish:false, canSubscribe:true, canPublishData:false }`; host/participant = all true (R1/R7). Tests bind a recording/mock adapter so no token crypto/SDK runs in the suite if undesired
- [X] T018 [P] Create `apps/api/src/media/session-realtime.port.ts`: the `SessionRealtimePort` interface with the typed delta methods from session-realtime.md (`participantJoined`, `participantState`, `participantLeft`, `modeChanged`, `roomState`, `rosterReconciled`) + `SESSION_REALTIME_PORT` symbol — the default adapter is the socket.io gateway (T071), and tests bind a **recording in-memory adapter** so the suite never opens a socket (R8). Define the recording test adapter in `apps/api/test/helpers.ts` (or a sibling test util) so every integration test can assert deltas were published (the exact 003 `LOBBY_REALTIME_PORT` approach)
- [X] T019 [P] Create `apps/api/src/media/media-capacity.port.ts`: `MediaCapacityPort` interface (`capacityFor(meetingId): Promise<number | null>`) + the default `UnlimitedMediaCapacityAdapter` returning `null` (no cap → join proceeds), mirroring 002's `UnlimitedPlanLimitsAdapter` and 003's `UnlimitedRoomCapacityAdapter` (R2/C2 — feature 015/002 seam; FR-028)
- [X] T020 [P] Create `apps/api/src/media/telemetry.port.ts`: `TelemetryPort` interface (`recordQuality(signal)`, `recordReconnect(signal)`, `recordStateChange(signal)` — all PII-free, no media content, no message bodies) + the default `LoggingTelemetryAdapter` that logs the PII-free signal and sends nothing (R10/C8 — feature 018 seam; FR-032) (mirrors the 003 logging-adapter port idiom)

**Checkpoint**: Schema migrated + tenant-scoped, shared matrix/audit extended, error codes + media audit
constructors + the runtime recorder allowlist widened (T016b) + the four ports ready — user-story phases
can begin.

---

## Phase 3: User Story 6 — Media access is granted only after admission and scoped to the participant's role (Priority: P1) 🎯 MVP (security spine, sequenced first)

**Goal**: A media credential is minted **only** for a person whose `LobbyArrival` is `ADMITTED` (consume
003's `mediaHandoff`); the credential is **short-lived** and **role-scoped** (host/participant
publish+subscribe; observer subscribe-only, no disruptive publish, enforced in the SFU grant — not the
UI); a never-admitted or expired credential cannot obtain media access (default-deny, recorded); a
configured capacity cap refuses the over-limit join; every credential issuance and refusal is audited;
every media presence is attributable to the resolved identity (001) and tenant-scoped.

**Independent Test** (spec): attempt to mint without admission → refused; an admitted participant gets a
short-lived role-scoped credential and a `ParticipantMediaState` row; an observer's credential is
subscribe-only; an expired credential cannot obtain new access.

**Why first** (plan Phase 2 sequence + tasks note "control-plane tokens" first): the admission-gated
token is the spine every later story composes on — there is no room to join, no self-state, no mode until
a participant can mint a credential. This phase lands the `MediaSession`/`ParticipantMediaState` rows, the
003 identity resolution, the role→grant mapping, and the audit catalog the later stories accumulate into.

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T021 [P] [US6] Pure unit test for the role→grant mapping `apps/api/test/media-grant-mapping.spec.ts` (SC-009) — exercise the resolver that maps a resolved role to `MediaParticipantRole` + LiveKit grant: HOST → `{canPublish:true, canSubscribe:true, canPublishData:true}`; PARTICIPANT → all true; OBSERVER → `{canPublish:false, canSubscribe:true, canPublishData:false}`; assert the grant is scoped to exactly one `roomName` and bound to the identity; side-effect-free (no DB, no SDK network) so this is a fast unit test (R7, contracts/media-access.md "Role → grant mapping")
- [X] T022 [P] [US6] Integration test `apps/api/test/us6-admission-gated-access.spec.ts` (CRITICAL PATH, SC-009) — **US6-AS1**: `POST /session/media-token` for an identity with **no `ADMITTED` `LobbyArrival`** → 403 `NOT_ADMITTED`, **no** `mediaToken`, **no** `ParticipantMediaState` row, `media.access_refused` (reason `not_admitted`) audited; **US6-AS2**: for an `ADMITTED` participant → 201 with `mediaToken`, `roomName`, `participantRole: "PARTICIPANT"`, `capabilities.canPublish:true`, `serverUrl: null` (dev), `mode`, `expiresAt` ≈ now+`MEDIA_TOKEN_TTL_SEC`, a `ParticipantMediaState` row (`CONNECTING`), and `media.credential_issued` audited (no token in the audit payload); **US6-AS4**: an expired credential (TTL elapsed) cannot obtain new access — a fresh mint re-verifies admission (still-admitted re-mints; not-admitted → `NOT_ADMITTED`), and renewal of a no-longer-admitted/connected participant → 403 `NOT_ADMITTED`/409 `INVALID_MEDIA_STATE`; **US6-AS5**: the row attributes the resolved identity (`acct:`/`guest:` key + display name) (FR-024, FR-025, FR-026)
- [X] T023 [P] [US6] Integration test `apps/api/test/us6-role-scoped-grant.spec.ts` (SC-009) — **US6-AS3**: an arrival admitted in an **observation capacity** (assistant/observer role from 003) mints → `participantRole: "OBSERVER"`, `capabilities = {canPublish:false, canSubscribe:true, canPublishData:false}`; assert a subsequent observer control attempt to publish (e.g. `PATCH /session/:meetingId/self { cameraOn:true }` / `{ micMuted:false }`) is rejected 409 `INVALID_MEDIA_STATE` (observers cannot publish — FR-024/US6-AS3 edge case), the observer row stays subscribe-only; a host/participant mint is publish-capable by contrast (FR-024)
- [X] T024 [P] [US6] Integration test `apps/api/test/media-capacity-seam.spec.ts` (SC-013) — bind a `MediaCapacityPort` returning `1`; the first admitted join mints, a **2nd** admitted join whose connect would exceed the count of currently-connected participants → 409 `MEDIA_CAPACITY_REACHED` (checked inside the mint/connect transaction), `media.access_refused` (reason `capacity`) audited; with the default `null` adapter both joins proceed (FR-028, C2, R2)
- [X] T025 [P] [US6] Integration test `apps/api/test/media-droppedat-readmission.spec.ts` (FR-027, R9 — proves the owned-capability loop with 003) — admit a participant and mint a media token (`ParticipantMediaState` CONNECTING/CONNECTED), then `POST /session/:meetingId/leave` (or simulate an ungraceful drop reconciled by the sweeper) → the row is `DISCONNECTED`, `ParticipantMediaState.droppedAt` set **and** the corresponding `LobbyArrival.droppedAt` set; a fresh 003 `POST /lobby/arrivals` with the same token fast-paths to `READMISSION` (003's `tryReadmission`), after which a re-mint succeeds; **this is the R9 proof that 004 produces the `droppedAt` 003 reserved**

### Backend implementation for User Story 6

- [X] T026 [P] [US6] Create the media-access DTOs in `apps/api/src/media/dto/media-access.dto.ts`: `MediaTokenRequestDto` (`sessionToken` string, optional `deviceLabel` ≤120), `MediaTokenResponseDto` (`mediaToken`, `roomName`, `serverUrl: string|null`, `participantRole` enum, `capabilities` object, `expiresAt`, `mediaSessionId`, `mode` enum) per contracts/media-access.md, with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata)
- [X] T027 [P] [US6] Create the role-resolution + grant helper in `apps/api/src/media/media.mappers.ts` (the single role-aware projection point): `resolveParticipantRole(arrival, tokenPurpose)` → `MediaParticipantRole` and `grantFor(role)` → the LiveKit grant capabilities (host/participant publish+subscribe; observer subscribe-only) — the only place a role becomes a grant so no handler can over-grant; also `toMediaTokenResponse(...)` and (used later) `toRosterEntry(...)`/`toSessionRoom(...)` projections (R7/R11)
- [X] T028 [US6] Create `MediaModule` + the media-access service in `apps/api/src/media/media.module.ts` and `apps/api/src/media/media.service.ts`: `mintToken({ sessionToken, deviceLabel })` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + `resolvedIdentityKey` exactly as 003 does, look up the latest `LobbyArrival` for that identity+meeting and require `state === 'ADMITTED'` (else 403 `NOT_ADMITTED` + `media.access_refused`; terminal meeting → 409 `MEETING_ENDED`/`MEETING_CANCELLED` + refused; locked-on-rejoin delegates to 003's rule → `ROOM_LOCKED`), lazily create the `MediaSession` (idempotent on `@@unique([meetingId, occurrenceId])`, catch `P2002` re-read; seed `mode` from `Meeting.layoutMode` mapping known values to the enum, fallback `CONSULTATION`), check `MediaCapacityPort` against the currently-connected count **inside the transaction** (exceeds → 409 `MEDIA_CAPACITY_REACHED` + refused), upsert the `ParticipantMediaState` row to `CONNECTING` (idempotent on `@@unique([mediaSessionId, resolvedIdentityKey])` — a re-mint updates, never duplicates), call `MediaServerPort.mintToken` with `grantFor(role)`, set `credentialIssuedAt/ExpiresAt` (**never store the token**), emit `media.credential_issued` + PII-free issuance telemetry (the `participant_joined` realtime delta is emitted by `confirmConnected` on the `CONNECTING→CONNECTED` promotion, not at mint — the participant is not yet a live roster member, contracts/session-realtime.md); and `renewToken({ sessionToken })` (re-verify admission + connection, re-mint with a fresh short TTL; not-admitted/not-connected → 403/409; **not** re-audited unless the role scope changes — C8). Scope guest/host paths by the token's `org` claim via the **raw `PrismaClient`** (R6, never `TenantPrismaService`); register the four default port adapters (T017–T020) + `ScheduleModule` discovery here (depends on T026, T027, T017–T020)
- [X] T029 [US6] Create the public media controller `apps/api/src/media/media.controller.ts` (`@Public()`) per contracts/media-access.md: `POST /session/media-token` (mint; 201 `MediaTokenResponseDto`; typed 403 `NOT_ADMITTED`/`INVALID_TOKEN`, 409 `MEETING_ENDED`/`MEDIA_CAPACITY_REACHED`/`ROOM_LOCKED`) and `POST /session/media-token/renew` (transparent renewal; same response shape; 403/409 when no longer entitled) — both verify the session token in-handler, never `@OrgScoped` (R6) (depends on T028)
- [X] T030 [US6] Register `MediaModule` in `apps/api/src/app.module.ts` (imports array, after `LobbyModule`) so the controllers + (later) sweeper + gateway are discovered (the gateway itself is added in the realtime phase/T074; for US6 the realtime port resolves to a no-op-safe default if the gateway is not yet mounted — keep the default adapter tolerant of `SESSION_REALTIME_ENABLED=false`) (depends on T028)

### API client regeneration (after US6 backend)

- [X] T031 [US6] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T029)

**Checkpoint**: US6 — admission-gated, role-scoped, short-lived media credential with capacity refusal,
identity attribution, the `droppedAt`→003-readmission loop, and full audit/telemetry, provable by the
SC-009/SC-013 critical-path suites. The security spine every later story composes on is in place. (No
frontend in this phase — the token is consumed by US1's room/pre-join UI.)

---

## Phase 4: User Story 1 — A participant tests their devices and joins to clear, real-time A/V (Priority: P1) 🎯 MVP core

**Goal**: An admitted participant previews their selected camera, sees a live mic input-level meter, tests
their speaker, and selects camera/mic/speaker at a pre-join step (client-only, no server state); on
proceeding they connect to the room's media with the chosen devices and can see/hear other connected
participants in real time; camera is never mandatory (audio-only entry works, shown without video in the
roster); a device lost mid-call informs the participant and lets them re-select without leaving.

**Independent Test** (spec): join as an admitted participant → the pre-join previews the selected camera,
shows a live mic level, plays a speaker test; switch device selections and confirm they persist into the
call; connect and confirm bidirectional real-time A/V with another participant on the chosen devices;
join without a camera → audio-only, shown without video.

**Why after US6** (plan): joining consumes the minted token + the room-state read; the pre-join and the
live tiles are the participant's first surface on the established credential.

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T032 [P] [US1] Integration test `apps/api/test/us1-media-join.spec.ts` (CRITICAL PATH-adjacent, SC-001/SC-014) — **US1-AS3**: an admitted participant `POST /session/media-token` (→ `CONNECTING`) then `POST /session/:meetingId/connect` (→ `CONNECTED`) then `GET /session/:meetingId/room` (Bearer session token) → 200 `SessionRoomDto` with the active `mode`, `selfRole`, and a `roster` containing the caller (`CONNECTED`); a second admitted participant appears in the first's roster after they mint+connect (bidirectional presence at the control plane — the media plane is mocked); **US1-AS6**: a participant with **no mic capability** signals `POST /connect { hasMicCapability:false }` → roster entry `listenOnly:true`, shown without forcing audio; camera-off default is reflected (`cameraOn:false`); assert the selected-devices contract is honored end-to-end at the control plane (the device ids themselves are client-only, R11 — the server records `listenOnly` and the broadcast state) (FR-001, FR-002, FR-026)
- [X] T033 [P] [US1] Frontend pre-join device-test spec `apps/web/src/pages/session/prejoin.test.tsx` (SC-001, SC-014) — RTL + MSW (handlers from the OpenAPI contract) + the `livekit-client` and `navigator.mediaDevices` mocked at the `lib/livekit.ts`/`lib/media-devices.ts` boundary (no real media): the pre-join renders a camera preview, a **live mic input-level indicator**, and a speaker-test control; selecting a different camera/mic/speaker updates the preview/meter and **persists** the choice (localStorage) so it carries into the room; a participant who declines/lacks a camera can still proceed (audio-only); controls are keyboard-operable and the level meter has a non-color cue (WCAG 2.2 AA) (FR-008..FR-012, R11)
- [X] T034 [P] [US1] Frontend live-room join spec `apps/web/src/pages/session/room.test.tsx` (the US1 slice; extended by later stories) — the room mounts, mints a token via `use-media-token`, reads room state via `use-session-room`, and renders the roster with each participant's name + camera/mic state from the control plane; with `serverUrl: null` (dev/test) it renders a "media plane unavailable in this environment" notice instead of live tiles (quickstart §6); a device lost mid-call surfaces a re-select affordance (mocked `devicechange`); a `403 NOT_ADMITTED` routes back to the lobby waiting view (errors.md frontend mapping) — via typed MSW + mocked SDK, no live media/socket (FR-001, FR-011, FR-012)

### Backend implementation for User Story 1

- [X] T035 [P] [US1] Create the session-room DTOs in `apps/api/src/media/dto/session-room.dto.ts`: `SessionRoomDto` (`meetingId`, `mediaSessionId: string|null`, `mode` enum, `recordingActive` boolean (reserved 008 seam, always `false`), `selfRole` enum, `roster: RosterEntryDto[]`, `capacity: number|null`, `connectedCount`), `RosterEntryDto` (`participantId`, `displayName`, `role` enum, `connectionState` enum, `micMuted`, `cameraOn`, `listenOnly`, `qualityLevel` enum), the `ConnectSessionDto` request shape (`sessionToken`, optional `connectionState` enum `CONNECTED|RECONNECTING`, optional `hasMicCapability` boolean — drives the `CONNECTING→CONNECTED`/reconnect transition + `listenOnly`, contracts/session-room.md "POST /connect"), and the `UpdateSelfStateDto`/`LeaveSessionDto` request shapes (used in US2) per contracts/session-room.md, with explicit `@ApiProperty`
- [X] T036 [US1] Extend `apps/api/src/media/media.service.ts`: `getRoom({ sessionToken, meetingId })` — verify the token in-handler, resolve the caller's identity + role, read the `MediaSession` + the live `roster` (CONNECTED/RECONNECTING/CONNECTING participants) scoped by the token's `org` claim via the raw `PrismaClient`, project through `media.mappers.toSessionRoom`/`toRosterEntry`, return `mediaSessionId: null` + the meeting's default mode when no session exists yet (no one has joined media); a `confirmConnected({ sessionToken, connectionState?, hasMicCapability? })` guarded transition `CONNECTING → CONNECTED` (default) or `CONNECTED ↔ RECONNECTING` (transient drop, used by US3) — **exposed as `POST /session/:meetingId/connect`** (contracts/session-room.md), setting `hasMicCapability`/`listenOnly` when provided (FR-002) and refreshing `lastSeenAt`, re-emitting a `participant_joined` delta on first `CONNECTED` and a `participant_state` delta on a reconnect flip (FR-001/FR-007/FR-017/FR-033), `409 INVALID_MEDIA_STATE` on a `DISCONNECTED`/terminal row; foreign-org/invisible meeting → 404 `NOT_FOUND` (FR-001, FR-007, FR-027, FR-029) (depends on T028, T035)
- [X] T037 [US1] Add the leave path to `apps/api/src/media/media.service.ts`: `leave({ sessionToken, meetingId })` — guarded transition of the caller's row to `DISCONNECTED` (`leftAt`), set `ParticipantMediaState.droppedAt = now()` **and** the corresponding `LobbyArrival.droppedAt` (looked up via `lobbyArrivalId`) so a return is treated by 003's re-admission rule (R9), emit a realtime `participantLeft` delta + PII-free `leave` telemetry; idempotent (leaving when already gone is a 204 no-op) — **no audit** (routine, C8); this is the explicit-leave half of the `droppedAt` write the sweeper completes (T076) (depends on T036)
- [X] T038 [US1] Add the room/connect/leave endpoints to the public media controller `apps/api/src/media/media.controller.ts` (extend, `@Public()`) per contracts/session-room.md: `GET /session/:meetingId/room` (`Authorization: Bearer <guest_session|meeting_host>`; 200 `SessionRoomDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`), `POST /session/:meetingId/connect` (`ConnectSessionDto` in body; 200 `RosterEntryDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND` not-minted; 409 `INVALID_MEDIA_STATE`; drives the connect-confirmation/reconnect transition T036), and `POST /session/:meetingId/leave` (`sessionToken` in body; 204 idempotent) (depends on T036, T037)

### API client regeneration (after US1 backend)

- [X] T039 [US1] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T038)

### Frontend for User Story 1 (after T039)

- [X] T040 [US1] Web media client boundary + data layer: `apps/web/src/lib/livekit.ts` (a thin, mockable `livekit-client` room factory — connect/disconnect/track management) and `apps/web/src/lib/media-devices.ts` (device enumeration/selection + persisted choice via localStorage, R11), plus `apps/web/src/hooks/use-media-token.ts` (TanStack Query: mint/renew the media token — control endpoint, over `@repo/api-client` only) and `apps/web/src/hooks/use-session-room.ts` (TanStack Query: room state/roster + the connect-confirm mutation `POST /session/:meetingId/connect` (CONNECTING→CONNECTED, carries `hasMicCapability`/reconnect-state) + the self-state mutation used in US2); extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the session endpoints (single mock layer, Article XX)
- [X] T041 [US1] Web media-room hook `apps/web/src/hooks/use-livekit-room.ts`: wraps `livekit-client` (connect with `serverUrl`+`mediaToken`, manage local/remote tracks, apply the selected devices, surface active-speaker + connection-quality signals, handle reconnection/degradation — **NOT** TanStack Query, R12); when `serverUrl` is `null` it stays in a "media plane unavailable" state and the room renders from the control plane only (depends on T040)
- [X] T042 [P] [US1] Web pre-join device-test page `apps/web/src/pages/session/prejoin.tsx`: enumerate devices, preview the selected camera, a live mic input-level meter (WebAudio analyser on the selected mic track), a speaker test, and camera/mic/speaker pickers; persists the selection (localStorage) and proceeds to the room; camera not mandatory (audio-only/listen-only path); WCAG 2.2 AA (keyboard, non-color level cue, labels/announcements) (depends on T040)
- [X] T043 [P] [US1] Web live-room page `apps/web/src/pages/session/room.tsx` (the US1 slice — controls/layout/quality/reconnect extended by US2/US3/US5/US7): on mount mint the token (`use-media-token`) then call the connect-confirm mutation (`POST /connect`, passing `hasMicCapability:false` for a listen-only participant; in dev/`serverUrl:null` confirm immediately, otherwise on the LiveKit room-connected signal) so the caller becomes a live roster member; render the roster tiles (or the control-plane roster + "media plane unavailable" notice when `serverUrl` is null), each with name + camera/mic indication; a device-lost re-select affordance; route `403 NOT_ADMITTED` back to the lobby (depends on T041, T040)
- [X] T044 [US1] Wire web session routes in `apps/web/src/app.tsx` (add `/session/:meetingId/prejoin` and `/session/:meetingId`, reachable from the 003 admitted→navigate flow) and add all US1 i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` (no hardcoded strings — cross-cutting; participant-facing labels default to the tele-therapy vocabulary, "Practitioner" for HOST, per Article II) (depends on T042, T043)

**Checkpoint**: US1 — admitted participants test devices, join, and see the live roster end-to-end (media
plane mocked in dev/test); audio-only entry and mid-call device re-selection work. The demoable MVP core.

---

## Phase 5: User Story 2 — Each participant controls their own microphone and camera, reflected to everyone (Priority: P1)

**Goal**: Every connected participant mutes/unmutes their own mic and turns their own camera on/off at any
time, taking effect immediately; the new state is reflected to all others promptly and consistently
(muted indicated to all, camera-off shown without video); a mid-session joiner sees everyone's correct
current state (authoritative snapshot, not only events); **no participant can change another's** mic/camera
(self-control is absolute; host force-mute is out of scope). Self-actions are **telemetry, not audit**.

**Independent Test** (spec): connect two participants, mute one → the other sees them muted promptly and
hears nothing; unmute → resumes; camera off → shown without video + indicator; confirm one participant
cannot cause another to be unmuted/camera-on; a newcomer sees correct current state.

**Why after US1** (plan): self-control acts on the connected `ParticipantMediaState` US1 established; it is
the self-only REST write that re-emits a roster delta.

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T045 [P] [US2] Integration test `apps/api/test/us2-self-control-state.spec.ts` (CRITICAL PATH, SC-002/SC-003) — **US2-AS1/AS2**: `PATCH /session/:meetingId/self { sessionToken, micMuted:false }` flips **only the caller's** row and re-emits a `participant_state` delta; toggling back works; **US2-AS3/AS4**: `cameraOn:false`/`true` flips the caller's row + delta; **US2-AS5 (self-control absolute)**: the DTO accepts **no** `participantId` — a caller can never address another row; assert there is no field/path by which participant A changes participant B's `micMuted`/`cameraOn` (the handler resolves the row from the token identity only); **US2-AS6**: a participant who mints/joins mid-session reads `GET /session/:meetingId/room` and sees the **correct current** mute/camera state of everyone already connected (authoritative snapshot, FR-007); **no audit event** is emitted for self-state changes (assert the audit trail is unchanged — telemetry only, C8); PII-free state-change telemetry IS emitted via `TelemetryPort` (FR-004, FR-005, FR-006, FR-007)
- [X] T046 [P] [US2] Frontend self-control spec — extend `apps/web/src/pages/session/room.test.tsx` (SC-002, SC-003) — the local mute/camera toggles flip the caller's state immediately (optimistic + reconciled by refetch/delta) and call `PATCH /session/:meetingId/self`; a remote participant's mute/camera state renders from a `participant_state` delta fixture; a muted/camera-off indicator has a **non-color cue** and the controls are keyboard-operable (WCAG 2.2 AA); the UI exposes no affordance to mute/unmute **another** participant (self-control only) — via typed MSW + delta fixtures, no live media/socket (FR-004, FR-005, FR-006)

### Backend implementation for User Story 2

- [X] T047 [US2] Add the self-state path to `apps/api/src/media/media.service.ts`: `updateSelf({ sessionToken, meetingId, micMuted?, cameraOn?, audioFirst?, qualityLevel?, noiseSuppression? })` — verify the token, resolve **only the caller's** `ParticipantMediaState` from the token identity (never accept a `participantId`), guard that the caller is `CONNECTED`/`RECONNECTING` (else 404 `NOT_FOUND` "must connect first"), reject an **observer** setting `cameraOn:true`/`micMuted:false` with 409 `INVALID_MEDIA_STATE` (observers cannot publish — US6-AS3 edge, FR-033), apply the self-only fields, re-emit a `participant_state` delta to the room, emit PII-free state-change telemetry via `TelemetryPort`, and return the caller's updated `RosterEntryDto`; **no audit event** (routine self-action, C8). `noiseSuppression` is stored only as the participant's session preference (applied client-side, US7) (depends on T036)
- [X] T048 [US2] Add the self endpoint to the public media controller `apps/api/src/media/media.controller.ts` (extend, `@Public()`) per contracts/session-room.md: `PATCH /session/:meetingId/self` (`UpdateSelfStateDto` in body; 200 `RosterEntryDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND` caller-not-in-session; 409 `INVALID_MEDIA_STATE` observer-publish attempt) (depends on T047)

### API client regeneration (after US2 backend)

- [X] T049 [US2] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T048)

### Frontend for User Story 2 (after T049)

- [X] T050 [P] [US2] Web self-control on `apps/web/src/pages/session/room.tsx` (extend): a mic mute/unmute toggle and a camera on/off toggle that drive the local LiveKit track AND call `PATCH /session/:meetingId/self` (control plane is authoritative for the broadcast state); render each remote participant's muted/camera-off state with a non-color indicator from the roster/delta; extend `apps/web/src/hooks/use-session-room.ts` (self-state mutation) + `apps/web/src/test/msw.ts` with the self handler
- [X] T051 [US2] Add US2 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` (mute/unmute, camera on/off, "muted"/"camera off" indicators) and extend `apps/web/src/pages/session/room.test.tsx`: local toggle flips state, remote muted/camera-off renders from a delta, no control to mute another participant — via typed MSW + fixtures (depends on T050)

**Checkpoint**: US1 + US2 — a connected room where each participant controls their own mic/camera with
prompt, consistent, server-authoritative broadcast state and an authoritative mid-session snapshot;
self-control is absolute and unaudited (telemetry only).

---

## Phase 6: User Story 3 — A participant on a poor connection stays in the session with degraded quality instead of dropping (Priority: P1)

**Goal**: As bandwidth drops, sent/received video steps down automatically and the participant is **never
disconnected solely for reduced bandwidth**; under sustained low bandwidth the experience falls back to
**audio-first** (informed) and steps back up on recovery without a manual rejoin; a transient drop
auto-reconnects and restores media **within a bounded window** with presence preserved; if the window
elapses the participant is informed and offered rejoin; each participant sees their own connection-quality
indication and the host sees a per-participant indication. The reconnect window + roster reconciliation are
**server-authoritative** (Article X).

**Independent Test** (spec): simulate degrading bandwidth → quality steps down + indicator reflects it;
sustained low bandwidth → audio-first while still connected; transient disconnect → auto-reconnect within
the window without a full rejoin and without losing place; window elapse → informed + rejoin offered.

**Why after US1/US2** (plan + tasks note — reconnect/low-bandwidth is critical-path): resilience acts on
the connected lifecycle US1 established and the self-state US2 surfaced (audio-first + quality are
self-state fields); the server-authoritative reconnect window + reconcile sweeper own the `droppedAt`
write the US6 loop proved.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T052 [P] [US3] Integration test `apps/api/test/us3-reconnect-degrade.spec.ts` (CRITICAL PATH, SC-004/SC-005) — **US3-AS1 (do-not-disconnect)**: a connected participant reporting a degraded `qualityLevel` (`POOR`) and reduced bandwidth is **not** transitioned to `DISCONNECTED` by any server path (graceful degradation, never silent disconnect); **US3-AS2 (audio-first)**: `PATCH /self { audioFirst:true }` sets the audio-first state on the row + delta while the participant stays `CONNECTED`, and `LOW_BANDWIDTH` room mode applies audio-first room-wide (cross-checks US4); **US3-AS3 (recover)**: `audioFirst:false` restores without a re-mint; **US3-AS4 (reconnect within window)**: a participant who signals `RECONNECTING` via `POST /session/:meetingId/connect { connectionState: 'RECONNECTING' }` and then re-confirms `CONNECTED` (or whose `session:heartbeat` refreshes `lastSeenAt`) **within** `MEDIA_RECONNECT_WINDOW_SEC` flips back to `CONNECTED` with presence preserved (the same row, no new mint, no `droppedAt`); **US3-AS5 (window elapse)**: a `RECONNECTING`/`CONNECTED` row whose `lastSeenAt` exceeds the window is reconciled to `DISCONNECTED` + `droppedAt` (sweeper, T076) and the rejoin path is offered (a fresh mint after 003 re-admission); **US3-AS6 (quality indicator)**: the caller's `qualityLevel` is on their roster entry and the host/staff roster shows per-participant `qualityLevel` (FR-013..FR-018)
- [X] T053 [P] [US3] Integration test `apps/api/test/session-reconcile.spec.ts` (SC-012) — the `session-reconcile.sweeper` claims `CONNECTED`/`RECONNECTING` `ParticipantMediaState` rows whose `lastSeenAt` is older than `MEDIA_RECONNECT_WINDOW_SEC` via `SELECT … FOR UPDATE SKIP LOCKED`, transitions them to `DISCONNECTED` (guarded `updateMany`, exactly-once under a double tick), sets `droppedAt` + the matching `LobbyArrival.droppedAt`, emits a `roster_reconciled` delta, and ends a `MediaSession` whose last participant is gone (`endedAt`); a `session:heartbeat`-refreshed live participant is **not** swept (no phantom remains, FR-027/R9) (depends on the sweeper T076)
- [X] T054 [P] [US3] Frontend resilience spec — extend `apps/web/src/pages/session/room.test.tsx` (SC-004, SC-005, SC-006) — a simulated bandwidth-drop event (mocked `livekit-client` connection-quality signal) steps the rendered quality down and updates the quality indicator without dropping the participant; a sustained-low-bandwidth signal crossing `MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC` enters an **audio-first** UI state (video suspended, informed banner) and recovers on improvement; a transient `Reconnecting` SDK state shows a "reconnecting…" affordance and restores on reconnect within the window; a window-elapse `Disconnected` shows a "you were disconnected — rejoin" affordance routing to the join/lobby flow; the quality indicator has a **non-color cue** and is keyboard-reachable (WCAG 2.2 AA) — via mocked SDK + MSW, no live media (FR-013..FR-018)

### Backend implementation for User Story 3

- [X] T055 [US3] Extend `apps/api/src/media/media.service.ts` self/quality handling: ensure `updateSelf` accepts `audioFirst` and `qualityLevel` as self-state (already wired in T047) and that **no** code path transitions a participant to `DISCONNECTED` on a `POOR` quality or `audioFirst` report (do-not-disconnect-on-bandwidth invariant, FR-014/SC-004); the `CONNECTED ↔ RECONNECTING` transition (transient drop reflected without a re-mint; recovery within the window restores `CONNECTED`, FR-017) is driven by `confirmConnected({ connectionState: 'RECONNECTING' | 'CONNECTED' })` on the existing `POST /session/:meetingId/connect` endpoint (T036/T038) — **no new endpoint here**; also accept the `session:heartbeat` liveness refresh (T074) so a still-live participant is not swept; emit PII-free quality/reconnect telemetry via `TelemetryPort` (FR-032) (depends on T047, T036)
- [X] T056 [US3] Extend the host/staff roster read so per-participant `qualityLevel` is surfaced to the host (the participant sees their own + others' coarse state; the staff observation read shows per-participant quality) — confirm `media.mappers.toRosterEntry` includes `qualityLevel` and that the host projection is not redacted (FR-013/SC-006); no new endpoint (the room read T038 + the staff roster T067 carry it) (depends on T036, T027)

> The server-authoritative reconnect window + roster reconciliation **sweeper** is created in T076 (it is
> the cross-cutting reconcile job that also serves FR-027/SC-012 and the US6 `droppedAt` loop); US3's tests
> T052/T053 depend on it. The bounded-window bound itself (`MEDIA_RECONNECT_WINDOW_SEC`) is consumed here
> and by the sweeper — Article X server-authoritative.

### Frontend for User Story 3 (no contract change — uses US1/US2 endpoints + self-state)

- [X] T057 [P] [US3] Web resilience UI on `apps/web/src/pages/session/room.tsx` + `apps/web/src/hooks/use-livekit-room.ts` (extend): a **connection-quality indicator** (own + host per-participant) with a non-color cue; an **audio-first** state entered when the SDK reports sustained low bandwidth (crossing `MEDIA_LOW_BANDWIDTH_SUSTAINED_SEC`) — stop publishing video, prioritize audio, show an informed banner, recover on improvement (R3/FR-015); a **reconnecting** affordance on a transient drop and a **disconnected → rejoin** affordance when the window elapses (FR-017/FR-018); report `qualityLevel`/`audioFirst` to the control plane via `PATCH /self`; add the i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` (depends on T041, T050)
- [X] T058 [US3] Extend `apps/web/src/pages/session/room.test.tsx` with the resilience assertions from T054 (quality steps down without disconnect, audio-first entered/recovered, reconnecting/disconnected affordances) and confirm the new i18n keys resolve in `en`+`hi` — via mocked SDK + MSW fixtures (depends on T057)

**Checkpoint**: US1 + US2 + US3 — the room is resilient: graceful degradation (never silent disconnect),
bounded server-authoritative auto-reconnect with preserved presence, audio-first fallback, a quality
indicator, and phantom-roster reconciliation — provable by the SC-004/SC-005/SC-012 critical-path suites.
This completes the resilience headline promise; the MVP A/V slice is feature-complete except the layout
switch (US5).

---

## Phase 7: User Story 5 — A participant switches between grid and active-speaker layout (Priority: P2) — MVP "basic layout"

**Goal**: A participant chooses, for their **own** view, a grid layout or an active-speaker view and
switches between them quickly; the active speaker is detected automatically (client-side from the SFU
signal) and the focused view follows the conversation, **debounced** so it does not flicker on transient
noise, with a sensible default on silence (last speaker or host); this **personal** layout choice affects
only that viewer's screen and is **not** server state and **not** audited (it is at most telemetry).

**Independent Test** (spec): connect 3+ participants, switch one viewer between grid and active-speaker and
confirm each renders; confirm active-speaker follows whoever is speaking; confirm this viewer's choice does
not change what others see.

**Why here** (plan + tasks note "basic layout" is MVP): layout is a per-viewer client convenience on the
connected room — distinct from the host-authoritative room mode (US4) — with no backend or contract
change; sequencing it after the resilient room keeps it a thin client slice.

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T059 [P] [US5] Frontend layout + active-speaker spec `apps/web/src/pages/session/layout.test.tsx` (SC-007) — RTL + mocked `livekit-client` active-speaker signal (no live media): switching a viewer between **grid** and **active-speaker** renders each correctly and quickly; the active-speaker view **follows** the mocked speaker change within a short delay and is **debounced** (rapid speaker/noise events do not flicker the focus — assert a stable choice under burst events); on silence the view shows a **sensible default** (last active speaker or host) rather than flickering; the layout choice is **per-viewer** (changing it triggers no control-plane write and does not affect a second mocked viewer's state); controls keyboard-operable (FR-019, FR-020)

### Frontend for User Story 5 (client-only — no backend, no contract change)

- [X] T060 [P] [US5] Web layout switch + active-speaker on `apps/web/src/pages/session/room.tsx` + `apps/web/src/hooks/use-livekit-room.ts` (extend): a per-viewer **grid ↔ active-speaker** toggle (persisted per-viewer, e.g. localStorage); consume the SFU active-speaker signal, **debounce** it (a short stabilization window) so the focused tile does not thrash, and fall back to the last active speaker / host on silence (FR-020); the choice never calls a control endpoint (per-viewer only, R5); add the layout i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and confirm they resolve in `en`+`hi`; extend `apps/web/src/pages/session/room.test.tsx`/`layout.test.tsx` accordingly — via mocked SDK, no live media (depends on T041, T043)

**Checkpoint**: US5 — per-viewer grid/active-speaker switch with debounced active-speaker detection and a
sensible silence default, affecting only the local viewer, provable by the SC-007 layout suite. **The full
MVP slice (US6 + US1 + US2 + US3 + US5) is complete** — core A/V, mic/camera self-control, bounded
reconnect, basic layout, and admission-gated role-scoped access.

---

## Phase 8: User Story 4 — A host sets the room's mode to fit the workflow (Priority: P2, V1)

**Goal**: A host sets the room's mode to one of consultation / class / private / observation /
low-bandwidth; the mode applies the intended arrangement/emphasis for the intended audience and takes
effect **promptly for everyone**; setting the mode is a **host-authorized, audited** control action (a
non-host attempt is denied `403 PERMISSION_DENIED` and **recorded** `media.mode_change_denied`, default-deny);
a permitted change is recorded (`media.mode_changed`, old→new, actor, timestamp, correlation) and
broadcast; concurrent changes resolve **last-write-wins** so the room never lands in a contradictory mode
and all participants converge.

**Independent Test** (spec): join as host and switch through each mode → each applies the intended
arrangement/emphasis promptly; the change is recorded with actor + old→new + timestamp; a non-host attempt
is denied and recorded; concurrent co-host changes converge (LWW).

**Why after the MVP** (plan Scale/Scope — adaptive modes are V1): modes are the niche-aware enhancement
layered on a working, resilient room (US1–US3/US5); mode is host-authoritative — a security-relevant
control action that must be gated and recorded.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T061 [P] [US4] Integration test `apps/api/test/us4-room-mode.spec.ts` (CRITICAL PATH, SC-008) — **US4-AS1..AS5**: a host (`meeting_host` token) `POST /session/:meetingId/mode { mode }` for each of the 5 modes → 200 `RoomModeDto` with `previousMode`/`mode`/`changedByActor`/`changedAt`/`correlationId`, the `MediaSession.mode` updated, `media.mode_changed` (old→new, actor, correlation) audited, and a `mode_changed` delta broadcast; setting `LOW_BANDWIDTH` is reflected (audio-first room-wide cross-checks US3); **US4-AS6 (default-deny)**: a non-host participant (`guest_session`/participant token) `POST …/mode` → 403 `PERMISSION_DENIED`, **mode unchanged**, `media.mode_change_denied` (attempted mode, actor) audited; **US4-AS7 (LWW)**: two concurrent host changes resolve last-write-wins via the guarded compare-and-set — the room converges to one mode, **both** changes recorded, never a contradictory state (FR-021, FR-022, FR-023)
- [X] T062 [P] [US4] Frontend room-mode spec — `apps/web/src/pages/session/mode.test.tsx` (SC-008) — RTL + MSW (typed handlers): a **host** sees a mode picker (5 modes) that calls `POST /session/:meetingId/mode` and reflects the new mode from the `mode_changed` delta/room read; a **non-host** does not see the control (the generated RBAC table hides the UI; the server still authorizes — never authorize in the client) and a server `403 PERMISSION_DENIED` surfaces as a typed error; the mode label/arrangement is i18n + keyboard-operable (WCAG 2.2 AA) — via MSW, no live media/socket (FR-021, FR-022, errors.md frontend mapping)

### Backend implementation for User Story 4

- [X] T063 [P] [US4] Create the room-mode DTOs in `apps/api/src/media/dto/session-room.dto.ts` (extend) per contracts/session-room.md: `SetRoomModeDto` (`sessionToken`, `mode` enum, optional `expectedMode` enum) and `RoomModeDto` (`meetingId`, `mode`, `previousMode`, `changedByActor`, `changedAt`, `correlationId`) with explicit `@ApiProperty`
- [X] T064 [US4] Create `apps/api/src/media/media-mode.service.ts` (request-scoped): `setMode({ sessionToken, meetingId, mode, expectedMode? })` — verify the token in-handler and require it resolves to a **host** (`meeting_host` token, or a member with the explicit reserved permission; default-deny otherwise → 403 `PERMISSION_DENIED` + `media.mode_change_denied`), reject a terminal/ended session with 409 `INVALID_MEDIA_STATE`, apply a **guarded compare-and-set** `updateMany(where:{ id, mode: <current> })`-style last-write-wins on `MediaSession.mode` (a losing concurrent writer re-reads and converges; never contradictory — FR-023), set `modeChangedByAccountId`/`modeChangedAt`, record `media.mode_changed` (old→new, actor, correlation id), and broadcast a `modeChanged` delta to the whole room (SC-008); HOST own-meeting scope enforced here (R5). Setting `LOW_BANDWIDTH` applies audio-first room-wide; a video-heavy mode never forces a degraded participant above their sustainable quality (Edge Cases — each participant still receives only what their link sustains) (depends on T028, T035)
- [X] T065 [US4] Create the host-authoritative mode controller `apps/api/src/media/media-mode.controller.ts` (`@Public()`, token-verified in-handler) per contracts/session-room.md: `POST /session/:meetingId/mode` (`SetRoomModeDto`; 200 `RoomModeDto`; 403 `INVALID_TOKEN`/`PERMISSION_DENIED` (recorded); 404 `NOT_FOUND`; 409 `INVALID_MEDIA_STATE`) (depends on T064)

### API client regeneration (after US4 backend)

- [X] T066 [US4] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T065)

### Frontend for User Story 4 (after T066)

- [X] T067 [US4] Web room-mode control on `apps/web/src/pages/session/room.tsx` (extend): a **host-only** mode picker (5 modes, hidden for non-hosts via the generated RBAC table) that calls `POST /session/:meetingId/mode` and reflects the active mode from the room read / `mode_changed` delta; each mode applies its arrangement/emphasis (consultation speaker-first, class instructor spotlight, private 1:1, observation watch, low-bandwidth audio-first); extend `apps/web/src/hooks/use-session-room.ts` (mode mutation) + `apps/web/src/test/msw.ts` with the mode handler; add US4 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` (mode names + arrangement labels — niche vocabulary per Article II) and a typed `403 PERMISSION_DENIED` path (depends on T040, T043)
- [X] T068 [US4] Add the staff observation surface (`apps/admin`): `apps/admin/src/hooks/use-session-roster.ts` (TanStack Query over `@repo/api-client` only — the member roster/quality read) and `apps/admin/src/pages/sessions/index.tsx` (read-only live roster + per-participant quality + active mode for owned meetings); extend `apps/admin/src/test/msw.ts` with typed handlers; wire the admin route in `apps/admin/src/app.tsx` and add i18n keys to `apps/admin/src/locales/en.ts`/`hi.ts`; component test `apps/admin/src/pages/sessions/sessions.test.tsx` (roster + quality render; foreign-org/not-own-meeting → 404 handled) — this consumes the `GET /orgs/:orgId/session/:meetingId/roster` endpoint (added in T069) (depends on T066 + T069)

### Backend: member observation read (staff) — supports US4/US3 host quality view

- [X] T069 [US4] Create the member observation controller `apps/api/src/media/session-admin.controller.ts` (`@OrgScoped()` + `@RequirePermission('session:read')`) and a service read over the **tenant client** per contracts/session-room.md: `GET /orgs/:orgId/session/:meetingId/roster` → `SessionRosterDto` (`meetingId`, `mode`, `roster: RosterEntryDto[]` with per-participant `qualityLevel`, `connectedCount`); HOST own-meeting scope enforced at the service layer (foreign org / not-own-meeting → 404, indistinguishable); `MFA_ENROLLMENT_REQUIRED` is **not** applied (`session:read` is non-privileged); read-only (FR-013, FR-029, contracts/session-room.md). Regenerate `@repo/api-client` after this lands (folded into T066 if sequenced together, else a dedicated regen) (depends on T036, T010)

**Checkpoint**: US4 — host-authoritative adaptive room modes with default-deny + audit on the control
action, last-write-wins convergence, and the staff observation read, provable by the SC-008 critical-path
suite. The niche-aware differentiator is in place.

---

## Phase 9: User Story 7 — Background noise on a participant's audio is suppressed (Priority: P3, V1)

**Goal**: A participant can enable/disable background-noise suppression on their **outgoing** audio so
others hear them clearly; the preference is honored for their session; suppression is an enhancement —
when it cannot be applied the participant is informed and audio still functions (never a precondition to
being heard).

**Independent Test** (spec): connect a participant in a noisy environment, enable suppression → background
noise on their outgoing audio is reduced for others; toggle off → the control responds.

**Why last** (plan Scale/Scope — V1, audio-quality enhancement): noise suppression layers on working audio
(US1/US2); it is a client-applied audio filter with the preference carried on the existing self-state path
(no new endpoint).

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T070 [P] [US7] Frontend noise-suppression spec `apps/web/src/pages/session/noise-suppression.test.tsx` (US7-AS1..AS3) — RTL + mocked `livekit-client`/audio-processing boundary (no live media): toggling noise suppression **on** applies the outgoing-audio filter (assert the mocked processor is enabled) and persists the preference via `PATCH /session/:meetingId/self { noiseSuppression:true }`; toggling **off** disables it; when suppression is **unavailable** on the device/environment the participant is informed and audio still functions (the toggle reflects unavailable, entry/audio not blocked — Edge Case); control keyboard-operable + i18n (FR US7-001..003)

### Backend (no new endpoint — preference rides the existing self-state path)

- [X] T071 [US7] Confirm `noiseSuppression` is accepted and stored as a session preference on `PATCH /session/:meetingId/self` (already wired in T047 `updateSelf` per contracts/session-room.md `UpdateSelfStateDto.noiseSuppression`) — verify no audit event is emitted (preference is routine/telemetry, C8) and that suppression is applied **client-side** (the server only records the preference); add an integration assertion to `apps/api/test/us2-self-control-state.spec.ts` (or a focused `apps/api/test/us7-noise-pref.spec.ts`) that the preference round-trips on the self DTO without a contract change (depends on T047)

### Frontend for User Story 7 (uses the existing self endpoint — no client regen)

- [X] T072 [P] [US7] Web noise-suppression toggle on `apps/web/src/pages/session/room.tsx` (extend): a control that enables/disables the outgoing-audio noise filter via `use-livekit-room`/the audio-processing boundary AND persists the preference via `PATCH /session/:meetingId/self { noiseSuppression }`; an "unavailable" state when the filter cannot be applied (informed, audio still works); add US7 i18n keys to `apps/web/src/locales/en.ts`/`hi.ts` and extend `apps/web/src/pages/session/room.test.tsx`/`noise-suppression.test.tsx` — via mocked SDK, no live media (depends on T041, T050)

**Checkpoint**: All seven user stories independently functional — noise suppression toggles the outgoing
audio filter with the preference honored and a graceful "unavailable" fallback (US7), on top of the
complete MVP A/V room (US6/US1/US2/US3/US5) and the V1 adaptive modes (US4).

---

## Phase 10: Real-time channel (socket.io `/session`) — cross-cutting after the REST plane

**Goal**: A push-only socket.io `/session` gateway re-emits committed REST deltas so the roster, mute/camera
state, and active mode update without polling (within a couple of seconds — SC-002), with handshake auth
scoping each principal to entitled rooms; a mid-session joiner gets a `room_state` snapshot; the REST poll
remains the fallback; the test suite never opens a live socket (the recording in-memory `SessionRealtimePort`
adapter from T018).

**Why a dedicated phase after the stories**: the gateway carries **no mutations** (R8) — every story's
authoritative behavior is the REST plane already built and tested. The gateway is a thin push shim layered
on top; sequencing it last keeps each story's REST slice independently deliverable and the gateway's single
unit test focused. (The `SessionRealtimePort` was defined in Foundational so the services already publish
deltas through it.) The reconcile **sweeper** is co-located here because it both publishes a realtime
delta and is the server-authoritative reconnect/phantom job that US3/US6 depend on.

### Tests (write FIRST — must fail before implementation)

- [X] T073 [P] Gateway unit test `apps/api/test/session-gateway.spec.ts` — against the **recording in-memory `SessionRealtimePort` adapter** (no live socket): assert handshake auth resolves the three token classes (`meeting_host` → host for that meeting joins `session:{meetingId}` + the host/staff channel; `guest_session` → participant scoped to their arrival's meeting joins `session:{meetingId}`; member access token with `session:read` → staff observer, re-checked on `session:subscribe`), that a failed-verify or a guest/host attempting another meeting/org is **disconnected** (`socket.disconnect(true)`, default-deny Article VI), that `session:heartbeat` refreshes `ParticipantMediaState.lastSeenAt` (and only that — it cannot change role/mode/mute), and that a committed mutation publishes the correct typed delta (`session:participant_joined`/`participant_state`/`participant_left`/`mode_changed`/`room_state`/`roster_reconciled`) per session-realtime.md; every emit is null-guarded so a stray call never throws when the server is undefined (R8/003 pattern)

### Implementation

- [X] T074 Create the socket.io gateway `apps/api/src/media/media.gateway.ts` (`@WebSocketGateway({ namespace: '/session' })`, mounted only when `SESSION_REALTIME_ENABLED`): a handshake authenticator that verifies `socket.handshake.auth.token` via the existing `TokenService` and resolves the principal DB-/token-authoritatively exactly as the HTTP guards do (re-checking membership/`session:read` for staff), joins entitled rooms, and disconnects on failure; `session:subscribe` (re-checks entitlement, sends a `session:room_state` snapshot so a mid-session joiner sees correct current state — FR-007/SC-002) and `session:heartbeat` (refreshes `lastSeenAt`) client→server handlers; **no** mute/camera/mode/leave socket event (R8) (depends on T018)
- [X] T075 Create the gateway-backed `SessionRealtimePort` default adapter (in `apps/api/src/media/session-realtime.port.ts` or a sibling `session-realtime.gateway-adapter.ts`) that publishes each typed delta to the right `session:<meetingId>` room, and bind it in `apps/api/src/media/media.module.ts` as the default `SESSION_REALTIME_PORT` (tests override with the recording adapter); confirm `apps/api/src/main.ts` needs no extra bootstrap beyond the gateway (socket.io is wired by the `@WebSocketGateway` decorator) — add the gateway to `MediaModule` providers (depends on T074)
- [X] T076 Create the reconcile sweeper `apps/api/src/media/session-reconcile.sweeper.ts`: `@nestjs/schedule` cron (every minute, the 003 `lobby-idle.sweeper` idiom), claim `CONNECTED`/`RECONNECTING` `ParticipantMediaState` rows with `lastSeenAt < now - MEDIA_RECONNECT_WINDOW_SEC` via `SELECT … FOR UPDATE SKIP LOCKED`, guarded transition to `DISCONNECTED`, set `droppedAt` + the matching `LobbyArrival.droppedAt` (via `lobbyArrivalId`), emit a `roster_reconciled` delta, end a `MediaSession` whose last participant is gone (`endedAt`), and log a per-run structured heartbeat so a missed tick is detectable (R9, Article X health-monitored); register in `MediaModule`. This is the server-authoritative reconnect-window/phantom job that **T052/T053 (US3) and T025 (US6)** depend on — it completes the `droppedAt` write the explicit leave (T037) began (depends on T028, T037)
- [X] T077 [P] Web session socket hook `apps/web/src/hooks/use-session-socket.ts`: a thin `socket.io-client` hook that connects with the session/access token, subscribes to the meeting room (`session:subscribe`), sends periodic `session:heartbeat`, and **invalidates the TanStack Query cache** on each delta (the socket is a push hint; the REST read reconciles — R8/R12, mirror `use-lobby-socket.ts`); wire it into `apps/web/src/pages/session/room.tsx` so live roster/mode deltas refresh the views; add session socket fixtures to `apps/web/src/test/msw.ts` (or a sibling socket-fixtures util) — component tests stay on MSW + fixtures, no live socket (Article XX) (depends on T043)
- [X] T078 [P] Web socket-hook component test `apps/web/src/pages/session/session-socket.test.tsx`: a simulated delta fixture triggers a cache invalidation/refetch so a new participant appears, a mute/camera change flips a remote tile, and a `mode_changed` delta flips the active mode without a manual reload (SC-002); disabling the socket falls back to the REST poll — via fixtures, no live socket (depends on T077)

**Checkpoint**: real-time push layered cleanly on the REST plane; SC-002 propagation provable via fixtures;
REST poll fallback intact; the reconcile sweeper closes the US3/US6 reconnect/phantom/`droppedAt` loop.

---

## Phase 11: Polish & Cross-Cutting Concerns

**Purpose**: Audit-catalog completeness, the cross-cutting tenant-isolation + audit-coverage suites, the
003 seam proof, i18n/a11y completeness, the deferred-dependency closure note, the quickstart walkthrough,
and the final full gate.

- [X] T079 [P] Media audit-coverage test `apps/api/test/media-audit-coverage.spec.ts` (CRITICAL PATH, SC-010) — exercise every trust-relevant control action and assert each emits with **actor-or-system, target, action, before/after where applicable, timestamp, and a correlation id**: `media.credential_issued` (mint), `media.access_refused` (not-admitted / capacity / meeting-ended), `media.mode_changed` (old→new, actor), `media.mode_change_denied` (non-host attempt); assert **self-mute / camera / audio-first / personal-layout / noise-suppression / renewal emit NO audit event** (telemetry only — C8); assert no audit payload contains a token/secret or PII beyond claimed display name; structure the suite around `MEDIA_ACTIONS` so a future gap surfaces (FR-031, R10)
- [X] T080 [P] Media audit-catalog completeness test `apps/api/test/media-audit-catalog.spec.ts`: assert every action string in `MEDIA_ACTIONS` (`packages/shared/src/audit.ts`) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/media-events.ts`) and is in the recorder's `KNOWN_ACTIONS` allowlist (T016b), guaranteeing SC-010 has no silent gaps as the feature grows (depends on T016 + all backend phases)
- [X] T081 [P] Media append-only / recorder-seam test `apps/api/test/media-audit-recorder-seam.spec.ts` (SC-010, FR-031) — assert `media.*` events flow through the **existing** `AuditRecorder`/`AuditPort` into the 009-shaped `AuditEvent` table (the recorded Article XIV exception), that there is **no application path** to update or delete a `media.*` `AuditEvent` (append-only; storage hardening is feature 009), and that an authorized auditor/admin read reconstructs the room's control history in chronological order — reuse the 001/002/003 append-only assertion idiom (mirrors `lobby-audit-recorder-seam.spec.ts`)
- [X] T082 [P] Media tenant-isolation suite `apps/api/test/media-tenant-isolation.spec.ts` (CRITICAL PATH, SC-011) — two orgs seeded; every media surface (token mint, room state read, self-state, leave, mode change, the `@OrgScoped` staff roster read, and the socket handshake scoping) returns 403/404/empty/refused for foreign resources — cross-tenant ids indistinguishable from nonexistent across both new tenant-owned models; the org-namespaced `roomName` + the one-room-scoped token grant make one org's media session unreachable by another on the wire (FR-029, Article VII)
- [X] T083 [P] 003-handoff seam test `apps/api/test/media-admission-seam.spec.ts` (plan "Consumed seams" + R6) — a `guest_session`/`meeting_host` token whose `LobbyArrival` is `ADMITTED` (driven through the real 003 `POST /lobby/arrivals` + admit flow, or an OPEN-policy auto-admit) is accepted by `POST /session/media-token` and mints; an identity that reached only `WAITING`/`DENIED` is **refused** `NOT_ADMITTED` — proving the inbound 003→004 seam is live (no admission logic re-implemented in 004) and the `mediaHandoff` precondition is honored
- [X] T084 [P] i18n completeness pass: every new screen string resolved from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; cross-cutting); participant-facing labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, while the six underlying roles + the five mode enum values stay invariant (relabel = i18n only)
- [X] T085 [P] WCAG 2.2 AA review + fixes on the session surfaces — `apps/web/src/pages/session/prejoin.tsx` (device pickers, live mic level with a non-color cue, speaker test) and `apps/web/src/pages/session/room.tsx` (mute/camera toggles, layout switch, quality indicator with a non-color cue, mode picker, reconnect/audio-first banners): labels, focus management, error/live-region announcements (roster/mode changes via an ARIA live region), contrast, keyboard-only completion, **captions-ready** control structure (cross-cutting acceptance criterion + Assumptions "captions-ready") (FR cross-cutting)
- [X] T086 Verify the deferred-dependency seams are recorded and testable: add/confirm focused notes/tests that the `MediaServerPort` (LiveKit, no live connect), `MediaCapacityPort` (015/002), `TelemetryPort` (018), the reserved `recordingActive` field (008 indicator seam — always `false` here), the `AuditRecorder` (009), and the consent/required-pre-entry step (011/012, interposed before the handoff) are consumed via ports/seams with safe defaults and replaced — not rebuilt — when their owning feature lands (plan "Deferred dependencies"); and that the **owned** `LobbyArrival.droppedAt` write (R9) is proven by T025 (depends on T017, T019, T020, T016)
- [X] T087 Final client regeneration + drift check: `pnpm --filter @repo/api openapi:emit` → `pnpm --filter @repo/api-client generate`; commit the final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify the web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on all backend phases)
- [~] T088 [P] DEFERRED (manual, not CI-automatable in the autonomous run): the `specs/004-av-session/quickstart.md` §6 control-plane happy path (admit → mint → room → self → host mode → leave → rejoin proving the 003 loop) and SC-002 propagation timing require a human observing two live clients. The equivalent CONTRACT behavior is fully covered automatically: the admit→mint→room→self→mode→leave→rejoin loop by `us6-admission-gated-access`/`us1-media-join`/`us2-self-control-state`/`us4-room-mode`/`media-droppedat-readmission`, and SC-002 push propagation by the `session-socket.test.tsx` (T078) fixture test. The token-mint + room read were exercised live against the dev stack with empty `LIVEKIT_*` (serverUrl null) during the integration run.
- [X] T089 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (api dep) / T002 (web dep) / T003 (env example) / T004
  (env loader) can start immediately; T004 should land before any service reads the new env.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T005 → T006 → T007 (schema + migration) → T008 → T009 (tenant registration + test); T010/T011 → T012 →
  T013 (shared); T014, T015, T016 → T016b (api foundation — T016 and T016b both need T011; T016b is
  sequential, it edits the single recorder file and must land before any media audit event is emitted);
  T017–T020 (ports, independent — all [P]).
- **US6 (Phase 3)**: after Foundational. **First story (security spine)** — the admission-gated, role-scoped
  token mint + the `MediaSession`/`ParticipantMediaState` rows + the 003 identity resolution + the audit
  catalog; everything else reuses its credential, rows, role→grant mapper, and module. Critical-path
  SC-009/SC-013 suites here.
- **US1 (Phase 4)**: after US6 (joining consumes the minted token + the room-state read; the pre-join and
  live tiles are the first surface on the credential). MVP A/V core.
- **US2 (Phase 5)**: after US1 (self-control acts on the connected `ParticipantMediaState`; the self-only
  REST write re-emits a roster delta). Critical-path SC-002/SC-003 self-control suite.
- **US3 (Phase 6)**: after US1 + US2 (resilience acts on the connected lifecycle + the self-state
  audio-first/quality fields; the reconcile sweeper — built in Phase 10/T076 — is the server-authoritative
  reconnect/phantom job US3 depends on). Critical-path SC-004/SC-005/SC-012 suites. **NOTE**: T053
  (sweeper test) and the sweeper-dependent assertions in T052 are validated once T076 lands; sequence the
  sweeper (T076) to land with or before US3's test run, or run T052/T053 after Phase 10 (the recommended
  build runs Phase 10's sweeper T076 early if US3 is validated standalone — see "Sweeper sequencing").
- **US5 (Phase 7)**: after US1 (per-viewer layout on the connected room; client-only, no backend/contract
  change). Independent of US2/US3 — may run in parallel with them on the frontend. Completes the MVP slice.
- **US4 (Phase 8)**: after the MVP slice (adaptive modes are the V1 enhancement on a working room; mode is
  host-authoritative — gated + audited). Critical-path SC-008 suite. T069 (staff roster read) supports the
  US3 host-quality view + the US4 admin surface.
- **US7 (Phase 9)**: after US2 (noise-suppression preference rides the existing self-state path; no new
  endpoint). V1 audio enhancement.
- **Real-time (Phase 10)**: after the user-story REST plane (the gateway re-emits committed REST deltas; it
  carries no mutations). The `SessionRealtimePort` shipped in Foundational so services already publish
  through it; this phase adds the gateway + the reconcile sweeper + the web socket hook.
- **Polish (Phase 11)**: after all desired stories + real-time; T089 is the final gate.

### Sweeper sequencing (important)

The `session-reconcile.sweeper` (T076) is the **server-authoritative reconnect-window + phantom-roster +
`droppedAt`-completion** job. It is *located* in Phase 10 (it publishes a realtime delta and co-locates with
the gateway), but US3 (T052/T053) and the US6 `droppedAt` loop (T025) **depend on it**. Two valid build
orders: (a) **recommended** — pull T076 forward to land right after US3's implementation (T055/T056) so US3
is validated standalone at its checkpoint; or (b) run the sweeper-dependent assertions (T053, the
window-elapse half of T052, and the sweeper half of T025) at the Phase 10 checkpoint. Either way the
explicit-leave half of the `droppedAt` write (T037, in US1) lands first and is independently testable; the
sweeper completes the ungraceful-drop half.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration →
frontend pages ([P]) → route/i18n wiring → frontend tests. Backend always precedes client regeneration;
client regeneration always precedes frontend (binding rule, Articles XI/XIX). The pure mapping/grant test
(T021) is a unit test with no HTTP and no client dependency. Client-only stories (US5, and the frontend of
US3/US7) carry no backend/regen step (no contract change) and say so.

### Critical path (plan Constitution Check XV + Testing section)

Foundational (T005–T020) → admission-gated role-scoped access (T022/T023) → capacity refusal (T024) →
self-control consistency + absoluteness (T045) → do-not-disconnect + bounded reconnect (T052) → roster
reconciliation (T053) → room-mode authorize + LWW + denied-recorded (T061) → audit coverage (T079) →
tenant isolation (T082). These carry required tests and must never be deferred.

---

## Parallel Examples

```text
# Phase 2, after T007 (migration) + T012 (shared barrel) land — independent foundational tracks:
Track A: T008 → T009                 (tenant registration + test, packages/database)
Track B: T013                        (shared rbac matrix test)
Track C: T014, T015, T016 → T016b    (error codes / token-seam verify / media audit constructors;
                                      T016b widens the runtime recorder allowlist after T016, sequential)
Track D: T017, T018, T019, T020      (the four ports + default adapters — all different files)

# Phase 3 (US6): the pure mapping unit test + the integration suites in parallel, before implementation:
T021 media-grant-mapping | T022 us6-admission-gated-access | T023 us6-role-scoped-grant | T024 media-capacity-seam | T025 media-droppedat-readmission

# After T039 (US1 client regen), US1 web pages in parallel:
T042 session/prejoin.tsx | T043 session/room.tsx

# Phase 8 (US4): the mode integration suite + the frontend spec in parallel before/with implementation:
T061 us4-room-mode | T062 mode.test.tsx

# Phase 10: the gateway + socket-hook in parallel after the sweeper:
T077 use-session-socket.ts | T078 session-socket.test.tsx

# Phase 11: the cross-cutting suites in parallel:
T079 media-audit-coverage | T080 media-audit-catalog | T081 recorder-seam | T082 tenant-isolation | T083 admission-seam

# Story-level parallelism after the MVP slice (US6+US1+US2+US3+US5) completes (if capacity allows):
Developer A: Phase 8 (US4) | Developer B: Phase 9 (US7) | Developer C: Phase 10 (real-time)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): additive schema + migration, tenant registration, shared RBAC/audit
   extensions, error codes + media audit constructors + the recorder allowlist, and the four
   deferred-dependency/internal ports with safe defaults (LiveKit `MediaServerPort` no-live-connect,
   `SessionRealtimePort`, `MediaCapacityPort`, `TelemetryPort`) — nothing downstream works without it.
2. **Security spine first = US6** (Phase 3): the admission-gated, role-scoped, short-lived media credential
   consuming 003's `mediaHandoff`, the `MediaSession`/`ParticipantMediaState` rows, the capacity seam, and
   the `droppedAt`→003-readmission loop — the spine every later story composes on. Stop, run the
   SC-009/SC-013 critical-path suites, validate.
3. **MVP A/V slice = US1 → US2 → US3 → US5** (Phases 4–7): test devices + join to a live roster (US1),
   self-control of mic/camera with consistent server-authoritative broadcast (US2), resilience —
   graceful degradation / bounded reconnect / audio-first / quality indicator / roster reconciliation
   (US3, the headline promise), and the per-viewer grid/active-speaker switch (US5). The SC-004/SC-005/
   SC-012/SC-002/SC-003/SC-007 suites convert them to proof. **This is the demoable MVP.**
4. **V1 slice = US4 → US7** (Phases 8–9): host-authoritative adaptive room modes with default-deny + audit
   + LWW convergence and the staff observation read (US4, the SC-008 critical path), then noise suppression
   (US7).
5. **Real-time push** (Phase 10): the socket.io `/session` gateway + the reconcile sweeper layered on the
   REST plane (push-only; tests use the recording adapter, no live socket/SFU), then **Polish** (Phase 11).
   Each checkpoint is independently deliverable; the audit trail accumulates from Phase 3 because the
   recorder + media constructors ship in Foundational.
6. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T089 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams): host
force-mute and host ejection/removal (C9), live captions/transcription, virtual backgrounds/video effects
beyond noise suppression, advanced mode presets (V2); the media SFU **deployment** + codecs + TURN/relay
internals (plan/deployment concern — no live server tonight; `MediaServerPort` default adapter never
connects, C1/C4); screen share (005), chat (006), breakouts (007), recording (008 — the `recordingActive`
indicator is a reserved seam, always `false`); numeric participant-limit values (015/002, enforced via
`MediaCapacityPort` when configured); connection-quality/reconnect analytics dashboards (018, PII-free
telemetry emitted via `TelemetryPort`); consent as a pre-entry gate (011/012, interposed before the
handoff); the hash-chained audit storage (009, events emitted through the existing `AuditRecorder`).

This feature **OWNS** one capability an earlier feature stubbed: `LobbyArrival.droppedAt` (003 reserved it
and its `tryReadmission` fast-path consumes it; 004 SETS it on ungraceful drop / window elapse via the
explicit leave T037 + the reconcile sweeper T076) — **REPLACED + PROVEN** by T025/T083. It OWNS no other
stub; the 002 join-token + 003 admission seams are consumed (verified live by T083), not re-implemented.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (pre-join previews selected camera + live mic level + speaker test) | T033 |
| US1-AS2 (selecting a different device updates preview/meter + remembered) | T033 |
| US1-AS3 (join → connected to media, see/hear others, chosen devices used) | T032, T034 |
| US1-AS4 (another speaking with camera on → video + audio in real time) | T034 (control-plane roster; media plane mocked), T032 |
| US1-AS5 (device lost mid-call → informed + re-select without leaving) | T034, T042 |
| US1-AS6 (no camera → audio-only entry, shown without video in roster) | T032, T033 |
| US2-AS1 (mute → outgoing audio stops + indicated muted to all promptly) | T045, T046 |
| US2-AS2 (unmute → audio resumes, muted indication removed promptly) | T045, T046 |
| US2-AS3 (camera off → shown without video + indicator promptly) | T045, T046 |
| US2-AS4 (camera back on → video resumes promptly) | T045, T046 |
| US2-AS5 (no one can enable another's mic/camera — self-control absolute) | T045, T046 |
| US2-AS6 (newcomer sees correct current mute/camera state of everyone) | T045 |
| US3-AS1 (bandwidth down → video steps down, not disconnected for bandwidth) | T052, T054 |
| US3-AS2 (sustained low bandwidth → audio-first, informed, still connected) | T052, T054, T057 |
| US3-AS3 (recovery → step back up without manual rejoin) | T052, T054 |
| US3-AS4 (transient drop → auto-reconnect within window, presence preserved) | T052, T055 |
| US3-AS5 (window elapses → informed + offered rejoin) | T052, T053, T054 |
| US3-AS6 (own quality indication + host per-participant quality) | T052, T056, T069 |
| US4-AS1 (consultation → speaker-first, prompt for all) | T061, T067 |
| US4-AS2 (class → instructor spotlight, prompt) | T061, T067 |
| US4-AS3 (private → 1:1 arrangement) | T061, T067 |
| US4-AS4 (observation → observer watches without disrupting; receive-only) | T061, T023 |
| US4-AS5 (low-bandwidth → audio prioritized room-wide) | T061, T052 |
| US4-AS6 (non-host mode change denied + recorded, mode unchanged) | T061, T062 |
| US4-AS7 (mode change recorded w/ actor, old→new, timestamp, correlation) | T061, T079 |
| US5-AS1 (grid layout renders multiple participants) | T059, T060 |
| US5-AS2 (active-speaker layout enlarges current speaker, follows) | T059, T060 |
| US5-AS3 (active-speaker updates within a short delay) | T059, T060 |
| US5-AS4 (personal layout change affects only that viewer) | T059 |
| US5-AS5 (silence → sensible default, no flicker) | T059, T060 |
| US6-AS1 (non-admitted → media access refused, no credential, recorded) | T022, T083 |
| US6-AS2 (admitted → short-lived role-scoped credential issued + recorded) | T022, T021 |
| US6-AS3 (observer receives but cannot publish disruptive media) | T023, T045 |
| US6-AS4 (expired credential cannot obtain new access; renewal for entitled) | T022 |
| US6-AS5 (media presence attributable to resolved identity) | T022 |
| US6-AS6 (configured cap → over-limit join refused; none → proceeds) | T024 |
| US7-AS1 (noise suppression on → background noise reduced for others) | T070, T072 |
| US7-AS2 (toggle off → suppression stops) | T070, T072 |
| US7-AS3 (preference honored for the session) | T071, T070 |
| SC-001 (100% admitted-who-proceed connected w/ chosen devices; pre-join shows camera + live mic level) | T032, T033 |
| SC-002 (state reflected to all within a few seconds; mid-session snapshot correct) | T045, T078 (fixture), T088 (manual) |
| SC-003 (100% self-control succeed; 0% can enable another's mic/camera) | T045 |
| SC-004 (bandwidth down steps quality, 0% disconnected for bandwidth; audio-first) | T052 |
| SC-005 (auto-reconnect within window 100%; window elapse → informed + rejoin) | T052, T053 |
| SC-006 (own + host per-participant quality, updates as conditions change) | T052, T056 |
| SC-007 (grid↔active-speaker quick; follows, debounced; per-viewer only) | T059 |
| SC-008 (5 modes apply promptly; recorded w/ fields; non-host denied + recorded) | T061 |
| SC-009 (non-admitted refused; admitted short-lived scoped; observer receive-only; expired refused) | T022, T023 |
| SC-010 (all trust actions audited w/ fields, append-only; self-mute/layout NOT audited) | T079, T080, T081 |
| SC-011 (zero cross-org exposure across connect/roster/mode/record surfaces) | T082 |
| SC-012 (ungraceful drop reconciled to disconnected within bounded time; no phantom) | T053 |
| SC-013 (configured cap refuses over-limit; none configured proceeds) | T024 |
| SC-014 (no-camera join 100%; mid-call device loss never forces out → re-select) | T032, T033, T034 |
| FR-027/R9 (drop → `ParticipantMediaState.droppedAt` + `LobbyArrival.droppedAt` → 003 fast-path) | T025 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Real-time/Polish
  carry no story label (per the checklist format).
- Every user story is independently completable and testable; API test tasks are written first and must
  fail before implementation (Article XV; admission-gated access and resilience are the highest-coverage
  critical paths, with negatives: not-admitted, expired, observer-publish, capacity, do-not-disconnect,
  window-elapse, tenant isolation, non-host mode change).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends
  consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles
  XIX/XX). The socket `/session` channel is push-only and NOT in the OpenAPI contract (session-realtime.md)
  — it never gates client regeneration; the web socket hook is a transport for push deltas reusing the
  generated DTO types. The `livekit-client` media SDK is the media-plane transport, used directly behind a
  mockable boundary (R11/R12) — it is not an API client and is mocked at the module boundary in tests so
  media never opens (Article XX).
- Mutations stay on the REST plane through the existing guard chain + `ValidationPipe` +
  `AppExceptionFilter` + `AuditRecorder`; the gateway adds zero new authorization surface (R8).
- The SFU is mocked at the `MediaServerPort` boundary and `LIVEKIT_*` is empty in tests (local token mint,
  `serverUrl: null`), `SESSION_REALTIME_ENABLED=false` (recording realtime adapter) — the gates need no
  running SFU, Redis, or socket server (quickstart §7, R1/R8).
- Deferred dependencies (009 audit hardening, 008 recording indicator, 015/002 capacity, 018 telemetry,
  011/012 consent, the LiveKit deployment + TURN/relay) are consumed via ports/seams with safe defaults and
  recorded in plan.md "Deferred dependencies" — replaced, not rebuilt, when their owning feature lands.
  This feature OWNS the `LobbyArrival.droppedAt` write reserved by 003 (R9) — replaced + proven by
  T025/T083; T083 proves the 002 join-token + 003 admission seams are live.
- Standing decisions recorded: SFU = LiveKit self-hosted in-region behind `MediaServerPort` (no live server
  tonight; local token mint); NestJS is the control plane minting short-lived role-scoped tokens **only
  after admission** (consume 003's `mediaHandoff`); in-room control via a push-only NestJS socket.io
  `/session` gateway (REST authoritative); host-authoritative audited room mode (LWW) vs per-viewer
  non-audited personal layout; observer = subscribe-only grant; graceful degradation never silent
  disconnect; bounded server-authoritative reconnect window + `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED`
  reconcile sweeper; PII-free telemetry via `TelemetryPort`; capacity via `MediaCapacityPort` (permissive
  default).
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
