# Tasks: Screen Sharing & Visual Collaboration

**Input**: Design documents from `specs/005-screen-share/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `005-screen-share`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every
acceptance criterion non-optional, and the plan flags **three critical paths** for the highest coverage
incl. negatives: (a) **control-plane share-publish authorization / default-deny** (US2 + the publish-authz
suite — only a control-plane-authorized participant gets the screen-share publish capability; an
unauthorized start is blocked and recorded and no track grant is issued; a client-side bypass is refused);
(b) **the one-active-share invariant under contention** (US6 — a host start takes over deterministically, a
non-host start replaces-or-refuses per policy, concurrent starts resolve to a single winner, the room is
never observed with two simultaneous shares); and (c) **share audit coverage + append-only** (US7 — every
trust-relevant action emits a record with actor/target/action/content-type/before-after/timestamp/
correlation, denials are recorded, per-viewer pin is NOT audited, records are append-only). The template's
"tests optional" rule is overridden. Within each user-story phase the API test tasks come first and MUST
fail before the implementation tasks make them pass. The permission-resolution check is a **pure unit**
test (no HTTP, no live SFU); everything else is integration over HTTP through the real guard chain (the
001/002/003/004 `test/helpers.ts` pattern) with the SFU mocked at the `MediaServerPort` boundary and the
realtime gateway bound to the recording `SessionRealtimePort` adapter — **no live socket and no live SFU in
the suite** (the 004 approach). Tests run with `SESSION_REALTIME_ENABLED=false` and empty `LIVEKIT_*`
(local token mint), so the gates need no running media server, Redis, or socket server (quickstart §7).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature EXTENDS feature 004's `MediaModule`** — the
`/session` gateway, the `SessionRealtimePort`, the `MediaServerPort` credential mint, the reconcile
sweeper, the room-level spotlight pattern (built on 004's host-authoritative room-mode model), and the
per-viewer-layout/pin pattern are **extended, not duplicated**; all new API code lives inside
`apps/api/src/media/`. **Build order within the feature is fixed by the plan's "Phase 2 — Task planning
approach" + the tasks note** ("MVP = share + host permission control; spotlight + request-to-share = V1;
annotation = V2 spike, not built"). The MVP slice (screen/window/tab share + host permission control +
one-active-share with takeover + control-plane publish authorization + full audit coverage) ships first and
is composed of **US1 → US6 → US2 → US7**; the V1 slice (request-to-share, presenter spotlight) follows as
**US3 → US4**; the P3 per-viewer pin (US5) is a client-only personal-view control that ships last. Phase
numbering therefore sequences **US1 → US6 → US2 → US7 → US3 → US4 → US5** (dependency order), not raw
story-number order. **US1 is sequenced first** because the share-lifecycle service (start/stop + the
one-active-share guarded compare-and-set + the augmented publish credential) is the spine every other story
composes on — there is no share to control, request, spotlight, or audit until an authorized participant
can actually start one; sequencing it first lands the `ScreenShareState`/`ScreenShareEvent` rows, the
augmented-credential mint, the realtime-delta publish, and the audit catalog the later stories accumulate
into. **US6 immediately follows US1** because the one-active-share invariant is intrinsic to share-start
(the takeover/replace/refuse contention path is implemented in US1's start and *proven* by US6's contention
suite + the configurable-concurrency policy). The push-only `/session` share events are a **dedicated phase
after the REST plane** (they carry no mutations; the four `SessionRealtimePort` methods ship in
Foundational so services already publish through them).

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks; Setup/Foundational/Realtime/Polish carry none
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The socket `/session` channel is push-only and **not**
  part of the OpenAPI contract (screen-share-realtime.md) — it never gates client regeneration. The
  `livekit-client` media SDK (`getDisplayMedia` screen capture + screen-share track publish) is the
  media-plane transport, used directly behind the mockable `lib/livekit.ts` boundary (Article XIX applies to
  the API client, not a media transport SDK).

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's new environment scaffolding. **No new runtime dependency is introduced** —
`socket.io`/`livekit-server-sdk` (backend) and `socket.io-client`/`livekit-client` (web) are all present
from feature 004; this feature only augments their use. No behavior changes.

- [X] T001 [P] Add the feature-005 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §2: `SCREEN_SHARE_MAX_CONCURRENT=1` (one active share at MVP, FR-016; raise later for N>1 with no model reshape) and `SCREEN_SHARE_AUTO_SPOTLIGHT=false` (raise the presenter to spotlight automatically on share-start, FR-018 — off by default). Both have safe defaults so dev/test work with neither set; the SFU stays mocked (`LIVEKIT_URL` empty ⇒ `serverUrl` null) and `SESSION_REALTIME_ENABLED=false` in tests (no socket opens), exactly as 004.
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add `SCREEN_SHARE_MAX_CONCURRENT` (`z.coerce.number().int().min(1).default(1)`) and `SCREEN_SHARE_AUTO_SPOTLIGHT` (boolean parsed from `"true"`/`"false"`, default `false`) to `envSchema`, to the `ApiEnv` interface, and to the `loadApiEnv` mapping, failing fast on malformed values (Article XVII boundary validation; mirrors the 004 media env block). No new secret is introduced.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Additive schema + migration, the shared `SCREEN_SHARE_ACTIONS` audit catalog, the error-code
extensions, the typed share audit-event constructors + recorder allowlist widening, the augmented
share-publish capability on the existing `MediaServerPort` grant, the four new `SessionRealtimePort` push
methods (port + no-op), and the two cross-feature ports (template-policy, recording) with their safe
default adapters. Per the plan's Structure Decision this blocks **every** user story — no share behavior can
be built until the schema, the augmented credential grant, the audit catalog, the realtime port methods,
and the deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the 3 new enums (`ScreenSharePermissionMode`, `ScreenShareContentType`, `ScreenShareEventType`) and 3 new models (`ScreenShareState`, `ScreenShareGrant`, `ScreenShareEvent`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 005 — screen sharing" block, exactly per [data-model.md](./data-model.md) — including every field, the `ScreenShareState @unique` on `mediaSessionId` (1:1 with `MediaSession`) and on `activeShareEventId` (the single-slot CAS target), the `ScreenShareGrant @@unique([screenShareStateId, resolvedIdentityKey])`, the `ScreenShareEvent` self-relation `@relation("ShareEventLineage")` (FR-034 extensibility link), every `@@index` (notably `ScreenShareEvent @@index([organizationId, mediaSessionId, createdAt])` + `@@index([organizationId, meetingId, createdAt])` for the 013 timeline, `@@index([screenShareStateId, eventType, endedAt])` for active-share scans, `@@index([screenShareStateId, requestState])` for the host pending-request view, `ScreenShareGrant @@index([organizationId, screenShareStateId, revokedAt])` for active-grant lookup), reuse of the existing `AuditActorType` enum (001) for `ScreenShareEvent.actorType`, and `onDelete: Cascade` on the `screenShareState` relations; additive only (no feature-001/002/003/004 model is altered in this task)
- [X] T004 Add the back-relation fields only (no scalar columns) to the existing models in `packages/database/prisma/schema.prisma` per data-model.md "Exports & tenant scoping": `Organization` → `screenShareStates ScreenShareState[]`, `screenShareGrants ScreenShareGrant[]`, `screenShareEvents ScreenShareEvent[]`; `MediaSession` → `screenShareState ScreenShareState?` (the 1:1 back-relation). No existing column changes type or nullability (Article XVI additive migration) (depends on T003)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name screen_share` (filed as `20260611150603_screen_share`), then regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`); **no `migrations-extra` SQL is required for 005** (the append-only enforcement on the audit store is feature 009's — data-model.md; `ScreenShareEvent` is append-only by service convention now). **Build-order constraint (Article XVI):** the migration timestamp prefix MUST sort *after* 004's `20260611150602_media_session` because `ScreenShareState` has a 1:1 FK to `MediaSession` and `ScreenShareEvent` uses 001's `AuditActorType` enum — otherwise a fresh `prisma migrate deploy` fails with `relation "MediaSession" does not exist`. Verify with a fresh-DB `prisma migrate deploy` of all migrations, not just `migrate status` against the dev DB (the dev DB can hide the defect when 004/005 tables were created out-of-band during overlapping development) (depends on T004)
- [X] T006 Register the 3 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`screenShareState`, `screenShareGrant`, `screenShareEvent`) and re-export the new model types + enums from `packages/database/src/index.ts` under a "Feature 005 — screen sharing" block (`ScreenSharePermissionMode`, `ScreenShareContentType`, `ScreenShareEventType`; `type ScreenShareState`, `type ScreenShareGrant`, `type ScreenShareEvent`) per data-model.md "Exports & tenant scoping" (Article VII — every query via the request-scoped tenant client is forcibly org-scoped on the staff surface; the public token-verified surfaces use the org-claim-scoped raw client, the 004 split) (depends on T005)
- [X] T007 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `screenShareState`, `screenShareGrant`, and `screenShareEvent` and that addressing another org throws `TenantIsolationError` (mirrors the 001/002/003/004 coverage) (depends on T006)

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `SCREEN_SHARE_ACTIONS` const-array export with the 13 share actions from contracts/errors.md "Audit linkage" + data-model.md `ScreenShareEventType` (`screen_share.started`, `screen_share.stopped`, `screen_share.taken_over`, `screen_share.requested`, `screen_share.request_granted`, `screen_share.request_denied`, `screen_share.request_cancelled`, `screen_share.permission_granted`, `screen_share.permission_revoked`, `screen_share.policy_changed`, `screen_share.spotlight_changed`, `screen_share.start_denied`, `screen_share.spotlight_denied`, `screen_share.permission_denied`), add the derived `ScreenShareAction` type (`(typeof SCREEN_SHARE_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field type** to include `ScreenShareAction` (alongside the existing identity/meeting/lobby/media unions) so the typed share constructors (T012) type-check against the port. NOTE: compile-time type only — the API recorder's runtime allowlist is widened separately in T012b
- [X] T009 Export the `SCREEN_SHARE_ACTIONS` / `ScreenShareAction` additions from `packages/shared/src/index.ts` if not re-exported wholesale (confirm they surface from the barrel) and confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T008)
- [X] T010 [P] Extend `packages/shared/src/index.test.ts` (or the audit test sibling): assert `SCREEN_SHARE_ACTIONS` contains exactly the 13 expected action strings and that `ScreenShareAction` is assignable into the shared `AuditEventInput.action` union (the compile-time-surface guard, mirroring the 004 `MEDIA_ACTIONS` coverage) (depends on T009)

### API foundation (`apps/api`)

- [X] T011 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the 9 new codes from contracts/errors.md with their bound HTTP statuses: `SHARE_NOT_PERMITTED` (403), `SHARE_PERMISSION_DENIED` (403), `SHARE_SPOTLIGHT_DENIED` (403), `ANOTHER_PARTICIPANT_SHARING` (409), `ALREADY_PERMITTED` (409), `SHARE_REQUEST_PENDING` (409), `SHARE_REQUEST_NOT_PENDING` (409), `INVALID_SHARE_STATE` (409), `MEDIA_SESSION_NOT_ACTIVE` (409); the reused codes (`INVALID_TOKEN`, `PERMISSION_DENIED`, `NOT_FOUND`, and the 004 `MEETING_ENDED`/`MEETING_CANCELLED` reused where a share is attempted on a terminal meeting) keep their existing meaning and are **not** redefined; the existing global exception filter envelope is reused unchanged
- [X] T012 [P] Create typed screen-share audit-event constructors in new file `apps/api/src/audit/screen-share-events.ts` mirroring `apps/api/src/audit/media-events.ts`: one constructor per `SCREEN_SHARE_ACTIONS` entry — `screen_share.started` (actor = presenter, target = room, carries `contentType` in `newValue`), `screen_share.stopped` (carries `endReason` in `newValue`), `screen_share.taken_over` (carries `replacedShareEventId`), `screen_share.requested`/`request_granted`/`request_denied`/`request_cancelled` (actor requester or host, target room/requester), `screen_share.permission_granted`/`permission_revoked` (actor host, target participant), `screen_share.policy_changed` (previous mode in `oldValue` + new mode in `newValue`), `screen_share.spotlight_changed` (previous target in `oldValue` + new target in `newValue`), and the three default-deny denials `screen_share.start_denied`/`spotlight_denied`/`permission_denied` (carry the attempted action + reason in `newValue`); each structurally excludes tokens/secrets and stores **no shared content** (only the content **type**) and no PII beyond claimed display name; all emit through the existing `AuditRecorder` port (the recorded Article XIV exception inherited from 001) (depends on T008)
- [X] T012b Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media action arrays and throws `Unknown audit action` for anything absent. Add `...SCREEN_SHARE_ACTIONS` (importing from `@repo/shared`) so share events pass the allowlist at runtime. WITHOUT this, every `screen_share.*` emission throws at runtime and all backend share tests fail. The `scrub()` backstop is unchanged. (depends on T008; must land in Foundational before any user-story backend phase emits a share audit event)

### Credential grant + realtime port + cross-feature ports (Deferred dependencies — plan)

- [X] T013 Extend the existing `apps/api/src/media/media-server.port.ts`: add a `canPublishScreenShare` capability to the role→grant mapping and to the `mintToken(...)` grant builder so an **augmented** credential can carry the separately-authorized screen-share publish capability (research C7 / contracts/screen-share-session.md). The base 004 credential continues to carry **no** screen-share publish (default-deny); only a share-start mints a credential with `canPublishScreenShare:true` for that one room+identity. The default `LocalLiveKitAdapter` still never opens a connection (`serverUrl` = `LIVEKIT_URL` or null). This is an additive grant flag — no existing 004 capability changes (depends on nothing new; edits the 004 port file) — **CRITICAL PATH (control-plane publish authorization)**
- [X] T014 [P] Extend `apps/api/src/media/session-realtime.port.ts`: add the four share push methods to the `SessionRealtimePort` interface per contracts/screen-share-realtime.md "Port interface additions" — `shareState(meetingId, delta: ShareStateDelta)`, `shareStarted(meetingId, payload: ShareStartedPayload)`, `shareStopped(meetingId, { shareEventId, endReason })`, `shareRequest(meetingId, payload: ShareRequestPayload)` (the request payload is emitted to the **staff** room only); define the `ShareStateDelta`/`ShareStartedPayload`/`ShareRequestPayload` types alongside the existing 004 delta types (or in `dto/session-events.dto.ts`, T020) (depends on nothing new; edits the 004 port file)
- [X] T015 [P] Extend the no-op adapter `apps/api/src/media/session-realtime.noop.ts`: implement the four new methods as no-ops so `SESSION_REALTIME_ENABLED=false` and the unit suites stay socket-free (the 004 pattern); also extend the **recording** in-memory adapter used by `apps/api/test/helpers.ts` so every integration test can assert the four share deltas were published (the exact 004 `SessionRealtimePort` test approach — no socket opened) (depends on T014)
- [X] T016 [P] Create `apps/api/src/media/template-share-policy.port.ts`: the `TemplateSharePolicyPort` interface (`defaultPolicyFor(meetingId): Promise<{ permissionMode: ScreenSharePermissionMode; preGrants?: readonly string[] }>`) + `TEMPLATE_SHARE_POLICY_PORT` symbol + the default `HostOnlySharePolicyAdapter` returning the safe **host-only** default (`permissionMode: 'HOST_ONLY'`, no pre-grants) — the 011 seam, mirroring 002's `UnlimitedPlanLimitsAdapter` / 003's `UnlimitedRoomCapacityAdapter` / 004's `UnlimitedMediaCapacityAdapter` shape (FR-009, C2). When 011 lands it replaces the binding without changing the interface
- [X] T017 [P] Create `apps/api/src/media/share-recording.port.ts`: the `ShareRecordingPort` interface (`recordingStateFor(meetingId): Promise<{ recordingActive: boolean; sharingGatedOnConsent: boolean }>`) + `SHARE_RECORDING_PORT` symbol + the default `NoRecordingShareAdapter` returning `{ recordingActive: false, sharingGatedOnConsent: false }` (the safe default — the spec's explicit boundary: this feature never captures/stores shared content and never blocks sharing on recording-consent grounds itself; it reuses the 004 room DTO's reserved `recordingActive` seam). The 008/012 seam (FR-031, C3). Documented, not implemented

**Checkpoint**: Schema migrated + tenant-scoped, shared `SCREEN_SHARE_ACTIONS` catalog + share audit
constructors + the runtime recorder allowlist widened (T012b), error codes added, the augmented
share-publish grant on `MediaServerPort`, the four `SessionRealtimePort` share methods (port + no-op +
recording test adapter), and the template-policy + recording ports with safe defaults — user-story phases
can begin.

---

## Phase 3: User Story 1 — An authorized presenter shares a screen, window, or tab to the room (Priority: P1) 🎯 MVP (the share spine, sequenced first)

**Goal**: A host (or a participant the room currently authorizes) starts a share, chooses a source
(full-screen / single window / single tab), and the selected content is published to the room in real time
as a screen-share stream distinct from their camera; they can stop at any time and the room returns to its
prior view cleanly; a source that closes/becomes unavailable ends the share rather than showing stale
content; the presenter's own camera/mic self-control (004) is unaffected by sharing. The start mints an
**augmented** media credential carrying the screen-share publish capability (control-plane authorized) and
records `screen_share.started` with the content type; stop records `screen_share.stopped`.

**Independent Test** (spec): join a connected room as the host, start a share, confirm the source picker
offers screen/window/tab, choose each in turn and confirm the chosen content is delivered to a second
participant as a screen-share stream separate from the camera, then stop and confirm the room returns to
its prior view.

**Why first** (plan Phase 2 sequence + tasks note "share + host permission control = MVP"): the
share-lifecycle service (start/stop + the augmented publish credential + the realtime delta + the audit
catalog) is the spine every later story composes on. This phase lands the `ScreenShareState`/
`ScreenShareEvent` rows, the augmented-credential mint, and the share state-read the frontend and admin
consume. **The one-active-share guarded compare-and-set + takeover/replace/refuse contention path is
implemented in this phase's `start` (it is intrinsic to share-start) and is *proven* by US6's contention
suite (Phase 4).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T018 [P] [US1] Integration test `apps/api/test/us1-screen-share-lifecycle.spec.ts` (SC-001, FR-001/FR-003/FR-004) — **US1-AS1**: an authorized host `POST /session/:meetingId/share/start { sessionToken, contentType: 'SCREEN' }` → 201 `StartShareResponseDto` with `shareEventId`, `presenterParticipantId`, `contentType: 'SCREEN'`, an **augmented** `mediaToken` (carries the screen-share publish capability — assert it differs from the base credential and that the base credential carried no screen-share publish), `serverUrl: null` (dev), `replacedShareEventId: null`; a `ScreenShareEvent` `STARTED` row (`endedAt` null) and `screen_share.started` audited (content type in `newValue`, **no shared content**); repeat for `'WINDOW'` and `'TAB'` and assert the recorded content type; **US1-AS3**: `POST /session/:meetingId/share/stop { sessionToken }` (presenter) → 204, the `STARTED` row gets `endedAt` + an appended `STOPPED` event (`endReason: 'presenter_stopped'`), `screen_share.stopped` audited, the active-share pointer cleared; a duplicate stop is an idempotent 204 no-op; **US1-AS4**: a client signalling source-unavailable (the stop path with `endReason: 'source_unavailable'`) ends cleanly + records `screen_share.stopped`; **US1-AS2** (delivery) is the control-plane share-state read: a second participant's `GET /session/:meetingId/share` shows the active share with the presenter + content type distinct from camera (the media frames are mocked)
- [X] T019 [P] [US1] Integration test `apps/api/test/us1-share-state-read.spec.ts` (SC-001/FR-024) — `GET /session/:meetingId/share` (Bearer session token) for a participant → 200 `ShareStateDto` with `permissionMode`, `maxConcurrentShares: 1`, `canShare` (host true; a non-authorized participant false — default-deny, server-computed), `activeShare` (null when none; the presenter + content type when active), `spotlightParticipantId`, `recordingActive: false` (via the `ShareRecordingPort` default), and an **empty** `pendingRequests` for a non-host (the host-only view is default-denied on the wire); `mediaSessionId: null` before the room exists; foreign-org/wrong-meeting → 404 `NOT_FOUND`; bad token → 403 `INVALID_TOKEN`
- [X] T020 [P] [US1] Frontend share-lifecycle spec `apps/web/src/pages/session/screen-share.test.tsx` (the US1 slice; extended by later stories) (SC-001, SC-014) — RTL + MSW (handlers from the OpenAPI contract) + `livekit-client` incl. `getDisplayMedia` mocked at the `lib/livekit.ts` boundary (no real screen capture): the room renders a **Share** control enabled per the server `canShare` flag; activating it invokes the mocked `getDisplayMedia` source picker offering **screen / window / tab**, and choosing a source calls `POST /session/:meetingId/share/start` and then publishes the (mocked) screen-share track; a **Stop sharing** control calls `POST /share/stop` and the active-share tile clears; with `serverUrl: null` the share track is mocked and the control state is real; **no annotation affordance is present** (SC-014); the controls are keyboard-operable and "is sharing" carries a non-color cue (WCAG 2.2 AA)

### Backend implementation for User Story 1

- [X] T021 [P] [US1] Create the screen-share DTOs in `apps/api/src/media/dto/screen-share.dto.ts`: the wire enums (`ShareContentType` = `'SCREEN'|'WINDOW'|'TAB'`, `SharePermissionMode` = `'HOST_ONLY'|'EXPLICIT_GRANT'|'ALL_PARTICIPANTS'`), `ShareStateDto`, `StartShareDto` (`sessionToken`, `contentType`), `StartShareResponseDto` (`shareEventId`, `presenterParticipantId`, `contentType`, `startedAt`, `mediaToken`, `serverUrl: string|null`, `replacedShareEventId: string|null`), `StopShareDto` (`sessionToken`, optional `shareEventId`), and the active-share/pending-request nested shapes per contracts/screen-share-session.md, with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata)
- [X] T022 [P] [US1] Extend `apps/api/src/media/media.mappers.ts` (or a new `apps/api/src/media/screen-share.mappers.ts`, the single DTO projection point for share state/events): `toShareState(state, activeEvent, pendingRequests, canShare, recording)` → `ShareStateDto`, `toStartShareResponse(...)` → `StartShareResponseDto`, and the share realtime-delta projections (`toShareStateDelta`, `toShareStartedPayload`) — the only place share rows become DTOs/deltas so no handler hand-rolls a shape; `canShare`/`pendingRequests` are computed by the caller (the service) and passed in (host-only fields default-denied for non-hosts)
- [X] T023 [US1] Create `apps/api/src/media/screen-share.service.ts`: `startShare({ sessionToken, meetingId, contentType })` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + role + `resolvedIdentityKey` exactly as the 004 media service does, require a **live** `MediaSession` (else 409 `MEDIA_SESSION_NOT_ACTIVE`; terminal meeting → `MEETING_ENDED`/`MEETING_CANCELLED`), lazily create the `ScreenShareState` (idempotent on `mediaSessionId @unique`, catch `P2002` re-read; seed `permissionMode` from the `TemplateSharePolicyPort` default + `maxConcurrentShares` from `SCREEN_SHARE_MAX_CONCURRENT` + `autoSpotlightOnShare` from `SCREEN_SHARE_AUTO_SPOTLIGHT`), **authorize the start (default-deny, FR-005/FR-006)**: caller is host (always) OR `permissionMode = ALL_PARTICIPANTS` OR an active `ScreenShareGrant` exists for the caller's `resolvedIdentityKey` — else **403 `SHARE_NOT_PERMITTED` + `screen_share.start_denied` recorded and NO publish grant issued**; **enforce one-active-share with takeover (FR-014/FR-015, implemented here, proven in US6)** via a guarded compare-and-set on `ScreenShareState.activeShareEventId` (`updateMany where { id, activeShareEventId: <prior|null> }`): no active share → set the new `STARTED` row as the single winner; active share + **host** start → atomically end the prior (`endedAt`, appended `STOPPED` `endReason: 'taken_over'`, `screen_share.stopped`) and start the new (`screen_share.taken_over`, `replacedShareEventId` set) in one transaction; active share + **non-host** start → per the configurable takeover policy either replace (both recorded) or **refuse 409 `ANOTHER_PARTICIPANT_SHARING` + recorded**; on success call `MediaServerPort.mintToken` with the **augmented** grant (`canPublishScreenShare:true`, T013), append the `STARTED` `ScreenShareEvent` (+ `screen_share.started` with content type), publish `shareStarted`/`shareState` deltas via the realtime port, optionally raise spotlight if `autoSpotlightOnShare` (US4 path, no-op until US4), and return `StartShareResponseDto` (**never store the token**); and `stopShare({ sessionToken, meetingId, shareEventId? })` — resolve the caller; a **presenter** may stop only their own active share, a **host** may stop any (host override wins, FR-003/FR-008); a non-host stopping another's share → **403 `SHARE_NOT_PERMITTED` recorded**; guarded transition sets `endedAt` + appends `STOPPED` (`endReason: 'presenter_stopped'|'host_stopped'|'source_unavailable'`), clears `activeShareEventId`, resolves the spotlight sensibly if the stopped presenter was spotlighted (FR-020, no-op until US4), publishes `shareStopped`/`shareState`, records `screen_share.stopped`; idempotent (already stopped → 204 no-op). Scope every query by the token's `org` claim via the **raw `PrismaClient`** (the 004 split, never `TenantPrismaService`) (depends on T021, T022, T013, T016, T017)
- [X] T024 [US1] Create the public screen-share controller `apps/api/src/media/screen-share.controller.ts` (`@Public()`) per contracts/screen-share-session.md: `GET /session/:meetingId/share` (Bearer session token; 200 `ShareStateDto`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`), `POST /session/:meetingId/share/start` (`StartShareDto`; 201 `StartShareResponseDto`; 403 `SHARE_NOT_PERMITTED`/`INVALID_TOKEN`; 409 `ANOTHER_PARTICIPANT_SHARING`/`MEDIA_SESSION_NOT_ACTIVE`; 404 `NOT_FOUND`), `POST /session/:meetingId/share/stop` (`StopShareDto`; 204; 403 `SHARE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`) — all verify the session token in-handler, never `@OrgScoped` (the 004 pattern); register the controller + `ScreenShareService` + the new ports in the existing `apps/api/src/media/media.module.ts` (depends on T023)
- [X] T025 [US1] Register the new controller in the existing `MediaModule` (`apps/api/src/media/media.module.ts`) imports/providers (it is a 004 extension — no new Nest module is created); confirm the module already imports `ScheduleModule`/`ConfigModule` and bind the default `TemplateSharePolicyPort`/`ShareRecordingPort` adapters + keep the `SessionRealtimePort` binding tolerant of `SESSION_REALTIME_ENABLED=false` (no-op-safe) (depends on T024)

### API client regeneration (after US1 backend)

- [X] T026 [US1] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX) (depends on T024)

**Checkpoint**: US1 — an authorized presenter starts a screen/window/tab share that mints an augmented
publish credential and records the start with content type, stops it (returning the room to its prior view)
and records the stop, with a source-unavailable stop handled cleanly; the authoritative share-state read
drives `canShare`. The one-active-share takeover path is implemented (proven next in US6). The MVP share
spine. (Frontend lands in the consolidated frontend phase after the V1 backend so the room shows the picker
+ all controls together.)

---

## Phase 4: User Story 6 — Only one share is active at a time and the right person controls it (Priority: P1) 🎯 MVP (one-active-share invariant)

**Goal**: At MVP at most one participant shares at a time; a host start over an active share takes over (the
prior ends, recorded) and host always wins; a non-host authorized start resolves deterministically (replace
both-recorded, or refuse with a clear reason, recorded) so the room is never left with two simultaneous
shares or in an ambiguous state; concurrent starts resolve to a single winner; the single-active-share
limit is a **configurable policy** so N>1 later needs no model reshape. Every takeover/replacement is
attributable and recorded.

**Independent Test** (spec): start a participant's share, then have the host start a share and confirm the
participant's ends and the host's begins (recorded), confirm the room never shows two simultaneous shares,
and confirm a second authorized participant's start is replaced-or-refused per policy with the outcome
recorded.

**Why after US1** (the invariant is intrinsic to share-start — implemented in US1's `start`, T023): this
phase **proves** the one-active-share guarded-CAS/takeover the US1 service already carries and lands the
configurable-concurrency policy surface. No new endpoint — it exercises `POST /share/start` under
contention. **CRITICAL PATH (deterministic single winner, never two shares — Article XII).**

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T027 [P] [US6] Integration test `apps/api/test/us6-one-active-share.spec.ts` (CRITICAL PATH, SC-005, FR-014/FR-015/FR-016) — **US6-AS1 (host takeover wins)**: a participant (granted) holds an active share; the host `POST /share/start` → the participant's `STARTED` row gets `endedAt` + `STOPPED` (`endReason: 'taken_over'`), the host's `STARTED` is the single active share, `replacedShareEventId` = the prior id, `screen_share.taken_over` + `screen_share.stopped` (prior) recorded; **assert the active-share count is exactly 1 at every observable point** (no two `STARTED` rows with `endedAt IS NULL`); **US6-AS2 (non-host start under refuse)**: with the refuse policy a second authorized non-host start while another is sharing → 409 `ANOTHER_PARTICIPANT_SHARING` + recorded, the prior share unchanged (still exactly 1 active); **US6-AS3 (start while idle)**: a start when none is active simply becomes the single active share, `replacedShareEventId: null`, no replacement; **US6-AS4 (re-share after end)**: after a share ends (presenter/host stop or disconnect) another authorized participant may start and the invariant holds; **US6-AS5 (configurable policy)**: assert `maxConcurrentShares` is read from `ScreenShareState` (seeded from `SCREEN_SHARE_MAX_CONCURRENT`, default 1) and the start path enforces ≤ that limit (the model accommodates N>1 — multiple `STARTED` rows with `endedAt IS NULL` — without an enum/shape change); **US6-AS6 (concurrent starts)**: two near-simultaneous start writes resolve via the guarded compare-and-set on `activeShareEventId` to a **single winner**, the loser re-reads/converges or is refused, both actions recorded, and the room never lands in a two-share state
- [X] T028 [P] [US6] Pure unit test for the one-active-share resolution `apps/api/test/screen-share-takeover-resolution.spec.ts` (SC-005, FR-014) — exercise the side-effect-free resolver that, given (callerIsHost, hasActiveShare, takeoverPolicy, maxConcurrent, currentActiveCount), returns the deterministic outcome (`START` | `TAKEOVER` | `REPLACE` | `REFUSE`): host + active → `TAKEOVER`; non-host + active + policy=refuse → `REFUSE`; non-host + active + policy=replace → `REPLACE`; idle + under-limit → `START`; at-limit non-host → `REFUSE` — no DB, no SDK, a fast unit test that pins the contention matrix so a future N>1 change is explicit

### Backend implementation for User Story 6

- [X] T029 [US6] Extract/confirm the one-active-share resolution helper in `apps/api/src/media/screen-share.mappers.ts` (or a sibling `screen-share.policy.ts`): the pure `resolveShareStart({ callerIsHost, activeCount, maxConcurrentShares, takeoverPolicy })` used by `ScreenShareService.startShare` (T023), so the guarded-CAS branch logic is one tested function and the configurable-concurrency limit (FR-016) is read in one place; wire `ScreenShareService.startShare` to call it (refactor T023's inline branch to the helper if not already) (depends on T023)
- [X] T030 [US6] Confirm/extend the takeover policy + concurrency surfacing on `ScreenShareState` in `apps/api/src/media/screen-share.service.ts`: read `maxConcurrentShares` and the takeover policy (env-seeded; the non-host start defaults to `refuse` per the spec's deterministic rule — host always takes over), and ensure the guarded compare-and-set transaction (end-prior + start-new) is a **single transaction** so a takeover never leaves a gap or a double-active window (Article XII idempotent/atomic); this is the proof surface for T027 (depends on T029)

**Checkpoint**: US6 — the one-active-share invariant holds under host takeover, non-host replace/refuse, and
concurrent starts (deterministic single winner, never two simultaneous shares), with every
takeover/replacement recorded and the limit modeled as a configurable policy. No frontend in this phase
(the contention is server-side; the room renders the single committed active share). **Critical path
proven.**

---

## Phase 5: User Story 2 — The host controls who may share, and an unauthorized share is blocked (Priority: P1) 🎯 MVP (default-deny control spine)

**Goal**: By default only authorized roles may share (host always; others per the room's current
share-permission state, defaulting per the template — host-only when none); a non-authorized participant
cannot start a share (blocked with a clear reason and recorded); the host can grant a specific participant
permission, revoke it, set the general policy (allow/disallow participant sharing), and stop any in-progress
share — and the host's decision always wins. The room's initial permission state is the template-seam
default (safe host-only fallback). The right to publish a share track is enforced at the **control plane**,
not the UI.

**Independent Test** (spec): connect a host and a non-authorized participant, confirm the participant cannot
start a share (blocked + recorded), have the host grant and confirm they can share, revoke and confirm they
cannot, and have the host stop a share the participant started (host stop wins).

**Why after US1/US6** (plan: "host permission control = MVP", builds on the share spine): host control acts
on the `ScreenShareState`/`ScreenShareGrant` rows and gates the US1 start path; default-deny + the
control-plane publish authorization is the security headline. **CRITICAL PATH (default-deny, host override,
control-plane publish authorization — Articles I/VI).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T031 [P] [US2] Integration test `apps/api/test/us2-share-permission-control.spec.ts` (CRITICAL PATH, SC-002/SC-003, FR-005/FR-007/FR-008/FR-009) — **US2-AS1 (default-deny)**: in a host-only room a non-authorized participant `POST /share/start` → 403 `SHARE_NOT_PERMITTED`, **no** share track grant, `screen_share.start_denied` recorded; **US2-AS2 (grant)**: host `POST /share/permission/grant { participantId }` → a `ScreenShareGrant` upserted, `screen_share.permission_granted` (actor host, target participant) recorded, and the granted participant can then start a share; **US2-AS3 (revoke + stop in-progress)**: host `POST /share/permission/revoke` → `revokedAt` set, `screen_share.permission_revoked` recorded, the participant can no longer start, and a clearly-revoked in-progress share by that participant is stopped (`endReason: 'permission_revoked'`, `share_stopped` push); **US2-AS4 (host stop-any wins)**: any active share started by a participant → host `POST /share/stop { shareEventId }` ends it regardless of who started it (host override), `screen_share.stopped` (`endReason: 'host_stopped'`) recorded; **US2-AS5 (policy change)**: host `POST /share/permission/policy { permissionMode: 'ALL_PARTICIPANTS' }` → recorded `screen_share.policy_changed` (before/after) and a subsequent participant start is now allowed; switching back to `HOST_ONLY` re-applies default-deny; **US2-AS6 (template default)**: with the template-policy stub supplying a default the room's initial `permissionMode` matches it; with none supplied the safe `HOST_ONLY` applies; a non-host attempting any of policy/grant/revoke → 403 `SHARE_PERMISSION_DENIED` + `screen_share.permission_denied` recorded
- [X] T032 [P] [US2] Integration test `apps/api/test/screen-share-publish-authz.spec.ts` (CRITICAL PATH, SC-002, FR-006) — **control-plane publish authorization**: assert the **base** 004 media credential (`POST /session/media-token`) carries **no** screen-share publish capability; only an authorized `POST /share/start` mints a credential **with** `canPublishScreenShare:true` (assert the augmented grant differs); an **unauthorized** identity's start gets **no** grant at all (403 `SHARE_NOT_PERMITTED`, recorded) — i.e. a client that already holds a base credential cannot publish a share track because the control plane never granted the screen-share publish capability (the publish-bypass is refused at the authorization layer, not the UI); a host/granted participant's start by contrast yields the augmented credential
- [X] T033 [P] [US2] Pure unit test for the share-authorization resolver `apps/api/test/screen-share-authz.spec.ts` (SC-002, FR-005) — exercise the side-effect-free `canStartShare({ callerIsHost, permissionMode, hasActiveGrant })` and `isHostAction({ tokenPurpose })` used by the service: host → always true; `ALL_PARTICIPANTS` → any connected participant true; `HOST_ONLY`/`EXPLICIT_GRANT` + active grant → true, else false; a `guest_session` token is non-host (host-only actions denied), a `meeting_host` token for this meeting is host (resolved exactly as 004's `MediaModeService`) — no DB/SDK, fast unit test pinning the default-deny matrix

### Backend implementation for User Story 2

- [X] T034 [P] [US2] Add the host-permission DTOs to `apps/api/src/media/dto/screen-share.dto.ts` (extend): `SetSharePolicyDto` (`sessionToken`, `permissionMode`), `SharePolicyDto` (`meetingId`, `permissionMode`, `previousPermissionMode`, `changedByActor`, `changedAt`, `correlationId`), `GrantSharePermissionDto`/`RevokeSharePermissionDto` (`sessionToken`, `participantId`), `SharePermissionGrantDto` (`meetingId`, `participantId`, `resolvedIdentityKey`, `grantedByActor`/`revokedAt`, `grantedAt`, `correlationId`) per contracts/screen-share-permission.md, with explicit `@ApiProperty({ type })`
- [X] T035 [US2] Extend `apps/api/src/media/screen-share.service.ts` with the host-control paths: `setPolicy({ sessionToken, meetingId, permissionMode })` — require host (else 403 `SHARE_PERMISSION_DENIED` + `screen_share.permission_denied` recorded), guarded update of `ScreenShareState.permissionMode` (before/after), record `screen_share.policy_changed`, publish `shareState`; `grantPermission({ sessionToken, meetingId, participantId })` — require host, resolve the target participant's `resolvedIdentityKey` (404 `NOT_FOUND` if not in this room), upsert a `ScreenShareGrant` (idempotent on `@@unique([screenShareStateId, resolvedIdentityKey])`, clear any prior `revokedAt`), record `screen_share.permission_granted`, publish `shareState`; `revokePermission(...)` — require host, set `revokedAt` (record `screen_share.permission_revoked`), and **stop a clearly-revoked in-progress share** by that participant (reuse `stopShare` internals, `endReason: 'permission_revoked'`, `share_stopped` push), 409 `INVALID_SHARE_STATE` only when explicitly inconsistent; reuse the in-handler host-check seam (a `meeting_host` token = host) so co-host delegation (003/014) flows through unchanged. Default-deny everywhere; raw `PrismaClient` org-claim scoping (depends on T023, T034)
- [X] T036 [US2] Create the host permission-control controller `apps/api/src/media/screen-share-admin.controller.ts` (`@Public()`, host token verified in-handler) per contracts/screen-share-permission.md "Host permission control": `POST /session/:meetingId/share/permission/policy` (`SetSharePolicyDto`; 200 `SharePolicyDto`; 403 `SHARE_PERMISSION_DENIED`/`INVALID_TOKEN`; 404 `NOT_FOUND`), `POST /session/:meetingId/share/permission/grant` (`GrantSharePermissionDto`; 200 `SharePermissionGrantDto`), `POST /session/:meetingId/share/permission/revoke` (`RevokeSharePermissionDto`; 200 `SharePermissionGrantDto`; 409 `INVALID_SHARE_STATE`) — register in `MediaModule` (depends on T035)

### API client regeneration (after US2 backend)

- [X] T037 [US2] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T036)

**Checkpoint**: US1 + US6 + US2 — default-deny sharing enforced at the control plane (unauthorized start
blocked + recorded, no publish grant), host grant/revoke/general-policy/stop-any with host override always
winning, the template-seam initial default (host-only fallback), and the one-active-share invariant. The
**complete MVP backend** (the SC-002/SC-003/SC-005 critical paths). Provable headline guarantee: "only the
right person shares, and the wrong document never appears."

---

## Phase 6: User Story 7 — Every share action is recorded for the session timeline and audit (Priority: P1) 🎯 MVP (accountability)

**Goal**: Every trust-relevant action — start (with content type), stop, request, grant, deny, revoke,
takeover/replacement, spotlight change, and the denial of an unauthorized share/spotlight attempt — is
recorded so the session can be reconstructed and proven; each record identifies who acted, on what/whom,
when, the content type where applicable, before/after where applicable, and carries a correlation id for
timeline placement (013); per-viewer pin/unpin is **not** an audit event; records cannot be edited or
deleted through the application.

**Independent Test** (spec): perform each share action and confirm a corresponding record is emitted with
the required fields; confirm denials of unauthorized attempts are recorded; confirm per-viewer pin emits no
audit event; confirm records cannot be edited/deleted through the application.

**Why here** (plan: "full audit coverage = MVP", accumulates from Foundational): the typed share audit
constructors (T012) + the recorder allowlist (T012b) shipped in Foundational and each US1/US6/US2 service
already emits; this phase is the **cross-cutting coverage + append-only proof** that no trust-relevant
action is missed and the audit-vs-telemetry split holds. (US3/US4 actions are added to the catalog
assertion when those phases land — the suite is structured around `SCREEN_SHARE_ACTIONS` so a gap surfaces.)
**CRITICAL PATH (audit coverage + append-only — Article XIV).**

### Tests for User Story 7 (write FIRST for the MVP actions; extended after US3/US4)

- [X] T038 [P] [US7] Share audit-coverage test `apps/api/test/us7-share-audit-coverage.spec.ts` (CRITICAL PATH, SC-008, FR-027/FR-029/FR-030) — exercise every trust-relevant share action available at the MVP+V1 boundary and assert each emits with **actor-or-system, target (room or participant), action, content type where applicable, before/after where applicable, timestamp, and a correlation id**: `screen_share.started` (presenter, content type), `screen_share.stopped` (who/what ended it + `endReason`), `screen_share.taken_over` (+ prior `STOPPED`), `screen_share.permission_granted`/`permission_revoked` (host → participant), `screen_share.policy_changed` (before/after), `screen_share.start_denied` (unauthorized start), `screen_share.permission_denied` (non-host host-action) — and, once US3/US4 land, `screen_share.requested`/`request_granted`/`request_denied`/`request_cancelled` and `screen_share.spotlight_changed`/`spotlight_denied`; assert **per-viewer pin/unpin emits NO audit event** (it has no endpoint — assert the audit trail is unchanged by a pin, telemetry only, FR-030); assert no audit payload contains a token/secret or any shared content (only the content **type**); structure the suite around `SCREEN_SHARE_ACTIONS` so a future gap surfaces
- [X] T039 [P] [US7] Share append-only / recorder-seam test `apps/api/test/screen-share-audit-recorder-seam.spec.ts` (SC-008, FR-029) — assert `screen_share.*` events flow through the **existing** `AuditRecorder`/`AuditPort` into the 009-shaped `AuditEvent` table (the recorded Article XIV exception), that there is **no application path** to update or delete a `screen_share.*` `AuditEvent` (append-only; storage hardening is feature 009), that the domain `ScreenShareEvent` rows are likewise written with no destructive-edit code path (a request outcome updates only `requestState`/`decidedAt`/`decidedBy` on the original `REQUESTED` row + appends the decision event; an active-share end sets `endedAt` + appends `STOPPED` — data-model.md "Append-only"), and that an authorized auditor/admin read reconstructs the room's share history in chronological order — reuse the 001/002/003/004 append-only assertion idiom (mirrors `media-audit-recorder-seam.spec.ts`)

### Implementation for User Story 7

- [X] T040 [US7] Audit-emission audit (no new endpoint): walk `apps/api/src/media/screen-share.service.ts` + `screen-share-request.service.ts` (US3) + `screen-share-spotlight.service.ts` (US4) and confirm every state-changing path and every default-deny refusal calls the matching `apps/api/src/audit/screen-share-events.ts` constructor with the correlation id (the `x-correlation-id` from the existing middleware) and the before/after where applicable; confirm the paired `ScreenShareEvent` row is written in the same handler/transaction with the same correlation id (research C6: two records, one handler) so 013 can place each action on the session timeline; fix any gap surfaced by T038. This task is the explicit "every trust-relevant action is recorded" closure for the MVP actions (the V1 request/spotlight emissions are added in their phases and re-asserted by the extended T038) (depends on T035; T038 surfaces gaps)

**Checkpoint**: US7 — every MVP trust-relevant share action is recorded with the required fields through the
existing `AuditRecorder`, denials are recorded, per-viewer pin is not audited, and records are append-only
and reconstruct the share history in order. The accountability guarantee (the 009/013 seam) is provable.
**Critical path proven for the MVP slice; extended automatically as US3/US4 add their actions.**

---

## Phase 7: User Story 3 — A participant requests to share and the host grants or denies (Priority: P2) — V1

**Goal**: A participant not currently authorized can request to share; the host is notified and sees the
pending request and can grant or deny it individually; the requester is told the outcome; a grant lets them
share (subject to one-active-share), a deny does not; the requester can cancel a pending request; acting on
one request does not affect others; a participant who already has permission does not need to request.

**Independent Test** (spec): a non-authorized participant requests, the host is notified + sees it pending,
the host grants and the participant can then share (recorded), repeat with a deny (told + cannot share), and
a requester cancels a pending request.

**Why after the MVP slice** (plan + tasks note: "request-to-share = V1"): request-to-share is the
collaborative complement layered on the share + permission core (US1/US2); the host still decides
(default-deny preserved). It reuses the `ScreenShareEvent` `REQUESTED` row + the `ScreenShareGrant` upsert
US2 established.

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T041 [P] [US3] Integration test `apps/api/test/us3-request-to-share.spec.ts` (SC-004, FR-010/FR-011/FR-012/FR-013) — **US3-AS1 (request notifies host)**: a non-authorized participant `POST /share/request` → 201 `ShareRequestDto` (`requestState: 'PENDING'`), a `ScreenShareEvent` `REQUESTED`/`PENDING` row, `screen_share.requested` recorded, a `share_request` push to the **staff** room, and the request appears in the host's `GET /share` `pendingRequests`; **US3-AS2 (grant)**: host `POST /share/request/:id/decision { decision: 'GRANT' }` → row → `GRANTED`, a `ScreenShareGrant` upserted (the participant may now start), `screen_share.request_granted` recorded (actor host, target requester, timestamp, correlation id), the requester learns via `share_state`/their REST poll; **US3-AS3 (deny)**: `{ decision: 'DENY' }` → `DENIED`, `screen_share.request_denied` recorded, the participant cannot share; **US3-AS4 (cancel)**: the requester `POST /share/request/:id/cancel` before the host acts → `CANCELLED`, `screen_share.request_cancelled` recorded, no longer pending, no grant; a grant/deny/cancel on an already-decided request → 409 `SHARE_REQUEST_NOT_PENDING` (invalid transition, no change); **US3-AS5 (independence)**: with multiple pending requests acting on one does not grant/deny the others; **US3-AS6 (already permitted)**: a participant who already holds permission `POST /share/request` → 409 `ALREADY_PERMITTED` (FR-013); a duplicate request while one is pending → 409 `SHARE_REQUEST_PENDING`; a non-host decision → 403 `SHARE_PERMISSION_DENIED` (recorded); a non-requester cancel → 403 `SHARE_PERMISSION_DENIED`

### Backend implementation for User Story 3

- [X] T042 [P] [US3] Add the request DTOs to `apps/api/src/media/dto/screen-share.dto.ts` (extend): `RequestShareDto` (`sessionToken`), `DecideShareRequestDto` (`sessionToken`, `decision: 'GRANT'|'DENY'`), `CancelShareRequestDto` (`sessionToken`), and `ShareRequestDto` (`shareEventId`, `requesterParticipantId`, `requestState`, `requestedAt`, optional `decidedByActor`/`decidedAt`) per contracts/screen-share-permission.md "Request-to-share", with explicit `@ApiProperty({ type })`
- [X] T043 [US3] Create `apps/api/src/media/screen-share-request.service.ts`: `request({ sessionToken, meetingId })` — resolve the caller; if already authorized (host / `ALL_PARTICIPANTS` / active grant) → 409 `ALREADY_PERMITTED` (FR-013); if a pending `REQUESTED` row exists for the caller → 409 `SHARE_REQUEST_PENDING`; else append a `REQUESTED`/`PENDING` `ScreenShareEvent`, record `screen_share.requested`, publish `shareRequest` to the staff room; `decide({ sessionToken, meetingId, shareEventId, decision })` — require host (else 403 `SHARE_PERMISSION_DENIED` recorded), guarded transition the `REQUESTED` row PENDING→GRANTED/DENIED (else 409 `SHARE_REQUEST_NOT_PENDING`), on GRANT upsert a `ScreenShareGrant` (so the participant may start, subject to one-active-share), append `screen_share.request_granted`/`request_denied`, publish `shareState`/`shareRequest`; `cancel({ sessionToken, meetingId, shareEventId })` — require the **requester** (token identity; else 403 `SHARE_PERMISSION_DENIED`), guarded PENDING→CANCELLED (else 409 `SHARE_REQUEST_NOT_PENDING`), append `screen_share.request_cancelled`; acting on one request never touches others (per-row transitions). Raw `PrismaClient` org-claim scoping; reuse the host-check + grant-upsert seams from `ScreenShareService` (depends on T023, T035, T042)
- [X] T044 [US3] Add the request endpoints to the public screen-share controller `apps/api/src/media/screen-share.controller.ts` (extend, `@Public()`) per contracts/screen-share-permission.md: `POST /session/:meetingId/share/request` (`RequestShareDto`; 201 `ShareRequestDto`; 409 `ALREADY_PERMITTED`/`SHARE_REQUEST_PENDING`; 403 `INVALID_TOKEN`; 404 `NOT_FOUND`), `POST /session/:meetingId/share/request/:shareEventId/decision` (`DecideShareRequestDto`; 200 `ShareRequestDto`; 403 `SHARE_PERMISSION_DENIED`; 409 `SHARE_REQUEST_NOT_PENDING`; 404 `NOT_FOUND`), `POST /session/:meetingId/share/request/:shareEventId/cancel` (`CancelShareRequestDto`; 200 `ShareRequestDto`; 403 `SHARE_PERMISSION_DENIED`; 409 `SHARE_REQUEST_NOT_PENDING`; 404 `NOT_FOUND`) — wire `ScreenShareRequestService` into `MediaModule` (depends on T043)

### API client regeneration (after US3 backend)

- [X] T045 [US3] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T044)

**Checkpoint**: US3 — request-to-share with host grant/deny (individually, recorded), requester cancel,
already-permitted/duplicate guards, and staff-only request visibility on the wire — the collaborative
complement to host control without weakening default-deny (the SC-004 path).

---

## Phase 8: User Story 4 — Everyone is focused on the active presenter via spotlight (Priority: P2) — V1

**Goal**: When someone presents, the host can focus the room on the active presenter (spotlight) so the
presenter + shared content are the emphasized focus for the intended audience; starting a share can raise
the presenter to spotlight per the room policy; the host can spotlight/un-spotlight explicitly; spotlight is
a host-authoritative room-level control (consistent with 004's room-mode model) and is recorded; a non-host
attempt is denied + recorded; when a spotlighted presenter's share ends the spotlight resolves sensibly.

**Independent Test** (spec): an authorized presenter shares, the host spotlights them and the presenter/
content is the emphasized focus for participants (recorded with actor + timestamp), the host un-spotlights
and focus returns, and a non-host cannot set the room spotlight.

**Why after US1/US2** (plan + tasks note: "spotlight = V1"): spotlight is the niche-aware focus enhancement
on a working share (US1) + host control (US2); it is host-authoritative — a recorded control action
mirroring 004's `MediaModeService` (guarded LWW, audited, broadcast). It reuses the
`ScreenShareState.spotlight*` fields + the `autoSpotlightOnShare` policy.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T046 [P] [US4] Integration test `apps/api/test/us4-presenter-spotlight.spec.ts` (SC-006, FR-017/FR-018/FR-019/FR-020) — **US4-AS1 (spotlight)**: with an active presenter the host `POST /share/spotlight { spotlightParticipantId }` → 200 `SpotlightDto`, `ScreenShareState.spotlightParticipantId` set, `screen_share.spotlight_changed` recorded (previous/new target, actor host, timestamp, correlation id), a `share_state` push carries the spotlight target; **US4-AS2 (un-spotlight / share ends)**: `{ spotlightParticipantId: null }` clears it; and when the spotlighted presenter's share ends (stop/takeover/disconnect) the spotlight resolves sensibly (cleared or prior focus, FR-020) consistently for all; **US4-AS3 (auto-spotlight policy)**: with `SCREEN_SHARE_AUTO_SPOTLIGHT=true` an authorized start raises the presenter to spotlight automatically; with it false sharing does not auto-spotlight and the host can spotlight manually; **US4-AS4 (non-host denied)**: a non-host `POST /share/spotlight` → 403 `SHARE_SPOTLIGHT_DENIED` + `screen_share.spotlight_denied` recorded, the spotlight unchanged; **US4-AS5 (recorded fields)**: every spotlight change records actor + previous/new target + timestamp + correlation id; **US4-AS6 (mode consistency)**: spotlight resolves consistently with the 004 room mode (it emphasizes the presenter/share without contradicting the mode) — last-write-wins on the room-level spotlight (concurrent co-host changes converge, Edge Cases)

### Backend implementation for User Story 4

- [X] T047 [P] [US4] Add the spotlight DTOs to `apps/api/src/media/dto/screen-share.dto.ts` (extend): `SetSpotlightDto` (`sessionToken`, `spotlightParticipantId: string|null`) and `SpotlightDto` (`meetingId`, `spotlightParticipantId`, `previousParticipantId`, `changedByActor`, `changedAt`, `correlationId`) per contracts/screen-share-session.md, with explicit `@ApiProperty({ type })`
- [X] T048 [US4] Create `apps/api/src/media/screen-share-spotlight.service.ts` (mirrors 004's `media-mode.service.ts` exactly): `setSpotlight({ sessionToken, meetingId, spotlightParticipantId })` — require host (else 403 `SHARE_SPOTLIGHT_DENIED` + `screen_share.spotlight_denied` recorded, spotlight unchanged), validate the target participant is in this room (404 `NOT_FOUND` otherwise), guarded **last-write-wins** update of `ScreenShareState.spotlightParticipantId`/`spotlightSetByAccountId`/`spotlightChangedAt` (the 004 `MediaModeService` LWW pattern — concurrent co-host writes converge), record `screen_share.spotlight_changed` (previous/new), publish `shareState` with the spotlight target; expose the **auto-spotlight-on-share** hook called by `ScreenShareService.startShare` when `autoSpotlightOnShare` (FR-018) and the **resolve-on-share-end** hook called by `stopShare`/takeover/the sweeper when the spotlighted presenter's share ends (FR-020). Raw `PrismaClient` org-claim scoping (depends on T023, T034)
- [X] T049 [US4] Add the spotlight endpoint to the public screen-share controller `apps/api/src/media/screen-share.controller.ts` (extend, `@Public()`) per contracts/screen-share-session.md: `POST /session/:meetingId/share/spotlight` (`SetSpotlightDto`; 200 `SpotlightDto`; 403 `SHARE_SPOTLIGHT_DENIED`/`INVALID_TOKEN`; 404 `NOT_FOUND`) — wire `ScreenShareSpotlightService` into `MediaModule` and wire the auto-spotlight/resolve hooks into `ScreenShareService` (T023) (depends on T048)

### API client regeneration (after US4 backend)

- [X] T050 [US4] Regenerate `@repo/api-client` (`openapi:emit` → `generate`) and commit `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify `pnpm -r typecheck` green (depends on T049)

**Checkpoint**: US4 — host-authoritative presenter spotlight (set/clear, LWW, recorded with before/after +
correlation id), auto-spotlight-on-share policy, non-host denial recorded, and sensible spotlight
resolution when the share ends — the niche-aware focus enhancement (the SC-006 path). The **complete V1
backend**.

---

## Phase 9: Realtime — the four `/session` share push events (extends the 004 gateway)

**Purpose**: Emit the four committed share deltas on the **existing** 004 `/session` socket.io gateway
(push-only). The `SessionRealtimePort` methods shipped in Foundational (T014/T015) so the services already
publish through the port; this phase implements the gateway emitters and extends the web socket hook to
invalidate the cache on each share delta. No new namespace, no new client→server message, no new
authorization surface (the 004 handshake/room-join covers share).

**Why after the REST plane** (plan: "extend the `/session` gateway with the share push events"): the gateway
re-emits committed REST deltas; it carries no mutations. Tests use the recording adapter (T015), so the
suite never opens a socket.

- [X] T051 [P] Extend the gateway `apps/api/src/media/media.gateway.ts` (the default `SessionRealtimePort` adapter): implement the four share emitters — `shareState`/`shareStarted` → `session:share_state`/`session:share_started` to `session:<meetingId>`, `shareStopped` → `session:share_stopped` to `session:<meetingId>`, `shareRequest` → `session:share_request` to `session:<meetingId>:staff` **only** (host/staff room — a participant never receives another's request data, default-deny on the wire), per contracts/screen-share-realtime.md; **null-guard every emit** (`server` is undefined in unit tests that bind the recording adapter — the 004 pattern). Spotlight rides `session:share_state` (no separate event); per-viewer pin produces no event
- [X] T052 [P] Gateway share-emit unit test `apps/api/test/screen-share-gateway.spec.ts` (SC-009) — against the gateway with a mocked `server`: assert `shareStarted`/`shareStopped`/`shareState` emit to `session:<meetingId>` and `shareRequest` emits to `session:<meetingId>:staff` only (not the participant room), and that every emit is null-safe when `server` is undefined; the share payloads are PII-minimal (display name + state, never shared content) (depends on T051)
- [X] T053 [P] Extend the web session socket hook `apps/web/src/hooks/use-session-socket.ts`: handle the four new share push events (`session:share_state`, `session:share_started`, `session:share_stopped`, `session:share_request`) by **invalidating the relevant TanStack Query cache** (the share-state query) so the room/host views refetch the authoritative `GET /session/:meetingId/share` (the socket is a push hint; REST reconciles — the 004 `use-session-socket` pattern); add share socket fixtures to `apps/web/src/test/msw.ts` (or a sibling socket-fixtures util) so component tests stay on MSW + fixtures, no live socket
- [X] T054 [P] Web share socket-hook component test `apps/web/src/pages/session/session-socket.test.tsx` (extend, or a new `screen-share-socket.test.tsx`) (SC-009) — a simulated `session:share_started`/`session:share_stopped` delta triggers a cache invalidation/refetch so the active-share tile appears/clears; a `session:share_state` delta with a new spotlight target flips the room focus; a `session:share_request` delta surfaces a pending request in the host view only; disabling the socket falls back to the REST poll — via fixtures, no live socket (depends on T053)

**Checkpoint**: the four share push events ride the existing `/session` gateway (staff-room scoping for
requests), the web hook reconciles by cache-invalidation, and the REST poll fallback is intact —
server-authoritative share state propagated to all entitled participants (the SC-009 path), provable via
fixtures with no live socket/SFU.

---

## Phase 10: Frontend — share controls, picker, spotlight, request-to-share, host grant/deny (US1–US4)

**Purpose**: The consolidated web room surface for the backend stories — the share picker (screen/window/
tab via the mocked `getDisplayMedia` + the augmented credential), the presenter-spotlight UI, the
request-to-share affordance with host grant/deny prompts, and the share-control TanStack Query hooks. This
follows the plan's Phase 2 ordering ("frontend: `lib/livekit` getDisplayMedia + share-track publish,
`use-screen-share` control hooks, room share controls"). Each control is tagged by the story it serves;
frontends consume `@repo/api-client` only (Article XIX) and mock HTTP via MSW from the OpenAPI contract
(Article XX); the LiveKit client incl. `getDisplayMedia` is mocked at the `lib/livekit.ts` boundary so no
real screen capture runs.

- [X] T055 [US1] Extend the web media boundary `apps/web/src/lib/livekit.ts` (the mockable `livekit-client` factory): add `getDisplayMedia` screen-capture (screen/window/tab source selection via the browser picker) + screen-share **track publish/unpublish** using the `serverUrl` + the **augmented** `mediaToken` returned by `POST /share/start`; when `serverUrl` is `null` it stays in a "media plane unavailable" state and the share is mocked (the 004 behavior) — this is the only file that touches the media SDK so tests mock it at the module boundary (depends on T026)
- [X] T056 [US1] Create the share-control hook `apps/web/src/hooks/use-screen-share.ts` (TanStack Query, control endpoints over `@repo/api-client` only): the share-state query (`GET /session/:meetingId/share`) + mutations for start/stop (`POST /share/start`,`/stop`), and (added in their phases) policy/grant/revoke (US2), request/decision/cancel (US3), spotlight (US4); extend `apps/web/src/test/msw.ts` with openapi-msw typed handlers for the `/session/.../share*` operations (single mock layer) (depends on T026, T037, T045, T050)
- [X] T057 [US1] Extend the web media-room hook `apps/web/src/hooks/use-livekit-room.ts`: publish/unpublish the screen-share track on share start/stop (driving the `lib/livekit` track methods), expose the active remote share track to the room view, and expose the **per-viewer pin** state (client-only, set in US5) so the rendered focus can prefer a pinned tile — NOT TanStack Query (the media plane, the 004 R12 split) (depends on T055)
- [X] T058 [US1] Extend the web live-room page `apps/web/src/pages/session/room.tsx` (the US1 share slice): render a **Share** control enabled per the server `canShare`; on activate, invoke `lib/livekit` `getDisplayMedia` (screen/window/tab picker), call `POST /share/start` with the chosen `contentType`, publish the track, and render the active-share tile distinct from camera; a **Stop sharing** control (presenter) calls `POST /share/stop`; with `serverUrl: null` render the control-plane share state + a "media plane unavailable" notice; route a `403 SHARE_NOT_PERMITTED` to a "request to share" affordance (errors.md frontend mapping); the share affordance is keyboard-operable and "is sharing" carries a non-color cue (depends on T056, T057)
- [X] T059 [P] [US2] Extend `apps/web/src/pages/session/room.tsx` with the **host permission controls** (host-only UI, server still authorizes): an "allow participants to share" policy toggle (`POST /share/permission/policy`), per-participant **grant/revoke** affordances on the roster (`POST /share/permission/grant`/`revoke`), and a **host stop** on the active share (`POST /share/stop { shareEventId }`); non-hosts never see these (RBAC/host-check hides the UI; the server re-checks). The host stop reflects "host override" (depends on T056)
- [X] T060 [P] [US3] Extend `apps/web/src/pages/session/room.tsx` with the **request-to-share** flow: an unauthorized participant sees a "Request to share" button (`POST /share/request`) and learns the outcome from the refreshed share state; the **host** sees a pending-requests list (from `GET /share` `pendingRequests`, refreshed by the `share_request` socket delta) with per-request **grant/deny** (`POST /share/request/:id/decision`) and the requester can **cancel** (`POST /share/request/:id/cancel`); acting on one request does not touch others (depends on T056)
- [X] T061 [P] [US4] Extend `apps/web/src/pages/session/room.tsx` with the **presenter spotlight** UI (host-only): a spotlight/un-spotlight control on the active presenter (`POST /share/spotlight`) that emphasizes the presenter/shared content for the room; the spotlight target arrives via the `share_state` socket delta; **focus management** announces the spotlight change to assistive technology (WCAG 2.2 AA) and "is spotlighted" carries a non-color cue; a non-host never sees the control (depends on T056)
- [X] T062 [US1] Wire any new web routes/entry for the share controls into the existing `/session/:meetingId` room (no new route needed — share is in-room) and add **all** US1–US4 share i18n keys to `apps/web/src/locales/en.ts` + `apps/web/src/locales/hi.ts` under a `session.share.*` namespace (start/stop share, source picker labels, request-to-share, grant/deny, spotlight, "is sharing"/"is spotlighted" indicators, "media plane unavailable", error notices) — **no hardcoded strings** (cross-cutting, FR-032); labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, niche-aware relabel deferred to the 011 template/i18n seam (depends on T058, T059, T060, T061)
- [X] T063 [P] [US1] Extend the frontend share spec `apps/web/src/pages/session/screen-share.test.tsx` to cover the US2/US3/US4 surfaces (RTL + MSW + mocked `lib/livekit`): the host policy toggle + grant/revoke + host-stop call the generated client; the request-to-share button + host grant/deny prompts render and call the client and one decision does not affect another; the spotlight control calls the client and announces the focus change; the share affordance respects `canShare`; no annotation affordance is present (SC-014); spotlight/request controls are keyboard-operable with non-color cues and i18n keys (SC-013) (depends on T062)

**Checkpoint**: the web room presents the full share surface — picker (screen/window/tab), host
permission/grant/revoke/stop, request-to-share with host grant/deny, and presenter spotlight — all over the
generated client + MSW + mocked media SDK, accessible and i18n'd. (US5 per-viewer pin lands next.)

---

## Phase 11: User Story 5 — A viewer pins the shared content to keep it in focus (Priority: P3) — client-only

**Goal**: A viewer can pin the shared content (or a participant) so it stays in focus on **their own**
screen regardless of active-speaker changes; pinning is a personal, per-viewer choice that does not change
what others see and does not affect the host's room-level spotlight; a personal pin takes precedence over
the room spotlight for that viewer until they unpin; the pin clears when the pinned content ends.

**Independent Test** (spec): with an active share, one viewer pins the shared content and it stays in focus
on their screen as the active speaker changes, the other viewer's view is unaffected, and unpinning returns
the viewer to default.

**Why last / client-only** (plan + spec: "per-viewer pin = P3, client-only, no audit; consistent with
004's personal-layout model"): pinning is a personal-view comfort/accessibility control with **no backend,
no endpoint, no DB column, and no audit event** (FR-021/FR-030, data-model.md "does NOT store … per-viewer
pin"). It is implemented entirely in the room component/media hook, mirroring 004's per-viewer personal
layout.

### Tests for User Story 5 (frontend-only; no API test)

- [X] T064 [P] [US5] Frontend per-viewer pin spec `apps/web/src/pages/session/screen-share-pin.test.tsx` (SC-007, FR-021/FR-022/FR-023) — RTL + MSW + mocked `lib/livekit` with an active share: **US5-AS1**: a viewer pins the shared content and it stays the in-focus tile as the (mocked) active-speaker changes; **US5-AS2**: unpinning returns to the default (follow active speaker / room mode); **US5-AS3**: a pin affects only that viewer's component state (no API call, no shared state — assert no `/share` mutation fires on pin/unpin); **US5-AS4**: with a room spotlight set (a `share_state` delta), the viewer's **personal pin takes precedence** for their own screen until they unpin; **US5-AS5**: when the share ends (`session:share_stopped`) the pin clears sensibly (no stale pinned tile) and the view returns to default; the pin control is keyboard-operable and announces the focus change (WCAG 2.2 AA); **assert no audit event** is implied (there is no endpoint to call)

### Implementation for User Story 5

- [X] T065 [US5] Implement the per-viewer pin in `apps/web/src/pages/session/room.tsx` + `apps/web/src/hooks/use-livekit-room.ts` (client-only state, no API): a **pin/unpin** control on the shared-content tile (and on participant tiles) that sets a local `pinnedTrackId`; the room render prefers the pinned tile over active-speaker/room-mode/spotlight for **this viewer only**; the pin is cleared when the underlying track ends (the `session:share_stopped` delta / track-ended SDK signal); pinning fires **no** network request and is **not** audited (FR-030); add the US5 pin i18n keys to `apps/web/src/locales/{en,hi}.ts` (pin/unpin, "pinned" indicator) (depends on T058, T057)

**Checkpoint**: US5 — a per-viewer personal pin that keeps shared content in focus for that viewer only,
takes precedence over the room spotlight client-side, clears when the content ends, and is never audited or
sent to the server — the P3 comfort/accessibility control (the SC-007 path). **All seven user stories
complete.**

---

## Phase 12: Admin (staff observation read — optional surface)

**Purpose**: Surface "who is sharing / spotlight" on the staff session view (read-only) from the
authoritative share-state read, consistent with 004's staff observation surface. No new write surface.

- [ ] T066 DEFERRED (optional surface — no backend seam exists) Extend the admin session view `apps/admin/src/pages/sessions/…` (read-only) to surface the current active share (presenter + content type) and the spotlight target. **Not implementable as-is**: the only staff observation endpoint on the wire is `GET /orgs/:orgId/session/:meetingId/roster` and its `SessionRosterDto` carries **no** share/spotlight fields (verified against `packages/api-client/src/schema.ts` + `apps/api/src/media/dto/session-room.dto.ts`); no `@OrgScoped` staff share-state read is exposed (the share-state read is the public token-verified `GET /session/:meetingId/share`, not a staff surface). Per the strict build-order rule this cannot be built here without adding a backend staff surface that the backend phase did not ship, and Phase 12 is explicitly an **optional** surface. The participant/host room (Phase 10) is the in-scope share UI and is complete. When a staff share-state read is added (or share fields are added to `SessionRosterDto`), wire it here. (was: depends on T026)
- [ ] T067 DEFERRED (depends on T066) Admin share-view spec `apps/admin/src/pages/sessions/screen-share-view.test.tsx` — deferred with T066: there is no staff share-state surface to test against. The web room share surface is covered by `apps/web/src/pages/session/screen-share.test.tsx` + `screen-share-pin.test.tsx`.

**Checkpoint**: staff can observe the live share/spotlight state for owned meetings (read-only,
tenant-isolated). (Optional surface — the core feature is the participant/host room.)

---

## Phase 13: Polish & Cross-Cutting Concerns

**Purpose**: The cross-cutting tenant-isolation + template-seam + audit-catalog completeness suites, the
i18n/a11y completeness pass, the annotation-extensibility (FR-034) assertion, the deferred-dependency
closure note, the quickstart walkthrough, and the final full gate.

- [X] T068 [P] Share tenant-isolation suite `apps/api/test/screen-share-tenant-isolation.spec.ts` (CRITICAL PATH, SC-010, FR-028) — two orgs seeded; every share surface (share-state read, start, stop, policy, grant, revoke, request, decision, cancel, spotlight, and the staff observation read) returns 403/404/empty/refused for foreign resources — cross-tenant ids indistinguishable from nonexistent across all three new tenant-owned models; a HOST cannot act on another host's meeting; no share state / active share / request / spotlight / record of one org is visible or actionable by another on any surface or on the wire (the staff-room socket scoping)
- [X] T069 [P] Share template-seam test `apps/api/test/screen-share-template-seam.spec.ts` (SC-012, FR-009) — bind a `TemplateSharePolicyPort` stub returning a non-default policy (e.g. `EXPLICIT_GRANT` with a pre-grant, simulating education instructor-only) and assert the room's initial `permissionMode` matches it on first share-relevant action; with the **default** `HostOnlySharePolicyAdapter` the safe `HOST_ONLY` applies; a host's later explicit `POST /share/permission/policy` **overrides** the template default and is recorded (`screen_share.policy_changed`) — the seam is consumed with a safe default and replaced, not rebuilt, when 011 lands
- [X] T070 [P] Share audit-catalog completeness test `apps/api/test/screen-share-audit-catalog.spec.ts` (SC-008) — assert every action string in `SCREEN_SHARE_ACTIONS` (`packages/shared/src/audit.ts`) is emitted by at least one code path (assert against the typed constructors in `apps/api/src/audit/screen-share-events.ts`) and is in the recorder's `KNOWN_ACTIONS` allowlist (T012b), guaranteeing SC-008 has no silent gaps as the feature grows (depends on T012 + all backend phases)
- [X] T071 [P] Annotation-extensibility (FR-034 / SC-014) assertion test `apps/api/test/screen-share-extensibility.spec.ts` — assert the share/permission event model accommodates a future participant-scoped annotation overlay **without reshaping**: the `ScreenShareEventType` enum is open (a new annotation event type would be additive), the `ScreenShareEvent.activeShareEventId` self-link can attach an overlay event to an active `STARTED` row, and **no annotation behavior/affordance exists at MVP/V1** (no annotation event type is emitted, no annotation endpoint exists) — the design-review proof that the seam is present and unused (no partial annotation surface ships)
- [X] T072 [P] i18n completeness pass: every new share string resolves from `apps/web/src/locales/{en,hi}.ts` and `apps/admin/src/locales/{en,hi}.ts` — no hardcoded literals (lint/grep check; cross-cutting, FR-032); participant-facing labels default to the tele-therapy vocabulary ("Practitioner" for HOST) per Article II + the MVP-vertical standing decision, with niche-aware relabel deferred to the 011 template/i18n seam; the share model (content-type enum, permission-mode enum) stays invariant across verticals (relabel = i18n only)
- [X] T073 [P] WCAG 2.2 AA review + fixes on the share surfaces — `apps/web/src/pages/session/room.tsx` (share/stop control, source-picker affordance, host policy/grant/revoke, request-to-share + host grant/deny prompts, spotlight control, per-viewer pin): labels, **keyboard-operability of every share control**, focus management so a spotlight/pin focus change is **announced to assistive technology** (ARIA live region), "is sharing / is spotlighted / pinned" carries a **non-color cue** (icon + text, not color alone), contrast, and keyboard-only completion (FR-033, SC-013, cross-cutting)
- [X] T074 Verify the deferred-dependency seams are recorded and testable: add/confirm focused notes/tests that the `TemplateSharePolicyPort` (011, host-only default — proven by T069), the `ShareRecordingPort` (008/012, no-recording default — `recordingActive` stays `false`, sharing never blocked on consent grounds here), the augmented `MediaServerPort` screen-share publish capability (research C7 — proven by T032), the `AuditRecorder` (009, events through the existing interface — proven by T039), and the `ScreenShareEvent` timeline-feed (013, the data shape carried, no view built here) are consumed via ports/seams with safe defaults and **replaced, not rebuilt**, when their owning feature lands (plan "Deferred dependencies"); and that this feature **owns** screen sharing (no earlier-feature stub is replaced — all seams are forward dependencies) (depends on T016, T017, T013, T012)
- [X] T075 Final client regeneration + drift check: `pnpm --filter @repo/api openapi:emit` → `pnpm --filter @repo/api-client generate`; commit the final `packages/api-client/src/schema.ts` + `apps/api/openapi.json`; verify the web/admin MSW layers still typecheck against the final schema (Articles XI/XIX/XX) (depends on all backend phases)
- [ ] T076 DEFERRED (manual, not CI-automatable in the autonomous run): the `specs/005-screen-share/quickstart.md` §5/§6 control-plane happy path (host start → augmented credential → participant grant/request/decision → spotlight → host stop) and the live screen-capture/publish require a human observing two live clients with a running SFU. The equivalent **contract** behavior is fully covered automatically: start/stop + augmented credential by `us1-screen-share-lifecycle`/`screen-share-publish-authz`, default-deny + host control by `us2-share-permission-control`, one-active-share by `us6-one-active-share`, request-to-share by `us3-request-to-share`, spotlight by `us4-presenter-spotlight`, propagation by the share socket fixture test (T054), and audit by `us7-share-audit-coverage`. The share-state read + start were exercised against the dev stack with empty `LIVEKIT_*` (serverUrl null) during the integration run
- [X] T077 Quality gates from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` — all green before the stage reports success (Article XVIII) (depends on all prior tasks)

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — T001 (env example) / T002 (env loader) can start immediately; T002
  should land before any service reads `SCREEN_SHARE_MAX_CONCURRENT`/`SCREEN_SHARE_AUTO_SPOTLIGHT`.
- **Foundational (Phase 2)**: depends on Setup. **Blocks all user stories.** Internal order:
  T003 → T004 → T005 (schema + migration) → T006 → T007 (tenant registration + test); T008 → T009 → T010
  (shared catalog); T011, T012 → T012b (api foundation — T012 and T012b both need T008; T012b is sequential,
  it edits the single recorder file and must land before any share audit event is emitted); T013 (augmented
  grant), T014 → T015 (realtime port + no-op/recording adapter), T016, T017 (cross-feature ports) — T013/
  T016/T017 independent, all [P].
- **US1 (Phase 3)**: after Foundational. **First story (share spine)** — start/stop + the augmented publish
  credential + the one-active-share guarded-CAS/takeover (implemented here) + the share-state read + the
  audit catalog. Everything else reuses its service, rows, mappers, and ports.
- **US6 (Phase 4)**: after US1 (the invariant is intrinsic to US1's `start` — this phase **proves** the
  guarded-CAS/takeover under contention and lands the configurable-concurrency surface). Critical-path
  SC-005. No new endpoint.
- **US2 (Phase 5)**: after US1 + US6 (host control gates the start path; default-deny + the control-plane
  publish authorization is the security headline). Critical-path SC-002/SC-003.
- **US7 (Phase 6)**: after US1 + US6 + US2 (audit accumulates from Foundational; this phase is the
  cross-cutting coverage + append-only proof for the MVP actions, extended automatically as US3/US4 add
  theirs). Critical-path SC-008.
- **US3 (Phase 7)**: after the MVP slice (request-to-share layered on share + permission; reuses the
  `REQUESTED` row + grant upsert). V1.
- **US4 (Phase 8)**: after the MVP slice (host-authoritative spotlight mirroring 004's mode LWW; reuses the
  `ScreenShareState.spotlight*` fields). V1.
- **Realtime (Phase 9)**: after the user-story REST plane (the gateway re-emits committed REST deltas; it
  carries no mutations). The four `SessionRealtimePort` methods shipped in Foundational so services already
  publish through them; this phase adds the gateway emitters + the web socket-hook handling.
- **Frontend (Phase 10)**: after the V1 backend + client regen (consolidated room surface for US1–US4 so the
  picker + host controls + request + spotlight ship coherently; the plan's Phase 2 frontend ordering). Each
  control tagged by its story.
- **US5 (Phase 11)**: after the frontend share surface (per-viewer pin is client-only on the room component;
  no backend/contract change). P3.
- **Admin (Phase 12)**: after US1 client regen (read-only staff observation; optional).
- **Polish (Phase 13)**: after all desired stories + realtime + frontend; T077 is the final gate.

### Within each user story

API test tasks ([P], must fail first) → backend implementation → `@repo/api-client` regeneration →
frontend (consolidated in Phase 10, tagged by story). Backend always precedes client regeneration; client
regeneration always precedes the frontend that consumes the new operations (binding rule, Articles XI/XIX).
The pure resolver tests (T028 takeover, T033 authz) are unit tests with no HTTP and no client dependency.
**US5 (and the per-viewer pin generally) carries no backend/regen step** (no contract change, no endpoint,
no DB column, no audit) and says so. The socket `/session` channel is push-only and **not** part of the
OpenAPI contract (screen-share-realtime.md) — it never gates client regeneration.

### Critical path (plan Constitution Check XV + Testing section)

Foundational (T003–T017) → augmented publish credential (T013) → share start/stop + one-active-share
implemented (T023) → one-active-share contention proven (T027) → control-plane publish authorization +
default-deny (T031, T032) → audit coverage (T038) → append-only (T039) → tenant isolation (T068) → template
seam (T069). These carry required tests and **must never be deferred**. The three headline critical paths
are **(a)** control-plane publish authorization / default-deny (T013/T031/T032/T033), **(b)** the
one-active-share invariant under contention (T023/T027/T028), and **(c)** share audit coverage + append-only
(T038/T039/T070).

---

## Parallel Examples

```text
# Phase 2, after T005 (migration) + T009 (shared barrel) land — independent foundational tracks:
Track A: T006 → T007                 (tenant registration + test, packages/database)
Track B: T010                        (shared audit catalog test)
Track C: T011, T012 → T012b          (error codes / share audit constructors; T012b widens the runtime
                                      recorder allowlist after T012, sequential)
Track D: T013, T014 → T015, T016, T017 (augmented grant / realtime port + no-op / template + recording ports)

# Phase 3 (US1): the integration suites + the frontend spec in parallel, before implementation:
T018 us1-screen-share-lifecycle | T019 us1-share-state-read | T020 screen-share.test.tsx

# Phase 4 (US6): the contention suite + the pure resolver unit test in parallel before/with implementation:
T027 us6-one-active-share | T028 screen-share-takeover-resolution

# Phase 5 (US2): the permission suite + publish-authz + the authz unit test in parallel:
T031 us2-share-permission-control | T032 screen-share-publish-authz | T033 screen-share-authz

# Phase 10 frontend: the per-story room extensions in parallel after T056 (the control hook) lands:
T059 host controls (US2) | T060 request-to-share (US3) | T061 spotlight (US4)

# Phase 13: the cross-cutting suites in parallel:
T068 tenant-isolation | T069 template-seam | T070 audit-catalog | T071 extensibility

# Story-level parallelism after the MVP slice (US1+US6+US2+US7) completes (if capacity allows):
Developer A: Phase 7 (US3) | Developer B: Phase 8 (US4) | Developer C: Phase 9 (realtime)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): the env vars, the additive schema + migration + tenant registration,
   the shared `SCREEN_SHARE_ACTIONS` catalog, the error codes + share audit constructors + the recorder
   allowlist, the augmented share-publish grant on `MediaServerPort`, the four `SessionRealtimePort` share
   methods, and the template-policy + recording ports with safe defaults — nothing downstream works without
   it.
2. **Share spine first = US1 → US6** (Phases 3–4): the authorized share start/stop with the augmented
   publish credential, the realtime delta, and the audit catalog (US1), and the one-active-share invariant
   proven under contention with the configurable-concurrency policy (US6, the SC-005 critical path). Stop,
   run the SC-001/SC-005 suites, validate.
3. **Default-deny control + accountability = US2 → US7** (Phases 5–6): host grant/revoke/general-policy/
   stop-any with host override and the **control-plane publish authorization** (US2, the SC-002/SC-003
   critical paths — the headline "only the right person shares"), then the cross-cutting share audit
   coverage + append-only proof (US7, the SC-008 critical path). **This completes the demoable MVP backend.**
4. **V1 slice = US3 → US4** (Phases 7–8): request-to-share grant/deny/cancel (US3, SC-004) and
   host-authoritative presenter spotlight with auto-spotlight policy + LWW + recorded denials (US4, SC-006).
5. **Realtime + frontend + P3** (Phases 9–11): the four `/session` share push events on the existing gateway
   (push-only, staff-room request scoping; tests use the recording adapter — no live socket), then the
   consolidated web room surface (picker, host controls, request-to-share, spotlight — over the generated
   client + MSW + mocked `getDisplayMedia`), then the client-only per-viewer pin (US5, SC-007).
6. **Admin + Polish** (Phases 12–13): the optional read-only staff observation of share/spotlight, then the
   tenant-isolation + template-seam + audit-catalog + annotation-extensibility suites, the i18n/a11y pass,
   the deferred-dependency closure, and the final full gate (T077).
7. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T077 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams):
**annotation/collaborative overlays** (V2, gated on the media engine's data-channel support — the event
model is *designed to accommodate* a participant-scoped overlay on an active share via the open
`ScreenShareEventType` + the `activeShareEventId` self-link, FR-034/SC-014 — proven by T071; **no annotation
behavior ships**); sharing of **system/computer audio** alongside the screen; **multi-monitor selection**
beyond the OS source picker; **remote control** of a shared machine; a built-in **whiteboard**; **per-breakout
share scoping** (until feature 007 lands — share operates in the main room at MVP, recorded against the room
in which it occurs). Cross-feature **seams** consumed with safe defaults and replaced (not rebuilt) when
their owning feature lands: **011** per-vertical default share permission via `TemplateSharePolicyPort`
(host-only default); **008/012** recording capture + consent via `ShareRecordingPort` (no-recording default,
`recordingActive` false, sharing never blocked on consent grounds here); **009** audit backbone (events
through the existing `AuditRecorder` — the recorded Article XIV exception from 001); **013** session timeline
(the `ScreenShareEvent` rows carry the data; no timeline view built here).

This feature **OWNS** screen sharing (the first feature to do so) — **no earlier-feature stub is replaced**:
the `recordingActive` field 004 reserved on the room DTO remains 008's to drive (this feature reads it
through the `ShareRecordingPort`), and every other dependency above is a forward (later-feature-owned)
dependency consumed with a safe default. It **EXTENDS** feature 004's `MediaModule` (the `/session` gateway,
`SessionRealtimePort`, `MediaServerPort` credential mint, reconcile sweeper, room-mode/spotlight pattern,
per-viewer-layout/pin pattern) rather than duplicating any of it.

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (start → choose screen/window/tab, content published) | T018, T020 |
| US1-AS2 (other participant sees shared content distinct from camera) | T019 (control-plane), T018 |
| US1-AS3 (stop → content stops for all, room returns to prior view) | T018, T020 |
| US1-AS4 (window/tab closed/switched → share ends, not stale content) | T018 (source-unavailable stop) |
| US1-AS5 (presenter drops/reconnects → share restored or cleanly ended, no phantom) | T078 (sweeper, below), T018 |
| US1-AS6 (own camera/mic self-control unaffected by sharing) | T020 (camera/mic independent of share) |
| US2-AS1 (unauthorized start blocked w/ reason + recorded) | T031, T032 |
| US2-AS2 (host grant → participant can share, recorded actor/target/ts) | T031 |
| US2-AS3 (host revoke → cannot start; in-progress stopped; recorded) | T031 |
| US2-AS4 (host stop-any wins regardless of who started; recorded) | T031 |
| US2-AS5 (host general policy change governs subsequent starts; recorded) | T031 |
| US2-AS6 (template default applied initially; host-only when none) | T031, T069 |
| US3-AS1 (request → host notified + appears pending) | T041, T060 |
| US3-AS2 (host grant → requester told, can share, recorded) | T041 |
| US3-AS3 (host deny → requester told, cannot share, recorded) | T041 |
| US3-AS4 (requester cancel before host acts → withdrawn, no grant) | T041 |
| US3-AS5 (multiple pending; acting on one does not affect others) | T041, T060 |
| US3-AS6 (already-permitted participant does not need to request) | T041 |
| US4-AS1 (host spotlight → presenter/content emphasized for audience) | T046, T061 |
| US4-AS2 (un-spotlight / share ends → focus returns cleanly) | T046, T061 |
| US4-AS3 (auto-spotlight-on-share policy on/off) | T046 |
| US4-AS4 (non-host spotlight attempt denied + recorded) | T046, T063 |
| US4-AS5 (spotlight change recorded w/ actor, prev/new, ts, correlation) | T046, T038 |
| US4-AS6 (spotlight + room mode resolve consistently; converge) | T046 |
| US5-AS1 (viewer pins → stays in focus as active speaker changes) | T064, T065 |
| US5-AS2 (unpin → returns to default behavior) | T064, T065 |
| US5-AS3 (pin is per-viewer; another viewer unaffected) | T064 |
| US5-AS4 (personal pin precedence over room spotlight for that viewer) | T064, T065 |
| US5-AS5 (pin clears when pinned content ends) | T064, T065 |
| US6-AS1 (host start takes over active share; recorded; never two) | T027 |
| US6-AS2 (non-host start under refuse → 409, never two) | T027 |
| US6-AS3 (start while idle → single active, no replacement) | T027 |
| US6-AS4 (after end, another may start; invariant holds) | T027 |
| US6-AS5 (single-active limit is configurable policy; N>1 accommodated) | T027, T028 |
| US6-AS6 (concurrent starts → deterministic single winner, both recorded) | T027, T028 |
| US7-AS1 (start record: presenter, content type, ts, correlation) | T038 |
| US7-AS2 (stop record: who/what ended it, when) | T038 |
| US7-AS3 (request + grant/deny records: actor, target, decision, ts, corr) | T038 |
| US7-AS4 (unauthorized share attempt denial recorded) | T038, T032 |
| US7-AS5 (revoke/takeover/spotlight records: actor, target, before/after, ts, corr) | T038 |
| US7-AS6 (records append-only; reconstruct share history in order) | T039 |
| SC-001 (start all 3 source types → delivered to another, distinct from camera; stop returns view) | T018, T020 |
| SC-002 (100% unauthorized starts blocked + recorded; control-plane bypass refused) | T031, T032 |
| SC-003 (host grant/revoke/stop-any 100%, host override wins, recorded) | T031 |
| SC-004 (request → grant/deny individually, told, cancel; recorded) | T041 |
| SC-005 (≤1 active share always; takeover wins; concurrent → single winner; never two) | T027, T028 |
| SC-006 (host spotlight/un-spotlight emphasized + recorded; non-host denied + recorded) | T046 |
| SC-007 (per-viewer pin in focus; precedence over spotlight; per-viewer; clears on end) | T064 |
| SC-008 (all trust actions recorded w/ fields, not editable; pin NOT audited) | T038, T039, T070 |
| SC-009 (share/control state propagated authoritatively; no contradictory state) | T052, T054 |
| SC-010 (zero cross-org exposure across every share surface) | T068 |
| SC-011 (presenter drop → no phantom; restored or ended, recorded; source-close ends) | T078 (sweeper), T018 |
| SC-012 (initial permission = template default / host-only; host change overrides + recorded) | T069, T031 |
| SC-013 (share controls accessible + i18n: keyboard, non-color cue, announced, en+hi) | T063, T064, T072, T073 |
| SC-014 (no annotation behavior ships; event model accommodates a later overlay) | T020, T063, T071 |
| FR-026/SC-011 (presenter-drop phantom-share swept + recorded) | T078 |

---

## Phase 3a (deferred-into-US1): presenter-drop phantom-share sweep

> The reconcile sweeper extension is listed here for traceability (FR-026/SC-011); it is **located** with
> the realtime/sweeper concern but **depends on US1's stop internals**. Sequence it to land with or after
> US1's implementation (T023) so the resilience criterion is provable at the US1 checkpoint.

- [X] T078 [P] [US1] Extend the existing reconcile sweeper `apps/api/src/media/session-reconcile.sweeper.ts`: when a `ParticipantMediaState` row goes `DISCONNECTED` (window elapse / ungraceful drop, the 004 sweep), **if that participant is the presenter of an active share** (`ScreenShareState.activeShareEventId` → a `STARTED` row whose presenter is that identity), end the share (guarded `endedAt` + appended `STOPPED` `endReason: 'presenter_disconnected'`, clear `activeShareEventId`), resolve a spotlight on that presenter sensibly (FR-020), record `screen_share.stopped`, and emit `session:share_stopped` (+ the existing `roster_reconciled`) so no phantom share lingers (FR-026/SC-011); idempotent under a double tick (reuse the 004 guarded-`updateMany` discipline). Integration test `apps/api/test/screen-share-phantom-sweep.spec.ts` (SC-011): a presenter sharing then swept → the active share ends + records + a `share_stopped` delta; a live (heartbeat-refreshed) presenter is not swept (depends on T023)

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry no story label (per the checklist format), except the consolidated
  frontend tasks which are tagged by the story whose control they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail
  before implementation (Article XV). The three highest-coverage **critical paths** carry negatives:
  control-plane publish authorization / default-deny (unauthorized start blocked, no grant, client-bypass
  refused), the one-active-share invariant (takeover wins, refuse, concurrent → single winner, never two),
  and audit coverage + append-only (every action recorded incl. denials, pin not audited, records immutable);
  plus tenant isolation and the presenter-drop phantom sweep.
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends
  consume `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles
  XIX/XX). The socket `/session` channel is push-only and NOT in the OpenAPI contract
  (screen-share-realtime.md) — it never gates client regeneration; the web socket hook reuses the generated
  DTO types and reconciles by cache-invalidation. The `livekit-client` media SDK (`getDisplayMedia` + the
  screen-share track publish) is the media-plane transport, used directly behind the mockable `lib/livekit`
  boundary — it is not an API client and is mocked at the module boundary so media never opens (Article XX).
- This feature **EXTENDS** the 004 `MediaModule` (no new Nest module): the `/session` gateway,
  `SessionRealtimePort` (+4 share methods), `MediaServerPort` (+ the augmented screen-share publish grant),
  the reconcile sweeper (+ the phantom-share sweep), the room-level spotlight pattern (mirrors 004's
  `MediaModeService` LWW), and the per-viewer-layout/pin pattern (client-only) are extended in place.
- The SFU is mocked at the `MediaServerPort` boundary and `LIVEKIT_*` is empty in tests (local token mint,
  `serverUrl: null`), `SESSION_REALTIME_ENABLED=false` (recording realtime adapter) — the gates need no
  running SFU, Redis, or socket server (quickstart §7).
- **Per-viewer pin is client-only**: no endpoint, no DB column, no audit event (FR-021/FR-030, data-model.md
  "does NOT store") — implemented entirely in the room component / `use-livekit-room`, mirroring 004's
  per-viewer personal layout. **No annotation behavior ships** (V2, FR-034) — only the open
  `ScreenShareEventType` + the `activeShareEventId` self-link accommodate a future overlay (proven by T071).
- Deferred dependencies (011 template default-permission, 008/012 recording+consent, 009 audit hardening,
  013 timeline, 007 breakout scoping) are consumed via ports/seams with safe defaults and recorded in
  plan.md "Deferred dependencies" — replaced, not rebuilt, when their owning feature lands. This feature
  OWNS screen sharing and replaces no earlier-feature stub.
- Standing decisions recorded: extends 004's `MediaModule` control plane + the `/session` socket.io gateway;
  default-deny sharing (host always; others per the room permission state + grants) enforced at the **control
  plane** (the augmented publish credential, not the UI); host override always wins (grant/revoke/policy/
  stop-any/takeover); **one active share at a time at MVP** modeled as a **configurable concurrency policy**
  (host start takes over; non-host start replaces-or-refuses; never two); host-authoritative presenter
  **spotlight** (mirrors 004 room-mode LWW, audited) vs per-viewer **pin** (client-only, not audited);
  per-vertical default share permission via the `TemplateSharePolicyPort` (011 seam, host-only default);
  recording capture/consent via the `ShareRecordingPort` (008/012 seam, no-recording default); audit via the
  existing `AuditRecorder` (009 seam); timeline data on `ScreenShareEvent` (013 seam); annotation/overlays
  V2, not built.
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
