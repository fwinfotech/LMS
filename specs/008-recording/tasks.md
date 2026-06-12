# Tasks: Recording & Playback

**Input**: Design documents from `specs/008-recording/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `008-recording`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and the plan's Constitution Check XV + quickstart §7 flag **five compliance-spine
critical paths** that carry the highest coverage including negatives: **(a)** the **control-plane default-deny
authorization** of record-start, record-stop, and recording-access (a non-host start/stop and a non-permitted
access are blocked **server-side** — not UI-only — with a clear reason and **recorded**; a direct client
invocation bypassing the UI is refused; auditors are blocked from every write, SC-010/FR-001/FR-011/FR-023);
**(b)** the **consent gate before capture** (recording MUST NOT start until the `ConsentGatePort` is satisfied —
a *not-satisfied* stub blocks the start with no capture + records `recording.consent_decision` BLOCKED +
`recording.start_denied`; the safe default *notice-shown/allowed* proceeds after the notice; the gate outcome is
**always** recorded, SC-002/FR-006/FR-007/FR-008); **(c)** the **always-visible indicator, no silent capture**
(when recording is active the indicator is broadcast to **all** participants over 004's `/session` channel incl.
a mid-recording joiner reading current state, and cleared on stop — capturing without the indicator is
impossible by construction because the indicator broadcast and the egress start are the **same** committed
transition, SC-001/FR-002/FR-003); **(d)** the **signed/expiring/single-recording/role-scoped access + full
access audit** (a permitted user gets a signed expiring URL whose issuance + each use are recorded; the serve
endpoint **re-verifies** the token so an expired/forged/cross-recording/cross-org token presented directly is
refused + recorded; a non-permitted caller is denied with no URL issued + no media served, SC-004/FR-011/FR-012/
FR-013); and **(e)** the **`contentHash` tamper-evidence + chain-of-custody** (a `contentHash` is computed at
finalize + recorded; a re-hash of an unaltered file verifies and an altered/replaced stored file is detected
(mismatch flagged + recorded + serve refused); the metadata/records are **append-only** and cannot be edited or
deleted through the application, SC-005/FR-015/FR-016/FR-017/FR-018). Plus the **server-authoritative idempotent
retention deletion honoring legal hold** (a due recording's media is deleted exactly once; a re-run/overlap/
missed-then-recovered tick neither double-deletes, errors, nor resurrects media; a legal hold **suppresses**
deletion until lifted; the record/`contentHash`/custody **survive** media deletion, SC-007/SC-008/SC-009/
FR-019/FR-020/FR-021/FR-022), the **tenant isolation across every recording surface** (SC-012), and the
**resilience** (host-disconnect/session-end → server-authoritative finalize, no phantom indicator; egress/
finalize failure → `FAILED`, never a silent success, SC-013). The template's "tests optional" rule is
overridden. Within each user-story phase the API test tasks come **first** and MUST fail before the
implementation tasks make them pass. The pure predicate tests (the retention due-time + legal-hold predicate,
the access-token claim verification) are **unit** tests (no HTTP, no SFU/socket); everything else is integration
over a booted Nest app (the 001/002/003/004/005/006/007 `apps/api/test/helpers.ts` pattern) with the **SFU egress
mocked at the `MediaServerPort` boundary** (a recording adapter returns a deterministic storage handle + byte
buffer — **no live SFU, no live network**), the object store bound to the **filesystem-fallback** adapter at a
temp dir (so encrypted-at-rest placement + the re-hash integrity check run against **real files**), the realtime
gateway bound to the **recording** `SessionRealtimePort` adapter (`RecordingSessionRealtimeAdapter` in
`apps/api/test/media-helpers.ts`, extended with `recordingState` — **no live socket**), the consent-gate /
retention-policy / template ports bound to **stubs** (the safe defaults, or a test stub flipping
"not-satisfied" / "short window" / "legal hold"), and the **retention sweeper invoked directly**
(`sweepDueRecordings()` with the clock advanced — no `@Cron` wait). Tests run with
`SESSION_REALTIME_ENABLED=false` and `RECORDING_RETENTION_SWEEP_ENABLED=false`, so the gates need no running
media server, Redis, live cloud storage, or socket server (quickstart §2/§4/§5).

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is a NEW `RecordingModule`** (a 004 **sibling**
under `apps/api/src/recording/`, the feature-006 `ChatModule` / feature-007 `BreakoutModule` pattern — NOT a
`media/` extension): it **REUSES — does not duplicate** — 004's exported `SESSION_REALTIME_PORT` (the push-only
`/session` socket.io gateway, extended with **one** push method `recordingState` so the recording indicator
broadcasts over the **same** gateway), 004's exported `MEDIA_SERVER_PORT` (the `MediaServerPort` token-mint seam,
**extended with an egress sub-capability** `startEgress`/`stopEgress` — the default `LocalLiveKitAdapter` gains a
**non-connecting** implementation returning a deterministic storage handle/duration), the existing `TokenService`
(`jose` HS256 key — the signed expiring access URL is minted with the **existing** key, the 002 join-link /
004 credential pattern, NOT a new crypto scheme), Node's built-in `crypto` (`createHash('sha256')` for the
`contentHash`, no new dependency), the `AuditRecorder` port (Article XIV, the recorded 001 exception), the public
**token-verified-in-handler** pattern for host/participant surfaces (the `org`-claim-scoped **raw** `PrismaClient`),
the `@OrgScoped` + `@RequirePermission` + `TenantPrismaService` pattern for the admin recording-library/access-log
read, the `MediaSession`/`ParticipantMediaState` roster + resolved-identity + reconcile context (004), the
`AppException` typed-error envelope, and the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany`
sweeper shape (006's `ChatRetentionSweeper` / 007's breakout-timer sweeper). New persistence is **additive only**
(`Recording`, `RecordingAccessGrant`, `RecordingAccessEvent`, `RecordingLifecycleEvent` + 5 enums); **no existing
model is rewritten** — only the `MediaSession.recordingActive` boolean (reserved by 004) is now **driven** here,
plus the additive `MediaSession.activeRecordingId` guarded pointer and back-relations on `Organization`/
`MediaSession`. The recorded **media bytes** live in the object store (filesystem-fallback in dev/tests, S3 in
prod), **never** in Postgres.

**This feature OWNS recording, access URLs, the recording `contentHash`, and recording retention/legal-hold
enforcement (the first feature to introduce them).** Per the orchestrator's owned-capability rule it **REPLACES
the earlier-feature stubs** for the recording posture: feature 004 reserved `MediaSession.recordingActive` as a
seam, and feature 005's `ShareRecordingPort` + feature 007's `RecordingInheritancePort` read a safe
`recordingActive:false` default — this feature becomes the **writer** of `recordingActive` and (in a dedicated
wiring phase) **binds the 005/007 recording seams to the REAL live recording state**, proven by a test (the
004→008 stub→real replacement, analogous to 004 replacing 003's `droppedAt` stub). The **consent** half of 005's
`ShareRecordingPort` / 007's `ConsentInheritancePort` remains **012's** — this feature owns recording, not consent.

**Build order within the feature is fixed by the plan's "Phase 2 — Task planning approach" + the tasks note**
("MVP = record/stop + indicator + role-gated access + start/stop logging; consent capture, full access audit,
retention automation = V1; transcript/search/clip = V2; mark consent-gate and tamper-metadata as critical-path").
The **MVP slice** ships first and is composed of **US1 → US2 → US3** (with the cross-cutting **default-deny
authorization** = **US7** woven through every control as it is built, and the **US4 core** `contentHash` +
lifecycle/access audit emission landing inside US1/US3 as those surfaces are built). The **V1 slice** follows as
**US4 verification (integrity verify + tamper-detect) → US5 (retention + legal hold) → US6 (admin library +
access-log)**, plus the **template-policy** niche-default seam. Phase numbering therefore sequences **US1 → US2
→ US3 → US4 → US5 → US6 → US7** (story order is largely dependency order here); **US7 (authorization) carries a
dedicated cross-cutting suite at the end** even though its enforcement is built into every control from US1 on.
The one new push-only `/session` `recordingState` event ships its **port + no-op + recording-adapter method** in
Foundational (so the start/stop service already publishes through it) and its **gateway emitter** in a dedicated
realtime phase after the REST plane.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks; Setup/Foundational/Realtime/Frontend-
  consolidation/Admin/Polish carry none (per the checklist format), except the consolidated frontend tasks
  which are tagged by the story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The socket `/session` channel is push-only and **not**
  part of the OpenAPI contract (recording-realtime.md) — it never gates client regeneration. The signed
  **media-download GET** is a direct browser GET to a capability URL (a presigned-style URL) — **not** a
  generated-client call (Article XIX note in contracts/README.md), so it carries no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's new environment scaffolding. **No new runtime dependency is introduced** —
`socket.io`/`@nestjs/websockets`/`@nestjs/schedule`/`livekit-server-sdk`/`jose` (backend) and
`socket.io-client` (web) are all present from feature 004/006/007; the signed access URL reuses the existing
`TokenService`/`jose` key, the `contentHash` is built-in `crypto`, and the object store is the new
`ObjectStoragePort` with a **local filesystem-fallback** default — no live cloud. No behavior changes here.

- [X] T001 [P] Add the feature-008 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §2: `RECORDING_RETENTION_DEFAULT_DAYS=30` (the safe-default retention window = meeting-end + N days when 014 supplies none, FR-019), `RECORDING_RETENTION_DEFAULT_BY_VERTICAL='{"therapy":7,"legal":365,"education":180,"fitness":30}'` (optional per-vertical override map — shorter for therapy, longer for education, FR-019/SC-015), `RECORDING_ACCESS_URL_TTL_SEC=300` (the signed access URL lifetime; after expiry a fresh re-authorized request is required, FR-012), `RECORDING_RETENTION_SWEEP_ENABLED=true` (mount the retention `@Cron` sweeper; tests set `false` and invoke `sweepDueRecordings()` directly, Article X), `RECORDING_STORAGE_DIR=.recordings` (the filesystem-fallback object-store root for dev/tests; the S3 adapter is the prod binding), and `RECORDING_ENC_KEY=<base64 32 bytes>` (the AES-256-GCM key for encrypt-at-rest, the same shape as the existing `MFA_ENC_KEY`; dev has a default). Reuse the existing 004 `SESSION_REALTIME_ENABLED` switch (already documented) for the new `recordingState` push event on the `/session` gateway — do **not** redefine it; reuse `LIVEKIT_URL` (empty in dev/test ⇒ the egress default does not connect ⇒ no real capture). All have safe defaults so dev/test work with none set, exactly as 004/005/006/007.
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add to `envSchema` — `RECORDING_RETENTION_DEFAULT_DAYS` (`z.coerce.number().int().min(0).default(30)`), `RECORDING_RETENTION_DEFAULT_BY_VERTICAL` (a `z.string()` parsed to a `Record<string, number>` via a `.transform` with a safe `{}` default on absent/malformed JSON — the boundary-validation rule, Article XVII), `RECORDING_ACCESS_URL_TTL_SEC` (`z.coerce.number().int().min(30).default(300)`), `RECORDING_RETENTION_SWEEP_ENABLED` (`z.enum(['true','false']).default('true').transform((v) => v === 'true')` — the exact `CHAT_RETENTION_SWEEP_ENABLED`/`BREAKOUT_TIMER_SWEEP_ENABLED` pattern at lines 131/139), `RECORDING_STORAGE_DIR` (`z.string().min(1).default('.recordings')`), and `RECORDING_ENC_KEY` (the `base64Bytes(32, true)` helper used by `MFA_ENC_KEY` at line 40 — a dev default, required in prod); add the matching `readonly` fields to the `ApiEnv` interface (`recordingRetentionDefaultDays: number; recordingRetentionDefaultByVertical: Readonly<Record<string, number>>; recordingAccessUrlTtlSec: number; recordingRetentionSweepEnabled: boolean; recordingStorageDir: string; recordingEncKey: Uint8Array`) and the matching entries to the `loadApiEnv` mapping (decoding `recordingEncKey` from base64 exactly as `mfaEncKey` at line 213), failing fast on malformed values. No new secret type is introduced; reuse `SESSION_REALTIME_ENABLED` unchanged.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive Prisma schema + migration (timestamped **after** 004's `media_session` and the 007
`breakouts` migration), the tenant-model registration, the shared `RECORDING_ACTIONS` audit catalog + the
`recording:read` RBAC permission (T009), the
error-code extensions, the typed recording audit-event constructors + recorder allowlist widening, the **egress
sub-capability** on the existing `MediaServerPort` (`startEgress`/`stopEgress` + the non-connecting LocalLiveKit
egress default), the `ObjectStoragePort` (filesystem-fallback encrypt-at-rest default), the `recordingState`
`SessionRealtimePort` method (port + no-op + recording test adapter + the `RecordingStateDelta` payload shape),
the pure retention due-time + legal-hold predicate, and the three cross-feature ports (`ConsentGatePort` 012,
`RecordingRetentionPolicyPort` 014, `RecordingTemplatePolicyPort` 011) with their safe **non-weakening** default
adapters. Per the plan's Structure Decision this blocks **every** user story — no recording behavior can be built
until the schema, the audit catalog, the error codes, the egress + object-storage ports, the realtime method, and
the deferred-dependency seams exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the 5 new enums (`RecordingStatus`, `RecordingStopReason`, `RecordingAccessCapability`, `RecordingAccessEventType`, `RecordingLifecycleEventType`) and 4 new models (`Recording`, `RecordingAccessGrant`, `RecordingAccessEvent`, `RecordingLifecycleEvent`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 008 — recording & playback" block, exactly per [data-model.md](./data-model.md) — including every field: `Recording` (`organizationId`/`mediaSessionId`/`meetingId`; `status RecordingStatus @default(PENDING)`; the lifecycle attribution columns reusing the **001 `AuditActorType`** enum — `startedByActorType`/`startedByAccountId`/`startedByGuestId`/`startedAt`, `stoppedByActorType?`/`stoppedByAccountId`/`stoppedByGuestId`/`stoppedAt?`/`stopReason RecordingStopReason?`, `segmentSequence Int @default(0)`; the media-production seam fields `egressHandle?`/`durationMs?`; the storage-reference fields `storageBackend?`/`storageKey?`/`sizeBytes?`; the tamper-evidence fields `contentHash?`/`integrityVerifiedAt?`/`integrityMismatch Boolean @default(false)`; the retention/legal-hold fields `retentionPolicyApplied?`/`retentionDueAt?`/`legalHold Boolean @default(false)`/`deletedAt?`/`deletionReason?`; `appliedTemplateConfig Json?`; `createdAt`/`updatedAt`/`correlationId`), `RecordingAccessGrant` (`recordingId`; the grantee identity columns; `granteeRole`; `capability RecordingAccessCapability`; `tokenHash String @unique` — **only the token HASH is stored**, the 002 join-link rule; `issuedByAccountId`/`issuedAt`/`expiresAt`/`revokedAt?`; `correlationId`), `RecordingAccessEvent` (`recordingId`/`meetingId`; `eventType RecordingAccessEventType`; the actor columns; `capability?`/`grantId?`/`reason?`; `correlationId`), and `RecordingLifecycleEvent` (`recordingId`/`mediaSessionId`/`meetingId`; `eventType RecordingLifecycleEventType`; the actor columns; the custody detail `contentHash?`/`stopReason?`/`consentOutcome?`/`reason?`; `previousValue Json?`/`newValue Json?`; `correlationId`); every `@@index` named in data-model.md (notably `Recording @@index([organizationId, meetingId, createdAt(sort: Desc)])` for the admin library, `@@index([status, retentionDueAt])` for the retention sweeper's due-row claim, `@@index([mediaSessionId, status])` for the one-active lookup; `RecordingAccessGrant @@index([organizationId, recordingId, issuedAt(sort: Desc)])` + `@@index([expiresAt])`; `RecordingAccessEvent @@index([organizationId, recordingId, createdAt])` + `@@index([organizationId, meetingId, createdAt])`; `RecordingLifecycleEvent @@index([organizationId, mediaSessionId, createdAt])` + `@@index([organizationId, meetingId, createdAt])` + `@@index([recordingId, eventType, createdAt])`); and `onDelete: Cascade` on the `mediaSession`/`recording` relations. Additive only (no feature-001…007 model is altered in this task)
- [X] T004 Add to the existing `MediaSession` model in `packages/database/prisma/schema.prisma` (additive — no column is rewritten) per data-model.md "Changes to existing models": the guarded one-active pointer `activeRecordingId String? @unique` (the 005 `ScreenShareState.activeShareEventId` pattern — the compare-and-set target; null = not recording) and the back-relation `recordings Recording[]`; and add the back-relation fields only (no scalar columns) to `Organization` per data-model.md: `recordings Recording[]`, `recordingAccessGrants RecordingAccessGrant[]`, `recordingAccessEvents RecordingAccessEvent[]`, `recordingLifecycleEvents RecordingLifecycleEvent[]`. `MediaSession.recordingActive` already exists (004 reserved it) and is **not** re-declared — this feature only becomes its writer (the start/stop transaction). No existing column changes type or nullability (Article XVI additive migration) (depends on T003)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name recording` (filed with a **2026-06-12** timestamp prefix **`20260612020000_recording`** so it sorts **after** 004's `20260611150602_media_session` **and** the 007 `20260612010000_breakouts` migration), then regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`); **no `migrations-extra` SQL is required for 008** (the `Recording` integrity fields / `RecordingLifecycleEvent` / `RecordingAccessEvent` are append-only/immutable by **service convention** now — no code path mutates a finalized recording's `contentHash`/lifecycle — hardened by feature 009's BEFORE UPDATE/DELETE triggers later, exactly as 005's `ScreenShareEvent` / 006's `ChatModerationEvent` / 007's `BreakoutEvent`; note the future trigger block for 009 in `migrations-extra/append_only.sql` as a comment only, do not author the trigger). **Build-order constraint (Article XVI, the 005/006/007 lesson):** the migration timestamp prefix MUST sort *after* `20260611150602_media_session` (and `20260612010000_breakouts`) because `Recording` FKs `MediaSession` (004), `MediaSession.activeRecordingId` FKs `Recording`, and the lifecycle/access rows reuse the `AuditActorType` enum (001) — otherwise a fresh `prisma migrate deploy` fails with `relation "MediaSession" does not exist`. Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order (against a clean DB), not just `migrate status` against the dev DB (the dev DB can hide the defect when 004…008 tables were created out-of-band during overlapping development) (depends on T004)
- [X] T006 Register the 4 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`Recording`, `RecordingAccessGrant`, `RecordingAccessEvent`, `RecordingLifecycleEvent`) under a "Feature 008 — recording & playback (Article VII)" comment, and re-export the new model types + enums from `packages/database/src/index.ts` under a matching "Feature 008 — recording & playback" block (`RecordingStatus`, `RecordingStopReason`, `RecordingAccessCapability`, `RecordingAccessEventType`, `RecordingLifecycleEventType`; `type Recording`, `type RecordingAccessGrant`, `type RecordingAccessEvent`, `type RecordingLifecycleEvent`) per data-model.md "Tenant scoping" (Article VII — the admin staff read goes through the request-scoped tenant client that is forcibly org-scoped; the public token-verified host/participant + access surfaces use the `org`-claim-scoped **raw** client, the 004/005/006/007 split) (depends on T005)
- [X] T007 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `recording`, `recordingAccessGrant`, `recordingAccessEvent`, and `recordingLifecycleEvent`, and that addressing another org throws `TenantIsolationError` (mirrors the 001/002/003/004/005/006/007 coverage) (depends on T006)

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `RECORDING_ACTIONS` const-array export (with a header comment mirroring the `BREAKOUT_ACTIONS` block at lines 198–217 documenting the SYSTEM/denial/access-always-audited semantics) containing exactly the recording actions from contracts/errors.md "Audit linkage" + data-model.md `RecordingLifecycleEventType`/`RecordingAccessEventType`: `recording.started`, `recording.stopped`, `recording.finalized`, `recording.failed`, `recording.consent_decision`, `recording.start_denied`, `recording.stop_denied`, `recording.access_url_issued`, `recording.viewed`, `recording.downloaded`, `recording.access_denied`, `recording.integrity_verified`, `recording.integrity_mismatch`, `recording.retention_deleted`, `recording.legal_hold_applied`, `recording.legal_hold_suppressed`, `recording.legal_hold_lifted`; add the derived `RecordingAction` type (`(typeof RECORDING_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field union** (currently `IdentityAccessAction | MeetingAction | LobbyAction | MediaAction | ScreenShareAction | ChatAction | BreakoutAction` at lines 252–259) to include `RecordingAction` so the typed recording constructors (T015) type-check against the port. NOTE: a recording-state self-read (`GET /session/:meetingId/recording`) is **NOT** an audit action (a self-read of the not-secret indicator is not trust-relevant — the 004/006/007 convention), and the admin **list/access-log reads are NOT audit actions** (reads are not audited here; issuance/use/denial are), so there is deliberately **no** `recording.read` entry. Compile-time type only — the API recorder's runtime allowlist is widened separately in T016
- [X] T009 Re-export the `RECORDING_ACTIONS` / `RecordingAction` additions from `packages/shared/src/index.ts` if not surfaced wholesale (confirm they surface from the barrel, alongside the already-exported `BREAKOUT_ACTIONS`/`CHAT_ACTIONS`/`PERMISSIONS`/`ROLE_PERMISSIONS`); **and add the `recording:read` permission to the RBAC catalog** in `packages/shared/src/rbac.ts` — append `'recording:read'` to the `PERMISSIONS` const-array (the read-permission shape mirroring the existing `chat:export`/`session:read`/`audit:read` entries) and grant it in `ROLE_PERMISSIONS` to the **Owner, Admin, and Read-only Auditor** roles (the admin recording-library/access-log/verify read; auditor read-only per Article VI — the 006 `chat:export` precedent), confirming it surfaces from the barrel; then confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T008). This is the single place `recording:read` is defined — the admin controller (T044/T054) consumes it, it is not created ad-hoc downstream
- [X] T010 [P] Extend `packages/shared/src/index.test.ts` (or the `audit` test sibling): assert `RECORDING_ACTIONS` contains exactly the 17 expected action strings and that `RecordingAction` is assignable into the shared `AuditEventInput.action` union (the compile-time-surface guard, mirroring the 004/005/006/007 coverage); assert `recording.read` is **deliberately absent** (a self-read / a library or access-log read is not audited); and assert the SYSTEM-or-denial actions (`recording.retention_deleted`, `recording.legal_hold_suppressed`, `recording.start_denied`, `recording.stop_denied`, `recording.access_denied`) and the access actions (`recording.access_url_issued`, `recording.viewed`, `recording.downloaded`) are present; **and extend the RBAC test** (`packages/shared/src/rbac.test.ts`) to assert `recording:read` is in `PERMISSIONS` and is granted to Owner/Admin/Auditor but **not** to Participant/Assistant (the default-deny read shape, mirroring the `chat:export` coverage) (depends on T009)

### API foundation — error codes, audit constructors, egress + object storage (`apps/api`)

- [X] T011 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the new codes from contracts/errors.md with their bound HTTP statuses: `RECORDING_NOT_PERMITTED` (403), `CONSENT_NOT_SATISFIED` (403), `RECORDING_ACCESS_DENIED` (403), `ACCESS_URL_EXPIRED` (403), `RECORDING_ALREADY_ACTIVE` (409), `RECORDING_NOT_ACTIVE` (409), `RECORDING_NOT_FINALIZED` (409), `RECORDING_DELETED_BY_RETENTION` (409), `RECORDING_INTEGRITY_FAILED` (409); the reused codes (`INVALID_TOKEN` 403, `PERMISSION_DENIED` 403, `NOT_FOUND` 404, `NOT_ADMITTED` 403, and the 004 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED` reused when a start/stop targets a terminal/inactive parent room) keep their existing meaning and are **not** redefined; the existing global exception filter envelope (`{ statusCode, code, message, correlationId, details }`) is reused unchanged
- [X] T012 [P] Extend the egress sub-capability on the existing `MediaServerPort` in `apps/api/src/media/media-server.port.ts`: add `startEgress({ roomName, recordingId, organizationId }): Promise<{ egressHandle: string }>` and `stopEgress({ egressHandle }): Promise<{ mediaBytes: Uint8Array | null; contentType: string; durationMs: number }>` to the `MediaServerPort` interface (the egress that produces the recorded media — the SFU does the heavy work in prod), and add a **non-connecting** default implementation to the existing `LocalLiveKitAdapter` (the same class that mints tokens locally and never connects): `startEgress` returns a deterministic opaque handle (e.g. `egress_<recordingId>`); `stopEgress` returns a deterministic small byte buffer (the dev/test stand-in for captured media — the heavy media is the SFU's in prod), a `contentType` (`video/webm`), and a `durationMs`. This **edits the 004 port file** (the `MediaServerPort` is reused + extended, the 005/007 seam pattern) — additive, no existing method changes; the default adapter still NEVER connects to a live SFU (FR-009/C5). Validate the egress result at the boundary before use (Article XVII)
- [X] T013 [P] Create `apps/api/src/recording/object-storage.port.ts`: the `ObjectStoragePort` interface (`put({ key, bytes }): Promise<{ backend: string; sizeBytes: number }>`, `get({ key }): Promise<Uint8Array | null>`, `delete({ key }): Promise<void>` — the media-bytes seam, C2/IP-2) + `OBJECT_STORAGE_PORT` symbol + the default `FilesystemObjectStorageAdapter` that writes **AES-256-GCM encrypted** bytes (using `RECORDING_ENC_KEY`, the `MFA_ENC_KEY` crypto shape — `crypto.createCipheriv('aes-256-gcm', …)` with a random IV + the auth tag persisted alongside) under `RECORDING_STORAGE_DIR` at the org-namespaced key path `org/<organizationId>/recording/<recordingId>/seg<seq>`; `get` decrypts; `delete` removes the file (idempotent — a missing file is a no-op, the retention exactly-once rule). The on-disk file is **never plaintext** (encrypt-at-rest, FR-009/SC-003); the S3-compatible (AWS Mumbai) adapter is the production binding behind the **same** port, **not built tonight**. Document `backend: 'filesystem'` (`'s3'` for the prod binding)
- [X] T014 [P] Create typed recording audit-event constructors in new file `apps/api/src/audit/recording-events.ts` mirroring `apps/api/src/audit/breakout-events.ts` / `chat-events.ts` / `screen-share-events.ts`: one constructor per `RECORDING_ACTIONS` entry — `recording.started` (actor host, target session, `newValue:{ recordingId, segmentSequence }`), `recording.stopped` (actor host **or SYSTEM**, target recording, `newValue:{ stopReason }`), `recording.finalized` (actor host/SYSTEM, target recording, `newValue:{ contentHash, sizeBytes, durationMs }` — **the contentHash the 009 chain protects**), `recording.failed` (actor host/SYSTEM, target recording, `newValue:{ reason }`), `recording.consent_decision` (actor host, target session, `newValue:{ outcome }` ALLOWED|BLOCKED|HOLD), `recording.start_denied` (actor participant/guest, target session, `newValue:{ reason }`), `recording.stop_denied` (actor participant/guest, target recording, `newValue:{ reason }`), `recording.access_url_issued` (actor caller, target recording, `newValue:{ capability }`), `recording.viewed` / `recording.downloaded` (actor caller, target recording), `recording.access_denied` (actor caller, target recording, `newValue:{ reason }` not_permitted|expired|forged|deleted_by_retention), `recording.integrity_verified` / `recording.integrity_mismatch` (actor admin/SYSTEM, target recording), `recording.retention_deleted` (actor **SYSTEM**, target recording, `newValue:{ retentionPolicyApplied }`), `recording.legal_hold_applied` / `recording.legal_hold_suppressed` / `recording.legal_hold_lifted` (actor SYSTEM/actor, target recording); each structurally excludes tokens/secrets and stores **no media content** and **no signed-URL/storage-credential** (only ids, capability, stopReason, contentHash, policy label, before/after — FR-018/FR-026); all emit through the existing `AuditRecorder` port (the recorded Article XIV exception inherited from 001) (depends on T008)
- [X] T015 Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media + screen-share + chat + breakout action arrays and throws `Unknown audit action` for anything absent. Add `...RECORDING_ACTIONS` (importing from `@repo/shared`) so recording events pass the allowlist at runtime. WITHOUT this, every `recording.*` emission throws at runtime and all backend recording tests fail. The `scrub()` PII/secret backstop is unchanged. (depends on T008; must land in Foundational before any user-story backend phase emits a recording audit event)

### Realtime port method + retention predicate + cross-feature ports (Deferred dependencies — plan)

- [X] T016 [P] Extend `apps/api/src/media/dto/session-events.dto.ts`: add the `RecordingStateDelta` payload shape per contracts/recording-realtime.md "Payload shapes" — `{ meetingId: string; recordingActive: boolean; activeRecordingId: string | null; consentNoticeKey: string | null; at: string }`, all fields `readonly`, carrying **no media, no content, no token** — alongside the existing 004/005/006/007 delta types (the same file they extended)
- [X] T017 [P] Extend `apps/api/src/media/session-realtime.port.ts`: add the **one** recording push method to the `SessionRealtimePort` interface per contracts/recording-realtime.md "Added to SessionRealtimePort" — `recordingState(meetingId: string, delta: RecordingStateDelta): void` (the recording indicator changed → the **whole room**; broadcast on start, on stop, on a server-authoritative resolve, and as part of the full room snapshot on (re)subscribe so a LATE JOINER reflects current state, FR-002/FR-003). This **edits the 004 port file** (the `SessionRealtimePort` is reused, the 005/006/007 pattern) — additive, no existing method changes (depends on T016)
- [X] T018 [P] Extend the no-op adapter `apps/api/src/media/session-realtime.noop.ts`: implement `recordingState` as a no-op so `SESSION_REALTIME_ENABLED=false` and the unit suites stay socket-free (the 004/005/006/007 pattern); and extend the **recording** in-memory adapter `RecordingSessionRealtimeAdapter` in `apps/api/test/media-helpers.ts` to capture every `recordingState(meetingId, delta)` call (a `recordingStates: { meetingId, delta }[]` array, the exact 005/006/007 `SessionRealtimePort` test approach — no socket opened) so every integration test can assert the indicator delta was broadcast to the room on start/stop/resolve (depends on T017)
- [X] T019 [P] Extend the recording media-server test double `RecordingMediaServerAdapter` in `apps/api/test/media-helpers.ts` (or add a sibling) to implement the new `startEgress`/`stopEgress` egress methods returning a **deterministic** handle + a fixed small byte buffer + a `durationMs` (no live SFU, no network), and expose a knob to **force an egress/finalize failure** (so `recording-resilience.spec.ts` can assert the `FAILED` path) and a knob to return a **specific byte buffer** (so `us4-recording-integrity.spec.ts` can compute the expected `contentHash` and later mutate the stored file to force a mismatch). Mirrors the existing `RecordingMediaServerAdapter`/`fixedMediaCapacityAdapter` test-double pattern (depends on T012)
- [X] T020 [P] Create `apps/api/src/recording/recording-retention-policy.port.ts`: the `RecordingRetentionPolicyPort` interface (`policyFor(meetingId: string): Promise<{ retainUntil: Date | null; legalHold: boolean }>` — the **006 contract**, renamed for recordings) + `RECORDING_RETENTION_POLICY_PORT` symbol + the default `DefaultRecordingRetentionPolicyAdapter` returning `{ retainUntil: meetingEndedAt + the per-vertical default window (env `RECORDING_RETENTION_DEFAULT_DAYS` / `…_BY_VERTICAL`), legalHold: false }` (the safe **per-vertical default** — shorter for therapy, longer for education, FR-019); PLUS the **pure** predicate helpers (no side effects, the rule the sweeper enforces, Article X, mirroring 006's `computeRetentionDueAt`/`isRetentionDue`): `computeRecordingRetentionDueAt({ meetingEndedAt, retainUntil }): Date | null` (= `meetingEndedAt === null ? null : retainUntil` — null while the meeting is live, a live recording is never due) and `isRecordingRetentionDue(rec, now): boolean` (= `rec.status === 'FINALIZED' && !rec.legalHold && rec.retentionDueAt !== null && rec.retentionDueAt <= now`). 014 REPLACES the binding without an interface change (FR-019/FR-021). Mirrors 006's `retention-policy.port.ts` shape exactly
- [X] T021 [P] Create `apps/api/src/recording/consent-gate.port.ts`: the `ConsentGatePort` interface (`evaluateForStart({ meetingId, hostIdentity }): Promise<{ outcome: 'ALLOWED' | 'BLOCKED' | 'HOLD'; consentNoticeKey: string | null }>` — the 012 seam, C1) + `CONSENT_GATE_PORT` symbol + the default `AllowAfterNoticeConsentGateAdapter` returning `{ outcome: 'ALLOWED', consentNoticeKey: <the template's consent-notice key> }` — the safe **notice-shown/allowed** default so recording is exercisable now and the indicator + consent-prompt flow exist (FR-006/FR-007). This feature **surfaces the consent notice** and **consults + records the gate outcome** at every start, and **honors the gate's verdict** (proceed/block/hold) when 012 supplies one — it never decides decline policy itself. When 012 lands it REPLACES the binding to enforce real per-participant consent **without reshaping this feature**. Documented, hardened later
- [X] T022 [P] Create `apps/api/src/recording/recording-template-policy.port.ts`: the `RecordingTemplatePolicyPort` interface (`policyFor(meetingId: string): Promise<{ recordByDefault: boolean; playbackAudience: string[]; retentionDefaultDays: number | null; consentNoticeKey: string }>` — the 011 seam, FR-027) + `RECORDING_TEMPLATE_POLICY_PORT` symbol + the default `DefaultRecordingTemplatePolicyAdapter` returning the safe defaults (`recordByDefault: false` — even then the indicator + consent flow still surface; `playbackAudience: ['HOST','ADMIN']`; `retentionDefaultDays: null` ⇒ the retention port's per-vertical default applies; `consentNoticeKey: 'session.recording.consent.generic'` — a generic en+hi key). Mirrors 005's `HostOnlySharePolicyAdapter` / 006's `DefaultChatPolicyAdapter` / 011-seam shape. When 011 lands it REPLACES the binding without reshaping the model (FR-027/SC-015)
- [X] T023 [P] Unit test `apps/api/src/recording/recording-retention-policy.port.test.ts` (PURE, no HTTP/SFU/DB — the 006 retention-predicate test pattern): assert `computeRecordingRetentionDueAt` returns `null` while `meetingEndedAt` is null and `retainUntil` once the meeting has ended; assert `isRecordingRetentionDue` is true **only** when `status==='FINALIZED'` AND `retentionDueAt` is set + in the past AND `legalHold` is false (false for ACTIVE/PENDING/FAILED/DELETED_BY_RETENTION, false while held, false when `retentionDueAt` is null or future); and assert the `DefaultRecordingRetentionPolicyAdapter` picks the per-vertical window from the env map (therapy shorter, education longer) and `legalHold:false` (depends on T020)

**Checkpoint**: Schema migrated (after 004/007) + tenant-scoped, shared `RECORDING_ACTIONS` catalog + the
recording audit constructors + the runtime recorder allowlist widened (T015), error codes added, the egress
sub-capability on `MediaServerPort` + the non-connecting LocalLiveKit default (T012) + the egress test double
(T019), the `ObjectStoragePort` filesystem-fallback encrypt-at-rest default (T013), the `recordingState`
`SessionRealtimePort` method (port + no-op + recording test adapter + `RecordingStateDelta`), the pure retention
predicate + unit test (T020/T023), and the consent-gate + retention-policy + template-policy ports with safe
defaults — user-story phases can begin.

---

## Phase 3: User Story 1 — A host records a session, and every participant sees the recording indicator (Priority: P1) 🎯 MVP (the recording spine, sequenced first)

**Goal**: A host in a connected room starts recording — the start authorizes the host at the **control plane**,
consults the `ConsentGatePort` (safe default allows after the notice), starts egress via the extended
`MediaServerPort`, sets `MediaSession.recordingActive=true` + the guarded `activeRecordingId` pointer, and
**broadcasts the recording indicator to ALL participants** over 004's `/session` channel; the host stops and the
media is **finalized** (object-store `put` + the `contentHash`), the indicator **clears for everyone**, and a
`Recording` record captures who started/stopped, when, the storage reference, and the `contentHash`. A
mid-recording joiner immediately sees the indicator (current-state read). Start/stop is one-active-guarded
(concurrent starts converge to one recording; `start→stop→start` yields distinct segments) and idempotent
(duplicate stop is a no-op). This phase also lands the **US4-core** `contentHash` + lifecycle/access audit
**emission** at finalize (the verification routine itself is US4, Phase 6).

**Independent Test** (spec US1): connect a host + a participant; the host starts recording (consent-gate stub
satisfied) → confirm the indicator delta is broadcast to **both** and `recordingActive=true`; confirm a
`Recording` (ACTIVE) row + `recording.started` + `recording.consent_decision` recorded; the host stops →
confirm the indicator clears for both, the `Recording` is FINALIZED with a `contentHash`, the media is stored
(filesystem-fallback, encrypted), `recording.stopped` + `recording.finalized` recorded; a mid-recording joiner
reads `recordingActive=true`; start→stop→start yields two distinct `Recording` rows.

**Why first** (plan Phase 2 sequence + tasks note "record/stop + indicator = MVP"): the authorized,
consent-gated start + the egress orchestration + finalize + `contentHash` + the always-visible indicator
broadcast is the spine every later story composes on. **No silent capture is established by construction here**
(the indicator broadcast and the egress start are the **same** committed transition). **CRITICAL PATH (the
always-visible indicator (c) + the `contentHash` tamper-evidence core (e); the consent gate (b) lands in US2).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T024 [P] [US1] Integration test `apps/api/test/us1-recording-lifecycle.spec.ts` (CRITICAL PATH, SC-001, FR-001/FR-002/FR-003/FR-004/FR-010) — **US1-AS1 (start → indicator for ALL)**: a host `POST /session/:meetingId/recording/start { sessionToken }` (consent-gate stub `ALLOWED`) → 200 `RecordingDto` (status `ACTIVE`, `startedAt`, `segmentSequence:0`); a `Recording` (ACTIVE) row persisted; `MediaSession.recordingActive=true` + `activeRecordingId` set; the recording realtime adapter received a `recordingState` delta with `recordingActive:true` (the indicator broadcast to the WHOLE room — both host + participant); `recording.started` + `recording.consent_decision` (ALLOWED) **recorded** (actor host, target session, correlation) + the `RecordingLifecycleEvent` STARTED/CONSENT_GATE_DECISION rows; **US1-AS2/AS3 (stop → finalize + indicator clears)**: a host `POST /session/:meetingId/recording/stop { sessionToken }` → 200 `RecordingDto` (status `FINALIZED`, `stoppedAt`, `stopReason:HOST_STOPPED`, `durationMs`, `contentHash` set, `sizeBytes`); the media is stored via the filesystem-fallback `ObjectStoragePort` (the on-disk file is **encrypted**, not the plaintext bytes); `recordingActive=false` + `activeRecordingId` cleared; a `recordingState` delta with `recordingActive:false` broadcast; `recording.stopped` + `recording.finalized` (carrying `contentHash`/`sizeBytes`/`durationMs`) recorded + the FINALIZED `RecordingLifecycleEvent` carrying the `contentHash`; **US1-AS4 (lifecycle record)**: the `Recording` row captures `startedBy*`/`stoppedBy*`/`startedAt`/`stoppedAt`/`storageKey`/`contentHash`; **US1-AS5 (multi-segment)**: a second start→stop after the first produces a **distinct** `Recording` row with `segmentSequence:1` (each independently finalized + stored + recorded); **mid-recording joiner (FR-003)**: while ACTIVE, `GET /session/:meetingId/recording` (Bearer a second admitted participant's token) returns `recordingActive:true` + `activeRecordingId` + `consentNoticeKey` (current state, the late-joiner indicator); **idempotency/one-active**: a second `start` while ACTIVE → 409 `RECORDING_ALREADY_ACTIVE` (no second recording — the one-active pointer guards it); a `stop` when none is ACTIVE → 409 `RECORDING_NOT_ACTIVE`; a duplicate `stop` on an already-FINALIZED recording is an idempotent no-op returning current state; a start on a terminal/inactive parent → 409 `MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`
- [X] T025 [P] [US1] Integration test `apps/api/test/recording-no-silent-capture.spec.ts` (CRITICAL PATH [no-silent-capture by construction], SC-001, FR-002) — assert the **structural** guarantee: there is **no** code path that starts egress / sets `recordingActive=true` without the **same committed transition** broadcasting the `recordingState` indicator delta (the start handler commits the row + flag + broadcast atomically — a participant is never in a recording session without the indicator); while `recordingActive` is true, `GET …/recording` returns `recordingActive:true` for **every** admitted participant (host AND non-host) — the indicator is never suppressed/role-hidden; and on stop the indicator clears for all in the **same** committed transition. This pins FR-002's "no silent capture" before the access/retention stories build on a visible recording

### Backend implementation for User Story 1

- [X] T026 [P] [US1] Create the recording control + state DTOs in `apps/api/src/recording/dto/recording.dto.ts`: the wire enums (`RecordingStatusDto` = `'PENDING'|'ACTIVE'|'FINALIZED'|'FAILED'|'DELETED_BY_RETENTION'`, `RecordingStopReasonDto`, `RecordingAccessCapabilityDto` = `'VIEW'|'DOWNLOAD'`), `StartRecordingDto` (`sessionToken` — `@IsString @IsNotEmpty`), `StopRecordingDto` (`sessionToken`), `RecordingDto` (`id`, `meetingId`, `status`, `startedByDisplayName`, `startedAt`, `stoppedAt`, `stopReason`, `segmentSequence`, `durationMs`, `contentHash`, `sizeBytes`, `retentionPolicyApplied`, `legalHold`, `deletedAt`) per contracts/recording-session.md "DTO shapes", and `RecordingStateDto` (`recordingActive`, `activeRecordingId`, `consentNoticeKey`) — with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata); the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects unknown fields. (The access/library/access-event DTOs are added in US3/US6 in the same file or a sibling)
- [X] T027 [P] [US1] Create `apps/api/src/recording/recording.mappers.ts` (the single DTO projection point for recording / state + the realtime-delta projection): `toRecordingDto(recording, startedByDisplayName)` → `RecordingDto`, `toRecordingStateDto(mediaSession, consentNoticeKey)` → `RecordingStateDto` (`recordingActive` from the live flag, `activeRecordingId` from the pointer), and `toRecordingStateDelta(meetingId, mediaSession, consentNoticeKey, at)` → `RecordingStateDelta` — the only place recording rows become DTOs/deltas so no handler hand-rolls a shape; **never** projects a token / storage credential / media content (depends on T026, T016)
- [X] T028 [US1] Create `apps/api/src/recording/recording.service.ts` (start/stop lifecycle + the shared principal/session resolution + egress orchestration + finalize + `contentHash` + indicator broadcast + audit): `resolvePrincipal(sessionToken, meetingId)` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + role + `resolvedIdentityKey` + the host signal exactly as the 004 media service does (the 004/005/006/007 token-in-handler pattern), scoping every query by the token's `org` claim via the **raw `PrismaClient`** (never `TenantPrismaService`); `requireHost(principal)` — the default-deny gate (host token, else throw the path that records `recording.start_denied`/`recording.stop_denied` + the `START_DENIED`/`STOP_DENIED` `RecordingLifecycleEvent` and returns 403 `RECORDING_NOT_PERMITTED`, FR-001/US7) — the **single** record-authorization helper start + stop reuse; `start({ sessionToken, meetingId })` — `requireHost`, require a **live** `MediaSession` (else 409 `MEDIA_SESSION_NOT_ACTIVE`/terminal, the 004 `ensureState` pattern), **consult the `ConsentGatePort`** (a `BLOCKED`/`HOLD` verdict → record `recording.consent_decision` (BLOCKED) + `recording.start_denied` and throw 403 `CONSENT_NOT_SATISFIED`, no capture — wired fully in US2; at MVP the safe default `ALLOWED` proceeds), **guarded compare-and-set** on `MediaSession.activeRecordingId` (if already set → 409 `RECORDING_ALREADY_ACTIVE`; two concurrent starts converge to ONE active recording), create the `Recording` (PENDING→ACTIVE) with the next `segmentSequence`, call `MediaServerPort.startEgress` and stamp `egressHandle`, set `recordingActive=true` + `activeRecordingId` **in the same transaction as** the `recordingState` broadcast (no-silent-capture by construction), snapshot the `RecordingTemplatePolicyPort` config into `appliedTemplateConfig`, record `recording.started` + `recording.consent_decision` (ALLOWED) + the STARTED/CONSENT_GATE_DECISION `RecordingLifecycleEvent`, return `RecordingDto`; `stop({ sessionToken, meetingId })` — `requireHost`, resolve the ACTIVE recording for the session (none ACTIVE → 409 `RECORDING_NOT_ACTIVE`; an already-FINALIZED duplicate stop → idempotent no-op returning current state), call `MediaServerPort.stopEgress`, **`ObjectStoragePort.put`** the returned bytes at the org-namespaced key, **compute the `contentHash`** = `crypto.createHash('sha256')` over the **plaintext** bytes, set `status=FINALIZED` + `storageBackend`/`storageKey`/`sizeBytes`/`durationMs`/`contentHash`/`stoppedBy*`/`stopReason:HOST_STOPPED`, compute + set `retentionDueAt` via the pure predicate (null until the meeting ends), clear `recordingActive`/`activeRecordingId` **in the same transaction as** the indicator-clear broadcast, record `recording.stopped` + `recording.finalized` (carrying the `contentHash`) + the STOPPED/FINALIZED `RecordingLifecycleEvent`; an egress/`put`/hash **failure** marks the recording `FAILED` (not a silent success) + records `recording.failed` + the FAILED event (the resilience path, fully exercised in Phase 11). `getState({ token, meetingId })` — resolve any admitted participant, return `RecordingStateDto` (current `recordingActive`/`activeRecordingId` + the niche `consentNoticeKey`); **no audit** (a self-read is not trust-relevant, the 004/006/007 convention). Raw `PrismaClient` org-claim scoping throughout (depends on T012, T013, T017, T020, T021, T022, T026, T027, T014)
- [X] T029 [US1] Create the public recording control controller `apps/api/src/recording/recording.controller.ts` (PUBLIC, token-verified in-handler) per contracts/recording-session.md — at MVP US1 it exposes `POST /session/:meetingId/recording/start` (`StartRecordingDto`; 200 `RecordingDto`; 403 `RECORDING_NOT_PERMITTED`/`CONSENT_NOT_SATISFIED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `RECORDING_ALREADY_ACTIVE`/`MEDIA_SESSION_NOT_ACTIVE`/`MEETING_ENDED`/`MEETING_CANCELLED`), `POST /session/:meetingId/recording/stop` (`StopRecordingDto`; 200 `RecordingDto`; 403 `RECORDING_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`; 409 `RECORDING_NOT_ACTIVE`), and `GET /session/:meetingId/recording` (Bearer session token; 200 `RecordingStateDto`; 403 `INVALID_TOKEN`/`NOT_ADMITTED`; 404 `NOT_FOUND`) — all verify the session token in-handler, never `@OrgScoped` (the 004/005/006/007 pattern). The write DTOs carry `sessionToken` in the body; the read takes `Authorization: Bearer <token>` (depends on T028)
- [X] T030 [US1] Create the new `apps/api/src/recording/recording.module.ts` (a 004 **sibling** module — NOT an extension of `MediaModule`): register `RecordingController` + `RecordingService` + `RecordingMappers` + the egress-aware `ObjectStoragePort`→`FilesystemObjectStorageAdapter`, `ConsentGatePort`→`AllowAfterNoticeConsentGateAdapter`, `RecordingRetentionPolicyPort`→`DefaultRecordingRetentionPolicyAdapter`, `RecordingTemplatePolicyPort`→`DefaultRecordingTemplatePolicyAdapter`; `imports: [AuthModule, RbacModule, AuditModule, MediaModule]` so it injects the **shared** `MEDIA_SERVER_PORT` (extended with egress) + `SESSION_REALTIME_PORT` from `MediaModule` (the plan's "imports MediaModule to reuse the seams" decision — do **not** create a second gateway or a second SFU adapter). Register `RecordingModule` in `apps/api/src/app.module.ts` (after `BreakoutModule`). Keep the `SESSION_REALTIME_PORT` binding tolerant of `SESSION_REALTIME_ENABLED=false` (no-op-safe). (The access controller + admin controller + retention sweeper are added to this module in US3/US5/US6) (depends on T029, T013, T021, T020, T022)

### API client regeneration (after US1 backend)

- [X] T031 [US1] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The new `/session/:meetingId/recording*` operations surface for web (depends on T029)

**Checkpoint**: US1 — a host starts recording (consent-gate safe default), the indicator is broadcast to ALL
participants, the media is finalized + `contentHash` computed + stored encrypted on stop, the indicator clears
for all, the `Recording` lifecycle is recorded, a mid-recording joiner sees the indicator, and start/stop is
one-active-guarded + idempotent. **The MVP recording spine + the no-silent-capture guarantee + the `contentHash`
emission.** (Frontend lands in the consolidated frontend phase after the V1 backend so the room shows the
record toggle + consent prompt + indicator together.)

---

## Phase 4: User Story 2 — Recording cannot start until the required consent is satisfied (Priority: P1) 🎯 MVP (the consent gate, critical-path)

**Goal**: The host's start-recording action **consults the consent gate**; recording starts **only if** the
required consent state is satisfied. A *not-satisfied* gate (the 012-hardening stub) **blocks** the start with a
clear reason and no capture, and the blocked start + the gate decision are **recorded**. The recording-consent
**notice/prompt** is surfaced to participants (niche-aware `consentNoticeKey` from the template/consent seam)
when recording is about to start. The safe default *notice-shown/allowed* proceeds after the notice; the design
lets feature 012 later enforce real per-participant consent + the decline behavior **without reshaping this
feature**. Every gate outcome is recorded.

**Independent Test** (spec US2): with the `ConsentGatePort` stub returning **BLOCKED**, a host start → 403
`CONSENT_NOT_SATISFIED`, **no** `Recording` ACTIVE, **no** egress, host told why, `recording.consent_decision`
(BLOCKED) + `recording.start_denied` recorded; with the stub **ALLOWED** (safe default), start succeeds and the
gate outcome is recorded; confirm the `consentNoticeKey` is surfaced in `GET …/recording` / the start path; the
gate verdict (proceed/block/hold) is **honored** as supplied (012 governs decline, not this feature).

**Why after US1** (plan + tasks note "consent capture = V1, mark consent-gate critical-path"): the gate seam +
the start consult is wired into the US1 `start` path; this phase **hardens + proves** the not-satisfied block,
the notice surfacing, and the always-recorded gate outcome. Consent before capture is the compliance spine
(Articles IV/VIII). **CRITICAL PATH (the consent gate (b)).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T032 [P] [US2] Integration test `apps/api/test/us2-recording-consent-gate.spec.ts` (CRITICAL PATH, SC-002, FR-006/FR-007/FR-008) — **US2-AS2 (not-satisfied blocks)**: bind the `ConsentGatePort` to a stub returning `{ outcome: 'BLOCKED' }`; a host `POST …/recording/start` → 403 `CONSENT_NOT_SATISFIED`; **no** `Recording` is ACTIVE (no row created or it is not ACTIVE), **no** `MediaServerPort.startEgress` was called, `recordingActive` stays false (no indicator broadcast); `recording.consent_decision` (BLOCKED) + `recording.start_denied` **recorded** + the CONSENT_GATE_DECISION/START_DENIED `RecordingLifecycleEvent` (actor host, target session, reason `consent_not_satisfied`, correlation); **US2-AS1/AS4 (satisfied / safe default allows)**: with the stub `{ outcome: 'ALLOWED' }` (and separately the default adapter, no stub) the start succeeds (ACTIVE) and `recording.consent_decision` (ALLOWED) is recorded; **US2-AS3 (notice surfaced)**: `GET /session/:meetingId/recording` returns a non-null `consentNoticeKey` (the niche-aware key from the template/consent seam) so the client can surface the recording-consent prompt before/at start; **US2-AS5 (always recorded)**: **every** gate outcome (ALLOWED and BLOCKED) is recorded with the acting host + timestamp + correlation; **US2-AS6 (verdict honored)**: with the stub returning `{ outcome: 'HOLD' }` the start does not proceed to ACTIVE (the gate's verdict is honored, not overridden) and the outcome is recorded — the decline/hold policy comes from the gate (012), this feature does not invent it

### Backend implementation for User Story 2

- [X] T033 [US2] Harden the consent-gate consult in `apps/api/src/recording/recording.service.ts` `start(...)` (the seam was injected in US1's T028): on `evaluateForStart` returning `BLOCKED` or `HOLD`, record `recording.consent_decision` (the verdict) + `recording.start_denied` + the CONSENT_GATE_DECISION/START_DENIED `RecordingLifecycleEvent` (reason `consent_not_satisfied`), make **no** state change (no `Recording` ACTIVE, no egress, no indicator), and throw 403 `CONSENT_NOT_SATISFIED`; on `ALLOWED`, record `recording.consent_decision` (ALLOWED) and proceed; thread the returned `consentNoticeKey` into the `Recording.appliedTemplateConfig` + the `recordingState` delta + `getState`. The gate is consulted **before** the one-active CAS so a blocked start never touches the pointer. Honor the gate's verdict verbatim (proceed/block/hold) — never override it (FR-008) (depends on T028, T021)
- [X] T034 [US2] Ensure the `RecordingTemplatePolicyPort.policyFor` `consentNoticeKey` flows to `getState` (the `RecordingStateDto.consentNoticeKey`) and the `recordingState` delta so the niche-aware consent notice is surfaced to participants whenever recording is active / about to start (FR-007/SC-015), via `recording.mappers.ts`; the default key is `session.recording.consent.generic` (the en+hi key wired in the frontend phase). No new endpoint — the notice rides the existing recording-state read + delta (depends on T027, T028, T022)

**Checkpoint**: US2 — recording starts **only** when the consent gate is satisfied; a not-satisfied gate blocks
the start (no capture, host told why) + records the decision + the denied start; the niche-aware consent notice
is surfaced; every gate outcome is recorded; the gate's verdict is honored (012 hardens it later without
reshaping this feature). **The consent-gate critical path is proven.** (No client-regen step — the
`consentNoticeKey` field shipped in US1's regen.)

---

## Phase 5: User Story 3 — Only permitted roles can access a recording, and every access is logged (Priority: P1) 🎯 MVP (role-gated access + signed URLs, critical-path)

**Goal**: After a session, a finalized recording is accessible **only to permitted roles/users** (default-deny
— the recording host, admins, explicitly granted roles), via a **signed, expiring, single-recording-scoped**
URL for playback/download. A non-permitted caller is **denied** (no URL, no media) + recorded. The serve
endpoint **re-verifies** the signed token server-side on every fetch (recording id + capability + org + expiry)
so an expired/forged/cross-recording/cross-org token presented **directly** is refused. **Every issuance and
each use (view|download) and each denial is recorded.** This phase also lands the **US4-core** append-only
`RecordingAccessEvent` + audit emission for access.

**Independent Test** (spec US3): finalize a recording (US1); as a permitted user request access → a signed
expiring single-recording URL issued + `recording.access_url_issued`; use it → `recording.viewed`/`downloaded`;
as a non-permitted user request access → 403 `RECORDING_ACCESS_DENIED` + recorded (no URL, no media); an
**expired** URL grants nothing (403 `ACCESS_URL_EXPIRED` + recorded); a URL for recording A does not reach
recording B / another org (403 + recorded).

**Why after US2** (plan + tasks note "role-gated access + start/stop logging = MVP"): access composes on a
finalized recording (US1) and is the headline guarantee for regulated customers ("only the right people see it,
and we can prove who did"). **CRITICAL PATH (the signed/expiring/scoped access + full access audit (d); the
control-plane default-deny (a) is woven in and proven again in the dedicated US7 suite).**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T035 [P] [US3] Integration test `apps/api/test/us3-recording-access.spec.ts` (CRITICAL PATH, SC-004, FR-011/FR-012/FR-013) — **US3-AS1 (issue, permitted)**: finalize a recording; a permitted caller (the recording host / an admin) `POST /recordings/:recordingId/access { sessionToken, capability:'DOWNLOAD' }` → 200 `{ url, capability:'DOWNLOAD', expiresAt }` (the `url` is `GET /recordings/:id/media?token=…`, time-limited to `RECORDING_ACCESS_URL_TTL_SEC`, scoped to this one recording); a `RecordingAccessGrant` row persisted with **only the token HASH** (the raw token is never stored); `recording.access_url_issued` + a `URL_ISSUED` `RecordingAccessEvent` recorded; **US3-AS2 (use logged)**: `GET /recordings/:id/media?token=<signed>` → 200 the **decrypted** media stream; `recording.downloaded` (capability DOWNLOAD) / `recording.viewed` (VIEW) + a `DOWNLOADED`/`VIEWED` `RecordingAccessEvent` recorded; **US3-AS3 (non-permitted denied)**: a non-permitted caller `POST …/access` → 403 `RECORDING_ACCESS_DENIED`, **no URL issued, no media served**, `recording.access_denied` (reason `not_permitted`) + an `ACCESS_DENIED` `RecordingAccessEvent` recorded; **US3-AS4 (expiry)**: a token used after `expiresAt` → 403 `ACCESS_URL_EXPIRED` + `recording.access_denied` (reason `expired`); a fresh re-authorized issue mints a new grant; **US3-AS5 (scope)**: a token minted for recording A used at `/recordings/B/media` → 403 `RECORDING_ACCESS_DENIED` (it grants only its single recording); a token whose org ≠ the recording's org → 403 (cross-org); **deleted/not-finalized**: a permitted access to a `DELETED_BY_RETENTION` recording → 409 `RECORDING_DELETED_BY_RETENTION` (still logged); an access to an ACTIVE/FAILED recording → 409 `RECORDING_NOT_FINALIZED`; cross-org `recordingId` → 404 `NOT_FOUND`
- [X] T036 [P] [US3] Integration test `apps/api/test/recording-access-bypass.spec.ts` (CRITICAL PATH [control-plane access enforcement], SC-004/SC-010, FR-011/FR-012/FR-023) — assert the serve endpoint **re-verifies** the signed token server-side on EVERY fetch (it does not trust the issuance): a **forged/invalid** token presented directly → 403 `INVALID_TOKEN` + `recording.access_denied` (reason `forged`); an **expired** token → 403 `ACCESS_URL_EXPIRED` + recorded; a **cross-recording** token (signed for A, path B) → 403 `RECORDING_ACCESS_DENIED` + recorded; a **cross-org** token → 403; a direct `POST …/access` (issue) call by a non-permitted client (bypassing the UI) → 403 + recorded (the right to access is **not** UI-only — the serve + issue re-check server-side); a **revoked** grant's token → 403. This pins FR-012's "cannot be shared to grant open/cross-recording/cross-org access" + C7's control-plane enforcement
- [X] T037 [P] [US3] Unit test `apps/api/src/recording/recording-access-token.test.ts` (PURE, no HTTP/DB — the 002 join-link / 004 credential token-claim test pattern): assert the signed access token minted via the existing `TokenService`/`jose` key carries the claims `recordingId`, `capability`, `organizationId`, and `exp` (= issuedAt + `RECORDING_ACCESS_URL_TTL_SEC`); assert verification **rejects** a token with a mismatched `recordingId`, a mismatched `organizationId`, a wrong/altered signature, and an elapsed `exp`; assert the token is **single-recording-scoped** by construction (the `recordingId` claim) (depends on the access service's token helper in T039)

### Backend implementation for User Story 3

- [X] T038 [P] [US3] Extend `apps/api/src/recording/dto/recording.dto.ts` (or a sibling `recording-access.dto.ts`) with the access DTOs per contracts/recording-access.md "DTO shapes": `IssueAccessDto` (`sessionToken` — `@IsString @IsNotEmpty`; `capability` — `@IsEnum(['VIEW','DOWNLOAD'])`), `RecordingAccessUrlDto` (`url`, `capability`, `expiresAt`), and the `RecordingAccessEventDto` (`id`, `eventType`, `actorDisplayName`, `actorRole`, `capability`, `reason`, `at`) used by the US6 access-log read — with **explicit `@ApiProperty({ type })`** on every property. The media-serving GET returns a **binary stream** (documented as `application/octet-stream` / the media content-type in the OpenAPI `responses`), not a JSON DTO — the only non-JSON response in this feature
- [X] T039 [US3] Create `apps/api/src/recording/recording-access.service.ts` (default-deny access authorization + signed-URL issuance + media serve + issuance/use/denial logging): `authorizeAccess(principal, recording, capability)` — the **default-deny** audience check (the recording host, an admin, or an explicitly granted role per the `appliedTemplateConfig.playbackAudience`; **auditors are NOT granted view/download** unless their role explicitly permits restricted content — FR-014/US6-AS4); a non-permitted caller → record `recording.access_denied` (reason `not_permitted`) + an `ACCESS_DENIED` `RecordingAccessEvent` and throw 403 `RECORDING_ACCESS_DENIED`; `issueAccessUrl({ sessionToken, recordingId, capability })` — resolve the caller (raw `PrismaClient` org-claim scope), 404 if the recording is another org's, 409 `RECORDING_NOT_FINALIZED` if no finalized media, 409 `RECORDING_DELETED_BY_RETENTION` if media deleted (still logged), `authorizeAccess`, **mint a signed expiring single-recording token** via the existing `TokenService`/`jose` key (claims `recordingId`/`capability`/`organizationId`/`exp`= now + `RECORDING_ACCESS_URL_TTL_SEC`), persist a `RecordingAccessGrant` storing **only the token HASH** (`sha256`, the 002 join-link rule), record `recording.access_url_issued` + a `URL_ISSUED` `RecordingAccessEvent`, return `RecordingAccessUrlDto` (the `/recordings/:id/media?token=…` url); `serveMedia({ recordingId, token })` — **re-verify the signed token server-side** (signature via the existing key, `recordingId` matches the path, `organizationId` claim, `capability`, `exp` not elapsed; reject the grant if `revokedAt` set) → an expired token 403 `ACCESS_URL_EXPIRED` (reason `expired`), a forged token 403 `INVALID_TOKEN` (reason `forged`), a cross-recording/cross-org token 403 `RECORDING_ACCESS_DENIED`; if `integrityMismatch` is set → 409 `RECORDING_INTEGRITY_FAILED` (do not silently serve, US4); if `DELETED_BY_RETENTION` → 409 `RECORDING_DELETED_BY_RETENTION` (still logged); else **`ObjectStoragePort.get` + decrypt + stream** the media, record `recording.viewed`/`recording.downloaded` + a `VIEWED`/`DOWNLOADED` `RecordingAccessEvent`. **Every** issuance + use + denial is recorded (access is always audited — no telemetry analogue, C6) (depends on T013, T026, T038, T014, T027)
- [X] T040 [US3] Create the public access controller `apps/api/src/recording/recording-access.controller.ts` (PUBLIC, token-verified in-handler) per contracts/recording-access.md — at MVP US3 it exposes `POST /recordings/:recordingId/access` (`IssueAccessDto`; 200 `RecordingAccessUrlDto`; 403 `RECORDING_ACCESS_DENIED`/`INVALID_TOKEN`; 409 `RECORDING_DELETED_BY_RETENTION`/`RECORDING_NOT_FINALIZED`; 404 `NOT_FOUND`) and `GET /recordings/:recordingId/media?token=<signed>` (the **signed access token** in `?token=`, NOT the session token; 200 the decrypted media stream `application/octet-stream` / the media content-type; 403 `ACCESS_URL_EXPIRED`/`INVALID_TOKEN`/`RECORDING_ACCESS_DENIED`; 409 `RECORDING_DELETED_BY_RETENTION`/`RECORDING_INTEGRITY_FAILED`; 404 `NOT_FOUND`). Register the controller in `RecordingModule` (T030). The media GET streams a binary body (set the content-type + `Content-Disposition: attachment` for DOWNLOAD); the issue endpoint verifies the session token in-handler. The `verify` + admin reads are added in US4/US6 (depends on T039, T030)
- [X] T041 [US3] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The new `POST /recordings/:id/access` operation surfaces for admin/web; the **media GET is a direct browser capability-URL GET, NOT a generated-client call** (Article XIX note) — it carries no client binding (depends on T040)

**Checkpoint**: US3 — a permitted user obtains a signed/expiring/single-recording/role-scoped URL whose issuance
+ each use are recorded; the serve endpoint re-verifies the token so expired/forged/cross-recording/cross-org
tokens presented directly are refused + recorded; a non-permitted caller is denied (no URL, no media) +
recorded. **The access + full-access-audit critical path is proven; the append-only `RecordingAccessEvent`
emission lands.** (Frontend access surfaces land with the admin recording library in the consolidated phase.)

---

## Phase 6: User Story 4 — A recording's metadata is tamper-evident and its integrity is verifiable (Priority: P1) (the integrity-verify + tamper-detect, V1, critical-path)

**Goal**: The `contentHash` computed at finalize (US1) + the lifecycle/access events emitted through the audit
interface (US1/US3) make a recording **tamper-evident**; this phase adds the **integrity-verification routine**:
re-hash the stored media and compare to the recorded `contentHash` — an unaltered recording verifies (match), an
altered/replaced stored file is **detected** (mismatch flagged + recorded + the serve refused), and the
recording's metadata/records **cannot be edited or deleted through the application** (append-only). The
chain-of-custody (creation → each access → deletion) is reconstructable from the append-only
`RecordingLifecycleEvent`/`RecordingAccessEvent` trail.

**Independent Test** (spec US4): finalize a recording (US1); confirm a `contentHash` is recorded with the
lifecycle facts; `POST …/verify` on the unaltered file → `integrityOk:true` + `recording.integrity_verified`;
mutate the stored file on disk, `POST …/verify` → `integrityOk:false`, `integrityMismatch` set,
`recording.integrity_mismatch` recorded, the serve endpoint now refuses (409 `RECORDING_INTEGRITY_FAILED`);
confirm each access is appended to the custody trail; confirm the metadata/records cannot be edited/deleted
through the application (append-only).

**Why after US3** (plan + tasks note "mark tamper-metadata critical-path"; V1): the verify routine composes on
the `contentHash` (US1) + the stored media (US1) + the access trail (US3). Tamper-evidence is the evidentiary
spine that makes a recording usable as evidence (Article XIV). **CRITICAL PATH (the `contentHash`
tamper-evidence (e) — verification half).**

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T042 [P] [US4] Integration test `apps/api/test/us4-recording-integrity.spec.ts` (CRITICAL PATH, SC-005, FR-015/FR-016/FR-017/FR-018) — **US4-AS1 (hash at finalize)**: finalize a recording (US1) → the `contentHash` is set on the `Recording` + carried on the `recording.finalized` event + the FINALIZED `RecordingLifecycleEvent` together with the lifecycle facts (startedBy/stoppedBy/when, storageKey, retentionPolicyApplied); **US4-AS2 (verify match / tamper detected)**: `POST /orgs/:orgId/recordings/:recordingId/verify` (admin) on the unaltered stored file → `{ integrityOk:true, verifiedAt }`, `integrityVerifiedAt` set, `recording.integrity_verified` + an `INTEGRITY_VERIFIED` event recorded; then **mutate the stored file on disk** (replace the encrypted bytes), `POST …/verify` → `{ integrityOk:false }`, `integrityMismatch=true` set, `recording.integrity_mismatch` + an `INTEGRITY_MISMATCH` event recorded, and a subsequent `GET /recordings/:id/media?token=…` is **refused** with 409 `RECORDING_INTEGRITY_FAILED` (the system does not silently serve a recording whose integrity cannot be confirmed); **US4-AS3 (custody trail)**: after start/stop + an issue + a use + (later) a deletion, the `RecordingLifecycleEvent`/`RecordingAccessEvent` rows reconstruct the full custody history **in order** (STARTED→FINALIZED→URL_ISSUED→VIEWED/DOWNLOADED→…); **US4-AS4 (append-only)**: there is **no** application code path that edits or deletes a finalized `Recording`'s `contentHash`/integrity fields or a `RecordingLifecycleEvent`/`RecordingAccessEvent` row (assert the service exposes no update/delete of these — append-only by convention; the durable hash-chained store + DB triggers are feature 009); **US4-AS5 (emitted through the audit interface)**: the `contentHash` + every lifecycle/access event are emitted through the existing `AuditRecorder` (so none is lost before 009; they flow into 009's hash-chained store when present); **US4-AS6 (record survives media deletion)** is covered in US5 (the deletion path) — cross-referenced here

### Backend implementation for User Story 4

- [X] T043 [US4] Create `apps/api/src/recording/recording-integrity.service.ts` (re-hash + compare + flag + record, FR-016): `verify({ orgId, recordingId, actor })` — load the recording (404 if another org), 409 `RECORDING_NOT_FINALIZED` if no media / `RECORDING_DELETED_BY_RETENTION` if media deleted, **`ObjectStoragePort.get` + decrypt** the stored bytes, recompute `crypto.createHash('sha256')` over the plaintext and compare to the recorded `contentHash`; on **match** set `integrityVerifiedAt` + record `recording.integrity_verified` + an `INTEGRITY_VERIFIED` `RecordingLifecycleEvent` and return `{ integrityOk:true, verifiedAt }`; on **mismatch** set `integrityMismatch=true` + record `recording.integrity_mismatch` + an `INTEGRITY_MISMATCH` event and return `{ integrityOk:false, verifiedAt }` (the discrepancy is surfaced to permitted admins/auditors via the library status). The service exposes **no** update/delete of the `contentHash`/integrity/lifecycle fields (append-only by convention). Wire `recording-access.service.ts` `serveMedia` to refuse (409 `RECORDING_INTEGRITY_FAILED`) when `integrityMismatch` is set (already stubbed in T039) (depends on T013, T039)
- [X] T044 [US4] Add the `POST /orgs/:orgId/recordings/:recordingId/verify` endpoint to the admin controller `apps/api/src/recording/recording-admin.controller.ts` (created here if not yet; `@OrgScoped` + `@RequirePermission('recording:read')`; 200 `{ integrityOk: boolean, verifiedAt: string }`; 403 `PERMISSION_DENIED`; 409 `RECORDING_DELETED_BY_RETENTION`/`RECORDING_NOT_FINALIZED`; 404 `NOT_FOUND`) per contracts/recording-access.md, delegating to `recording-integrity.service.ts`; register the controller + service in `RecordingModule` (T030). Uses the `recording:read` permission **already added to the RBAC catalog in T009** (the 006 chat-export `@RequirePermission` pattern — Owner/Admin + Read-only Auditor per permitted visibility); do not re-define it here (depends on T043, T030, T009)
- [X] T045 [US4] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green. The `POST /orgs/:orgId/recordings/:id/verify` operation surfaces for admin (depends on T044)

**Checkpoint**: US4 — the `contentHash` is computed at finalize + recorded with the lifecycle facts; the verify
routine re-hashes + compares (match verifies, mismatch is detected + flagged + recorded + the serve refused);
the custody trail is reconstructable; the metadata/records are append-only (no edit/delete path). **The
tamper-evidence + chain-of-custody critical path is proven.**

---

## Phase 7: User Story 5 — Recordings are retained per policy and deleted on schedule, honoring legal hold (Priority: P1) (server-authoritative idempotent retention + legal hold, V1, critical-path)

**Goal**: Each recording is governed by an org-configurable **retention policy** (value via the 014 seam, safe
per-vertical default); when the window elapses the server **deletes the media on schedule** —
server-authoritatively, automatically, **idempotently** (exactly-once; a re-run/overlap/missed-then-recovered
tick never double-deletes, errors, or resurrects media). A **legal hold suppresses** deletion until lifted (the
hold delays, never cancels). The deletion (and the suppression-by-hold) is recorded. The recording's
**record/`contentHash`/custody survive** media deletion. Clients never decide retention.

**Independent Test** (spec US5): bind the `RecordingRetentionPolicyPort` to a stub with a SHORT window, finalize
a recording with the meeting ended, invoke `sweepDueRecordings()` → media deleted, `Recording` →
`DELETED_BY_RETENTION`, `recording.retention_deleted` recorded, the record/`contentHash` remain; re-invoke →
idempotent no-op (no double-delete, no error); a missed tick recovers on the next run; with `legalHold:true` the
due recording is **skipped** (suppressed + `recording.legal_hold_suppressed`); lift the hold → next sweep
deletes it; a safe per-vertical default applies when no policy configured; a permitted access to deleted media
returns 409 `RECORDING_DELETED_BY_RETENTION` (still logged).

**Why after US4** (plan + tasks note "retention automation = V1"): retention composes on a finalized recording
(US1) + its `contentHash`/custody (US4) which must survive deletion. Server-authoritative idempotent retention
with a legal-hold override is the data-minimization spine (Articles IX/X). **CRITICAL PATH (the idempotent
retention + legal hold).**

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T046 [P] [US5] Integration test `apps/api/test/us5-recording-retention.spec.ts` (CRITICAL PATH, SC-007/SC-009, FR-019/FR-020/FR-022) — **US5-AS1 (scheduled delete)**: bind the `RecordingRetentionPolicyPort` stub to a SHORT window, finalize a recording with the meeting ended + `retentionDueAt` in the past, invoke `sweeper.sweepDueRecordings()` directly → the media is deleted from the filesystem-fallback store (the file is gone), `Recording.status=DELETED_BY_RETENTION`, `storageKey`/`sizeBytes` nulled, `deletedAt`/`deletionReason='RETENTION_EXPIRY'` set, `recording.retention_deleted` (SYSTEM → recording, `newValue:{ retentionPolicyApplied }`) + a `RETENTION_DELETED` `RecordingLifecycleEvent` recorded; **US5-AS2 (idempotent)**: re-invoke `sweepDueRecordings()` (and simulate an overlapping/missed tick) → **no** double-delete, **no** error, **no** resurrection (the media stays gone, the status stays DELETED_BY_RETENTION; `delete` on a missing key is a no-op); a recording that became due between runs is picked up on the next run (missed-tick recovery, Article X); **US5-AS3 (safe default)**: with **no** policy stub (the default adapter), a finalized recording with the meeting ended gets a `retentionDueAt` from the per-vertical default (not retained indefinitely); **US5-AS6 / SC-009 (record survives)**: after deletion the `Recording` row still carries the lifecycle facts + `contentHash` + `retentionPolicyApplied` + custody (the proof it existed + its integrity) — only the media is gone; a permitted `POST …/access` / `GET …/media` to the deleted recording → 409 `RECORDING_DELETED_BY_RETENTION` (still logged)
- [X] T047 [P] [US5] Integration test `apps/api/test/us5-recording-legal-hold.spec.ts` (CRITICAL PATH, SC-008, FR-021) — **US5-AS4 (hold suppresses)**: bind the policy stub to `{ retainUntil: <past>, legalHold: true }`, finalize a due recording, invoke `sweepDueRecordings()` → the recording is **SKIPPED** (media preserved, status stays FINALIZED), `recording.legal_hold_suppressed` (SYSTEM → recording) + a `LEGAL_HOLD_SUPPRESSED` `RecordingLifecycleEvent` recorded; **US5-AS5 (hold lifted)**: flip the stub to `{ legalHold: false }` (the hold lifted), re-invoke → the recording is now deleted (the hold delayed, never cancelled, the deletion), `recording.retention_deleted` recorded; assert both the suppression and the eventual deletion are recorded; assert `isRecordingRetentionDue` returns false while held (the pure predicate guards the claim)

### Backend implementation for User Story 5

- [X] T048 [US5] Create `apps/api/src/recording/recording-retention.sweeper.ts` (the server-authoritative, idempotent retention delete sweep honoring legal hold — mirrors 006's `ChatRetentionSweeper` / 007's breakout-timer sweeper exactly): a `@Cron` method (gated on `RECORDING_RETENTION_SWEEP_ENABLED`; the harness skips `ScheduleModule.forRoot()` under `NODE_ENV==='test'`) that calls `sweepDueRecordings()`; `sweepDueRecordings()` — claim due recordings (`status='FINALIZED'` AND `retentionDueAt <= now` AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in **bounded batches**, and for each: **`ObjectStoragePort.delete`** the media (idempotent — a missing key is a no-op), guarded `updateMany` setting `status=DELETED_BY_RETENTION` + null `storageKey`/`sizeBytes` + `deletedAt`/`deletionReason='RETENTION_EXPIRY'` (the **exactly-once** primitive — a re-run/overlapping tick finds the row no longer FINALIZED-due and skips it; never double-deletes/errors/resurrects), record `recording.retention_deleted` (SYSTEM) + the `RETENTION_DELETED` `RecordingLifecycleEvent`. For a **held** recording that is otherwise due (the predicate already excludes `legalHold`, but the sweeper additionally logs the suppression when it observes a due+held row), record `recording.legal_hold_suppressed` (SYSTEM) + the `LEGAL_HOLD_SUPPRESSED` event without deleting (the hold delays, never cancels — FR-021). The `contentHash`/lifecycle facts/custody are **never** touched (FR-022 — the record survives). Server-authoritative; clients never decide retention. Register the sweeper in `RecordingModule` (T030) (depends on T013, T020, T014, T030)
- [X] T049 [US5] Set `retentionDueAt` at finalize in `apps/api/src/recording/recording.service.ts` `stop(...)` (the hook stubbed in US1's T028): on FINALIZED, read the `RecordingRetentionPolicyPort.policyFor(meetingId)` → `{ retainUntil, legalHold }`, set `Recording.retentionDueAt = computeRecordingRetentionDueAt({ meetingEndedAt, retainUntil })` (null while the meeting is live — a live recording is never due) + `Recording.legalHold` + `Recording.retentionPolicyApplied` (the policy label/id, for the record). When the meeting later ends (the 004 session-end reconcile path, Phase 11), backfill `retentionDueAt` for any FINALIZED recording of that session whose `retentionDueAt` is still null (so a recording finalized mid-meeting becomes due after the meeting ends). Honor the `legalHold` flag as supplied by the seam (014 sets it; this feature honors it) (depends on T028, T020)
- [X] T050 [US5] Add the **deleted-media access path** to `apps/api/src/recording/recording-access.service.ts` (the `DELETED_BY_RETENTION` branch stubbed in US3's T039): a permitted `issueAccessUrl` / `serveMedia` on a `DELETED_BY_RETENTION` recording → 409 `RECORDING_DELETED_BY_RETENTION` with the access attempt **still recorded** (`recording.access_denied` reason `deleted_by_retention` + an `ACCESS_DENIED` `RecordingAccessEvent`); a non-permitted caller still gets 403 (default-deny precedes the deleted-state check). The record/`contentHash`/custody remain queryable in the library (FR-022/SC-009) (depends on T039)

**Checkpoint**: US5 — a due recording's media is deleted server-authoritatively + recorded; the sweep is
idempotent (re-run/overlap/missed-tick safe; missed tick recovers); a legal hold suppresses deletion until
lifted (delays, never cancels); a safe per-vertical default applies; the record/`contentHash`/custody survive
media deletion; a permitted access to deleted media returns a clear logged state. **The idempotent retention +
legal-hold critical path is proven.** (No HTTP surface for the sweeper — server-scheduled, Article X — so no
client-regen step.)

---

## Phase 8: User Story 6 — An admin reviews all recordings and exactly who accessed each (Priority: P2) (the recording library + access log)

**Goal**: An org admin (and a read-only auditor, within permitted visibility) can see **every recording in the
org** with its lifecycle facts + status, and for each its **access log** (every issuance + use: who/action/when)
+ its custody trail. The admin plays back/downloads permitted recordings via the same signed URLs (logged). An
auditor has **read-only** visibility (every write blocked; restricted content gated). No cross-org recordings or
access appear. A `DELETED_BY_RETENTION` recording shows as deleted with its custody intact.

**Independent Test** (spec US6): finalize several recordings with varied access; as an admin `GET
/orgs/:orgId/recordings` → the org's recordings with lifecycle facts + status (scoped to the org); `GET
/orgs/:orgId/recordings/:id/access-log` → every issuance + use (who/action/when) + the custody trail; play/
download a permitted recording via a signed URL (logged); as an **auditor** confirm read-only (writes blocked,
restricted content gated) and no cross-org rows; a `DELETED_BY_RETENTION` recording shows deleted with custody
intact.

**Why after US5** (plan + tasks note "full access audit = V1"): the library + access log operationalizes the
access (US3) + audit (US3/US4) + retention (US5) guarantees ("see every recording and who accessed it") — it is
how customers prove compliance. Layered on the core record/access/audit/retention capabilities; admin-facing.

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T051 [P] [US6] Integration test `apps/api/test/us6-recording-library.spec.ts` (SC-011, FR-014) — **US6-AS1 (library)**: finalize several recordings (incl. a multi-segment session + a `DELETED_BY_RETENTION` one); an admin `GET /orgs/:orgId/recordings?status=&meetingId=&cursor=&limit=` → 200 `{ items: RecordingLibraryItemDto[], nextCursor }` each with the lifecycle facts (`session`, `startedBy`/`stoppedBy` display names, start/stop times, `stopReason`, `segmentSequence`, `durationMs`, `contentHash`, `integrityVerifiedAt`, `integrityMismatch`, `retentionPolicyApplied`, `retentionDueAt`, `legalHold`, `deletedAt`) + status, scoped to the org; **US6-AS2 (access log)**: `GET /orgs/:orgId/recordings/:recordingId/access-log` → 200 `{ recording, access: RecordingAccessEventDto[], custody: RecordingCustodyEventDto[] }` showing every issuance + use (who/action view|download/when) + the lifecycle/custody trail in order; **US6-AS3 (admin play/download)**: an admin issues + uses a signed URL (the US3 path) and the access is recorded; **US6-AS6 (deleted shows deleted)**: the `DELETED_BY_RETENTION` recording appears as deleted-by-retention with its `contentHash`/custody intact (media not accessible); **US6-AS4 (auditor read-only)**: a read-only auditor can `GET` the library + access-log (per permitted visibility) but **every write** (start/stop/delete/verify/grant) is **blocked** (403 `PERMISSION_DENIED`/`RECORDING_NOT_PERMITTED`) and restricted content is gated (no view/download URL unless the role explicitly permits); **US6-AS5 (tenant isolation)**: an admin/auditor of org B sees **only** org B's recordings + access — no cross-org row (covered deeper in the tenant-isolation suite)

### Backend implementation for User Story 6

- [X] T052 [P] [US6] Extend `apps/api/src/recording/dto/recording.dto.ts` (or the access sibling) with the library DTOs per contracts/recording-access.md "DTO shapes": `RecordingLibraryItemDto` (`id`, `meetingId`, `mediaSessionId`, `status`, `startedByDisplayName`, `stoppedByDisplayName`, `startedAt`, `stoppedAt`, `stopReason`, `segmentSequence`, `durationMs`, `contentHash`, `integrityVerifiedAt`, `integrityMismatch`, `retentionPolicyApplied`, `retentionDueAt`, `legalHold`, `deletedAt`) and `RecordingCustodyEventDto` (`id`, `eventType`, `actorDisplayName`, `contentHash`, `reason`, `at`) — with **explicit `@ApiProperty({ type })`** on every property; the cursor/limit query shape matches the 002/006 pagination
- [X] T053 [US6] Add the library + access-log read methods to `apps/api/src/recording/recording-access.service.ts` (or a sibling `recording-admin.service.ts`): `listRecordings({ orgId, filters })` — via the request-scoped **`TenantPrismaService`** (forcibly org-scoped, the 006 chat-export pattern), paginated, projecting `RecordingLibraryItemDto` via `recording.mappers.ts`; `getAccessLog({ orgId, recordingId })` — the recording's `RecordingAccessEvent` rows (issuance + use + denial) + the `RecordingLifecycleEvent` custody trail in order, projecting `RecordingAccessEventDto`/`RecordingCustodyEventDto`; both return **no media content**; an auditor's restricted-content gating is enforced (the audience check from T039 governs whether a view/download URL may be issued, not the metadata read). Extend `recording.mappers.ts` with `toLibraryItem`/`toAccessEvent`/`toCustodyEvent` (depends on T052, T027, T053-precursor T039)
- [X] T054 [US6] Extend the admin controller `apps/api/src/recording/recording-admin.controller.ts` (`@OrgScoped` + `@RequirePermission('recording:read')`, created in T044) per contracts/recording-access.md with `GET /orgs/:orgId/recordings` (query `?meetingId=&status=&cursor=&limit=`; 200 `{ items, nextCursor }`; 403 `PERMISSION_DENIED`) and `GET /orgs/:orgId/recordings/:recordingId/access-log` (200 `{ recording, access, custody }`; 403 `PERMISSION_DENIED`; 404 `NOT_FOUND`) — both **read-only** (no audit on a read, the 009/audit-read convention); the auditor read is allowed per permitted visibility, every auditor **write** is blocked by the existing RBAC guard (FR-014/FR-023). The `recording:read` permission was added to the RBAC catalog (Owner/Admin/Auditor) in T009 and consumed by T044 — reuse it (depends on T053, T044, T009)
- [X] T055 [US6] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green. The `GET /orgs/:orgId/recordings` + `…/access-log` operations surface for admin (depends on T054)

**Checkpoint**: US6 — an admin lists the org's recordings (lifecycle facts + status) + opens any recording's
access log (issuance + use: who/action/when) + custody trail; plays/downloads permitted recordings via signed
URLs (logged); an auditor is read-only (writes blocked, restricted content gated); a `DELETED_BY_RETENTION`
recording shows deleted with custody intact; no cross-org rows. **The admin oversight surface is complete.**
(Frontend admin library lands in the admin phase.)

---

## Phase 9: User Story 7 — Only authorized roles can record, and unauthorized record/access attempts are blocked and logged (Priority: P1) (the default-deny authorization cross-cutting suite)

**Goal**: Recording control + access are **default-deny** end-to-end: only the host/practitioner (or an
explicitly permitted role) records; only permitted roles access. A participant or other unauthorized user
**cannot** start/stop or access; an attempt is **blocked with a clear reason and recorded**. Authorization is
enforced at the **control plane / data-access layer** (not the UI), so a direct client invocation is refused.
Auditors are blocked from every write. This phase is the **cross-cutting proof** of the default-deny enforcement
already built into US1 (`requireHost`), US3 (`authorizeAccess`), and US4/US6 (`@RequirePermission`) — it adds no
new endpoint, only the consolidated negative/bypass suite.

**Independent Test** (spec US7): attempt start/stop as a non-host → blocked + recorded; attempt access as a
non-permitted user → denied + recorded; a permitted host/admin succeeds; the authorization is enforced
server-side (a direct invocation bypassing the UI is refused); an auditor write is blocked; every denial is
recorded with actor/action/target/reason/timestamp/correlation.

**Why a dedicated phase** (plan + tasks note "default-deny is the spine; mark critical-path with negative
tests"): default-deny underpins every other guarantee — without it the indicator, consent, access logs, and
retention protect nothing. **CRITICAL PATH (the control-plane default-deny (a)).**

### Tests for User Story 7 (the consolidated default-deny suite)

- [X] T056 [P] [US7] Integration test `apps/api/test/us7-recording-authz.spec.ts` (CRITICAL PATH, SC-010, FR-001/FR-011/FR-023) — **US7-AS1 (non-host start/stop blocked)**: a non-host participant `POST …/recording/start` and `…/stop` → 403 `RECORDING_NOT_PERMITTED`, **no** state change (no `Recording` ACTIVE, no `recordingActive` flip), `recording.start_denied`/`recording.stop_denied` recorded + the START_DENIED/STOP_DENIED `RecordingLifecycleEvent`; **US7-AS2 (non-permitted access denied)**: a non-permitted user `POST …/access` / `GET …/media` → 403 `RECORDING_ACCESS_DENIED`, no URL issued / no media served, `recording.access_denied` recorded; **US7-AS3 (permitted succeed)**: the host start/stop + the host/admin access succeed (subject to the consent gate for start); **US7-AS4 (server-side enforcement / bypass)**: a direct invocation of start/stop/issue/serve by an unauthorized client (bypassing the UI) is refused **server-side** (the right is not UI-only) + recorded; **US7-AS5 (denial fields)**: every denial carries actor, attempted action, target, reason, timestamp, correlation; **US7-AS6 (default-deny ambiguity)**: an ambiguous/unknown role resolves to **denial** + an audit event (default-deny), consistent across the record, stop, and access surfaces; **auditor read-only**: an auditor write (start/stop/verify/delete/grant) is blocked (403) with no exception (Article VI)

> No new backend implementation in this phase — the default-deny enforcement is built into US1's `requireHost`
> (T028), US3's `authorizeAccess` (T039), the US3 serve re-verification (T039), and US4/US6's
> `@RequirePermission('recording:read')` (T044/T054). This phase **proves** them as a consolidated suite (the
> 005 `screen-share-publish-authz` / 007 `breakout-authz` pattern). If a gap is found, fix it in the owning
> service, not here.

**Checkpoint**: US7 — default-deny holds across record-start, record-stop, and recording-access; every
unauthorized attempt is blocked + recorded; permitted actors succeed; enforcement is server-side (bypass
refused); auditors are read-only. **The default-deny authorization critical path is proven across every
surface.**

---

## Phase 10: Realtime — the `recordingState` indicator broadcast on the `/session` gateway

**Purpose**: Wire the **one** new push-only `/session` event (`recording_state`) on the existing 004
`MediaGateway` so the indicator flips for **all** participants in real time. The `SessionRealtimePort`
`recordingState` method + no-op + recording test adapter + the `RecordingStateDelta` payload already shipped in
Foundational (T016–T018) and the start/stop service already publishes through the port (T028); this phase adds
the **gateway emitter** + the gateway test. Push-only — no mutation rides the socket (every authoritative write
is a REST endpoint that commits then re-emits the committed delta, the 004/005/006/007 rule).

- [X] T057 Extend the 004 gateway `apps/api/src/media/media.gateway.ts`: implement `recordingState(meetingId, delta)` to emit the `recording_state` event to the meeting room (the same room the 004/005/006/007 deltas use), carrying the `RecordingStateDelta` (`recordingActive`/`activeRecordingId`/`consentNoticeKey`/`at` — **no media, no content, no token**), and include `recordingActive`/`activeRecordingId` in the **full room snapshot** emitted on (re)subscribe so a participant who joins mid-recording immediately reflects current state (FR-002/FR-003). Additive — no existing gateway method changes; the no-op adapter (T018) already covers `SESSION_REALTIME_ENABLED=false` (depends on T017, T028)
- [X] T058 [P] Integration test `apps/api/test/recording-gateway.spec.ts` (the 005/006/007 `*-gateway.spec.ts` pattern; runs with `SESSION_REALTIME_ENABLED=true` against the real `MediaGateway`, or asserts via the recording adapter when disabled): a host start → the room receives a `recording_state` frame with `recordingActive:true`; a stop → `recordingActive:false`; a (re)subscribe while ACTIVE includes `recordingActive:true` in the snapshot (the late-joiner indicator); the frame carries **no** media/content/token; no second socket namespace is created (the indicator rides `/session`) (depends on T057)

**Checkpoint**: The recording indicator broadcasts over the existing `/session` gateway in real time (one new
push event); a late joiner reflects current state via the snapshot; the channel is push-only.

---

## Phase 11: Resilience — server-authoritative resolve on disconnect/session-end + egress-failure → FAILED

**Purpose**: Resolve recording consistently when the host disconnects, the session ends, or capture cannot
continue — finalize/stop **server-authoritatively** (no indefinite phantom indicator), resolve the indicator for
all, record the stop + reason; mark an egress/finalize **failure** as `FAILED` (never a silent success). Reuses
the 004 reconcile/session-end path (the seam 004 reserved).

### Test for resilience (write FIRST — must fail before implementation)

- [X] T059 [P] Integration test `apps/api/test/recording-resilience.spec.ts` (CRITICAL PATH, SC-013, FR-005) — **host disconnect / session-end while ACTIVE**: trigger the 004 session-end / host-disconnect reconcile while a recording is ACTIVE → the recording is finalized/stopped **server-authoritatively** (`stopReason=HOST_DISCONNECT`/`SESSION_ENDED`), the media finalized + `contentHash` computed (or `FAILED` if egress cannot finalize), `recordingActive`/`activeRecordingId` cleared + the indicator resolved for **all** (a `recordingState` `recordingActive:false` delta — **no** indefinite phantom indicator), `recording.stopped` (reason) recorded; **egress/finalize failure**: with the egress test double forced to fail (T019), a stop (or the disconnect resolve) marks the `Recording` `FAILED` (not a silent success — no record claims a usable recording exists), the indicator resolves, `recording.failed` recorded + the FAILED `RecordingLifecycleEvent`; assert the `retentionDueAt` backfill runs for a FINALIZED recording when the meeting ends (T049)

### Backend implementation for resilience

- [X] T060 Wire the recording resolve into the 004 session-end / host-disconnect reconcile path (`apps/api/src/media/session-reconcile.sweeper.ts` and/or the session-end service the 004 `MediaModule` owns): when a `MediaSession` is reconciled to ended / a host is resolved as dropped while `recordingActive` is true, invoke a `RecordingService.resolveOnSessionEnd({ mediaSessionId, reason })` (a new method on `recording.service.ts`) that performs the **same** finalize/stop primitive as the host stop (egress stop + `ObjectStoragePort.put` + `contentHash` + status FINALIZED, or FAILED on an egress failure), clears `recordingActive`/`activeRecordingId`, broadcasts the indicator-clear, records `recording.stopped` (reason `HOST_DISCONNECT`/`SESSION_ENDED`) or `recording.failed`, and backfills `retentionDueAt` (now that the meeting has ended, T049). Server-authoritative — not dependent on the host's client (FR-005). The `RecordingModule` exposes `resolveOnSessionEnd` for the `MediaModule` reconcile to call (a thin cross-module call, the 004 reserved seam — or via a small `RecordingResolvePort` the `MediaModule` injects if a direct dependency would cycle; prefer the existing reconcile hook) (depends on T028, T049)

**Checkpoint**: Recording resolves resiliently — a host disconnect/session-end finalizes/stops server-side (no
phantom indicator, indicator resolved for all) + recorded; an egress/finalize failure marks the recording
FAILED (never a silent success) + recorded. **The resilience critical path is proven.**

---

## Phase 12: Owned-capability wiring — bind the 005/007 recording seams to the REAL recording state

**Purpose**: This feature **OWNS** recording and is the writer of `MediaSession.recordingActive`. Per the
orchestrator's owned-capability rule, **replace the earlier-feature stubs** that read a safe
`recordingActive:false`: feature 005's `ShareRecordingPort` (`NoRecordingShareAdapter`) and feature 007's
`RecordingInheritancePort` (`NoRecordingInheritanceAdapter`) now read the **live** recording posture for the
room, and a test proves 005/007 observe the real recording state. The **consent** half of these seams remains
012's — this feature owns recording, not consent.

### Test for the seam replacement (write FIRST — must fail before implementation)

- [X] T061 [P] Integration test `apps/api/test/recording-owned-seam.spec.ts` (the 004→008 stub→real replacement proof, analogous to 004 replacing 003's `droppedAt` stub) — with a recording ACTIVE in a room: assert the **005** share-recording read (`ShareRecordingPort.recordingStateFor(meetingId)`) now returns `recordingActive:true` (the REAL live state, not the `false` stub) so a screen-share surface observes the real recording posture; assert the **007** breakout recording-inheritance read (`RecordingInheritancePort.recordingStateFor(meetingId)`) now returns `recordingActive:true` so a breakout inherits the real parent recording posture; stop recording → both reads return `recordingActive:false`; assert the **consent** half (005's `sharingGatedOnConsent`, 007's consent inheritance) is **unchanged** (still 012's, safe default) — this feature replaces only the recording half (depends on T028)

### Backend implementation for the seam replacement

- [X] T062 Create a real recording-state reader `apps/api/src/recording/recording-state.reader.ts` (`recordingStateFor(meetingId): Promise<{ recordingActive: boolean; activeRecordingId: string | null }>` reading the live `MediaSession.recordingActive`/`activeRecordingId` via the raw `PrismaClient` org-claim scope) and a `LiveRecordingShareAdapter` (implements 005's `ShareRecordingPort.recordingStateFor` → `{ recordingActive, sharingGatedOnConsent: false }` — the recording half real, the consent half still the safe default) and a `LiveRecordingInheritanceAdapter` (implements 007's `RecordingInheritancePort.recordingStateFor` → `{ recordingActive }`). Re-bind the `SHARE_RECORDING_PORT` (in `apps/api/src/media/media.module.ts`) and the `RECORDING_INHERITANCE_PORT` (in `apps/api/src/breakout/breakout.module.ts`) to these live adapters (replacing `NoRecordingShareAdapter`/`NoRecordingInheritanceAdapter`) — importing `RecordingModule`'s exported reader (export the reader from `RecordingModule`). Keep the binding safe when no recording exists (returns `false`). This is the **one** change to the 005/007 modules (the stub→real replacement); no 005/007 behavior beyond the recording-state read changes (depends on T061, T030)

**Checkpoint**: The 005 share-recording read + the 007 breakout recording-inheritance read now observe the
**real** live recording state (the stub→real replacement is proven); the consent half remains 012's.

---

## Phase 13: Frontend (web) — recording indicator + host record toggle + consent prompt

**Purpose**: The participant/host recording surface in the 004 session room: an **always-visible recording
indicator** for ALL participants (non-color cue + a11y announce), a **host-only record toggle** (keyboard-
operable) with a **consent-prompt** flow, over TanStack Query + `@repo/api-client` + the existing session
socket. HTTP mocked via MSW from the generated OpenAPI; the `recording_state` push mocked at the session-socket
hook; no live socket, no live media. Frontend can start against MSW once US1/US2's contract is regenerated
(T031).

### Web implementation

- [X] T063 [P] Create `apps/web/src/hooks/use-recording.ts` — TanStack Query hooks over `@repo/api-client`: `useRecordingState(meetingId)` (`GET /session/:meetingId/recording` — the indicator truth, the late-joiner read), `useStartRecording(meetingId)` / `useStopRecording(meetingId)` (the host `POST …/start` / `…/stop` mutations, invalidating the recording-state query on success). Map the typed error codes (`RECORDING_NOT_PERMITTED` → disable the toggle for non-hosts; `CONSENT_NOT_SATISFIED` → surface the consent requirement; `RECORDING_ALREADY_ACTIVE`/`RECORDING_NOT_ACTIVE` → refetch the state) per contracts/errors.md "Frontend mapping"
- [X] T064 [P] Create `apps/web/src/pages/session/recording-indicator.tsx` — the always-visible indicator: a recording-dot **icon + the localized text "Recording"** (a **non-color cue**, not color alone, FR-028/SC-014) in an `aria-live="polite"` region so start/stop is **announced to assistive technology**; shown for **all** participants whenever `recordingActive` is true (incl. a mid-recording joiner) and cleared on stop. All strings are `session.recording.*` i18n keys (depends on T063)
- [X] T065 [US1] Extend `apps/web/src/pages/session/room.tsx` — render the `recording-indicator.tsx` for all participants (driven by `useRecordingState` + the socket push); add a **host-only record toggle** (keyboard-operable, shown only when the server signals the caller may record) that calls `useStartRecording`/`useStopRecording`; on start surface the **consent-prompt** flow (the niche-aware `consentNoticeKey` → the localized recording-consent notice, the US2 prompt) before/at start; on `CONSENT_NOT_SATISFIED` show "recording cannot start until consent is satisfied". The indicator + control state is real (TanStack Query + the session socket invalidation); the recorded media is mocked (no live SFU) (depends on T064, T066)
- [X] T066 [US1] Extend `apps/web/src/hooks/use-session-socket.ts` — handle the new `recording_state` push event → update the indicator state + invalidate the `recording-state` TanStack Query cache so the always-visible indicator flips for **all** participants; the full room snapshot on (re)subscribe carries `recordingActive` so a participant who joins mid-recording immediately shows the indicator (FR-003). No client owns recording truth — the socket is a push hint; the REST `GET …/recording` is authoritative and reconciles (depends on T063)
- [X] T067 [P] Extend `apps/web/src/locales/en.ts` and `apps/web/src/locales/hi.ts` — add the `session.recording.*` i18n keys (en + hi): the indicator label ("Recording"), the consent prompt / notice (incl. the generic `session.recording.consent.generic` key + the niche-aware key surface), the record toggle labels (start/stop), and the access/error messages (`RECORDING_NOT_PERMITTED`, `CONSENT_NOT_SATISFIED`, `RECORDING_ACCESS_DENIED`, `ACCESS_URL_EXPIRED`, `RECORDING_DELETED_BY_RETENTION`, `RECORDING_INTEGRITY_FAILED`) — all participant-facing recording strings internationalized (FR-027/SC-014); niche-aware content arrives via the template seam later

### Web tests

- [X] T068 [P] [US1] Create `apps/web/src/pages/session/recording.test.tsx` (RTL + MSW from the generated OpenAPI; the `recording_state` push mocked at the session-socket hook boundary) — the indicator appears for **all** participants (host AND non-host) when `recordingActive` is true and **clears on stop**; a participant who joins **mid-recording** (initial state `recordingActive:true`) immediately shows the indicator; the host **record toggle** is keyboard-operable and the indicator has a **non-color cue** (icon + text) + is **announced** via `aria-live` (WCAG 2.2 AA); the **consent prompt** is surfaced on start and all recording strings are i18n keys (en + hi rendered, no hardcoded copy) (SC-014); a non-host does not see the toggle (or it is disabled) and the indicator is **never** suppressed for them (no silent capture); **no transcript/search/clip affordance is present** (SC-016) (depends on T065, T066, T067)

**Checkpoint**: The web recording indicator shows for all participants (incl. a late joiner) + clears on stop +
is accessible + i18n; the host record toggle + consent-prompt flow works over the generated client + mocked
socket. **The participant/host recording UX is complete.**

---

## Phase 14: Frontend (admin) — recording library + access log + role-gated playback/download

**Purpose**: The admin recording library: list the org's recordings (lifecycle facts + status), open a
per-recording access log (who viewed/downloaded, when) + custody trail, role-gated playback/download via signed
URLs, and an **auditor read-only** view. Over `@repo/api-client` + MSW; the signed media-download is a **direct
browser GET** to the capability URL (not a generated-client call). Frontend can start against MSW once US6's
contract is regenerated (T055).

### Admin implementation

- [X] T069 [P] Create `apps/admin/src/pages/recordings/index.tsx` — the recording library page (alongside the existing `sessions`/`audit` pages): list the org's recordings via `@repo/api-client` `GET /orgs/:orgId/recordings` (lifecycle facts + status + the `DELETED_BY_RETENTION`/`integrityMismatch`/`legalHold` states surfaced), open a per-recording **access log** via `GET …/access-log` (every issuance + use: who/action/when + the custody trail), offer role-gated **playback/download**: a "request access" action calls `POST /recordings/:id/access` (capability VIEW|DOWNLOAD) → the returned signed `url` is opened as a **direct browser GET** (the capability URL, a presigned-style download — NOT a generated-client call, Article XIX), an **integrity-verify** action calls `POST /orgs/:orgId/recordings/:id/verify`; an **auditor** sees a **read-only** view (no record/stop/delete/verify/grant controls; restricted content gated — no playback/download unless permitted, surfaced via the 403). Map the typed error codes (`RECORDING_DELETED_BY_RETENTION` → "deleted per retention policy"; `RECORDING_INTEGRITY_FAILED` → "integrity could not be verified — playback unavailable"; `ACCESS_URL_EXPIRED` → "link expired — request access again") per contracts/errors.md. Register the route in the admin router alongside `sessions`/`audit`
- [X] T070 [P] Extend `apps/admin/src/locales/en.ts` and `apps/admin/src/locales/hi.ts` (if the admin app has locale files; else the shared admin i18n) — add the `recordings.*` keys (en + hi): the library column labels, the access-log labels (issuance/view/download/denied), the status labels (FINALIZED/FAILED/DELETED_BY_RETENTION/integrity-mismatch/legal-hold), the access actions (view/download/verify/request-access), and the error messages

### Admin tests

- [X] T071 [P] [US6] Create `apps/admin/src/pages/recordings/recordings.test.tsx` (RTL + MSW from the generated OpenAPI) — the library renders the org's recordings with lifecycle facts + status (incl. a `DELETED_BY_RETENTION` row shown as deleted with custody intact, an `integrityMismatch` row flagged) and calls the **generated client**; a recording's **access log** renders every issuance + use (who/action/when) + the custody trail; a "request access" action calls `POST …/access` and opens the returned signed URL as a direct GET; an **auditor** view is **read-only** (no write controls; restricted-content gating surfaced); **no cross-org recordings** appear (MSW scoped to the org); **no transcript/search/clip affordance is present** (SC-016) (depends on T069, T070)

**Checkpoint**: The admin recording library lists recordings + opens access logs + offers role-gated
playback/download via signed URLs + verify; an auditor view is read-only; no cross-org rows. **The admin
oversight UX is complete.**

---

## Phase 15: Polish & Cross-Cutting Concerns

**Purpose**: The remaining cross-cutting suites (tenant isolation, the template/niche seam, the
transcript/extensibility design assertion), the i18n/a11y pass, the deferred-dependency closure, and the final
full gate. These span all stories.

- [X] T072 [P] Integration test `apps/api/test/recording-tenant-isolation.spec.ts` (CRITICAL PATH, SC-012, FR-025) — no recording / stored media / access URL / access log / retention state / record of one org is visible or actionable by another across **every** surface: a HOST/admin of org B cannot start/stop/access/verify/list org A's recording (404 `NOT_FOUND` / 403); a signed access token minted in org A is rejected at the serve endpoint when the recording is org B's (cross-org, 403); the storage **object key** is org-namespaced (`org/<orgId>/…`) so a key cannot address another org's media; the admin library + access-log show **only** the caller's org; the `TenantPrismaService` auto-scope + the raw-client org-claim scope both hold (the 004–007 isolation pattern)
- [X] T073 [P] Integration test `apps/api/test/recording-template-seam.spec.ts` (SC-015, FR-027) — record-by-default / playback audience / retention default / consent-notice content come from the `RecordingTemplatePolicyPort` stub (safe defaults when none); the underlying recording/access/retention model is **identical** across verticals (relabel = i18n only); even a `recordByDefault:true` template still surfaces the indicator + consent flow (no silent capture — the template default does not bypass the gate/indicator); the per-vertical retention default flows from the template/retention seam into `retentionDueAt`
- [X] T074 [P] Test `apps/api/test/recording-extensibility.spec.ts` (SC-016, FR-029) — assert **no** transcript/search/clip table, field, endpoint, or surface ships (the metadata accommodation only): the `RecordingLifecycleEventType` enum is **open** (a future `TRANSCRIPT_ATTACHED` value would add additively — a design assertion / comment-anchored test), a future `RecordingDerivedAsset` could FK `Recording` + reuse the `ObjectStoragePort`/signed-URL/retention machinery without reshaping `Recording`/`RecordingAccessGrant`/`RecordingAccessEvent`, and `Recording.appliedTemplateConfig` (Json) accommodates future niche transcript/audience settings without a column add; confirm no `recording.transcript*`/`recording.clip*` action exists in `RECORDING_ACTIONS`
- [X] T075 [P] Audit-coverage test `apps/api/test/recording-audit-coverage.spec.ts` (SC-006, FR-026) — assert **every** trust-relevant recording action appears in the audit trail with actor-or-`SYSTEM`, target, action, before/after where applicable, `contentHash` where applicable, timestamp, and correlation id: `recording.started`, `recording.stopped` (+ reason), `recording.finalized` (+ contentHash), `recording.failed`, `recording.consent_decision`, `recording.access_url_issued`, `recording.viewed`/`downloaded`, `recording.retention_deleted` (SYSTEM), `recording.legal_hold_suppressed` (SYSTEM), `recording.integrity_verified`/`integrity_mismatch`, and the denials `recording.start_denied`/`stop_denied`/`access_denied`; assert a recording-state **self-read is NOT audited** (no `recording.read`) and the library/access-log **reads are NOT audited**; assert the records are append-only (no edit/delete path) and carry **no media content** (the 004–007 audit-coverage pattern)
- [X] T076 [P] Accessibility + i18n pass across the recording surfaces (`apps/web/src/pages/session/recording-indicator.tsx` + `room.tsx` recording controls; `apps/admin/src/pages/recordings/`): confirm the indicator's **non-color cue** + `aria-live` announce, the record toggle's **keyboard operability**, the access/playback surfaces meet **WCAG 2.2 AA**, and **all** participant-facing recording strings (indicator, consent prompt, access messages) are en+hi i18n keys (no hardcoded copy) — SC-014. Extend the existing a11y test sibling (the 006/007 `*-a11y.test.tsx` pattern) if a dedicated file is warranted (`apps/web/src/pages/session/recording-a11y.test.tsx`)
- [X] T077 Update the **Deferred dependencies** closure note in [plan.md](./plan.md) (a short confirmation comment, not a re-litigation): the consumed seams (`ConsentGatePort` 012 — safe default notice-shown/allowed, hardened later; `RecordingRetentionPolicyPort` 014 — safe per-vertical default + legal-hold honored; `RecordingTemplatePolicyPort` 011 — safe defaults; the `AuditRecorder` 009 — emit now, hash-chain later; the 004 egress + indicator channel — no live server; 013 timeline — data only) and the **owned** capability replaced (the 005 `ShareRecordingPort` + 007 `RecordingInheritancePort` recording half now read the REAL recording state, T062; `MediaSession.recordingActive` driven here) are all in place and recorded. Confirm `RECORDING_ACTIONS` is added to the recorder allowlist (T015) and the migration sorts after `20260612010000_breakouts` (T005)
- [X] T078 Final full quality gate from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build` (Article XVIII) — all green; `$env:DATABASE_URL` set to the dev DB for DB-hitting tests. Confirm the contract is regenerated + committed (`packages/api-client/src/schema.ts` reflects the `/session/.../recording*`, `/recordings/*`, and `/orgs/:orgId/recordings*` operations) and no `console.log`/`any` slipped in (lint-enforced). This is the binding stage-completion gate (depends on every prior task)

**Checkpoint**: All cross-cutting suites green (tenant isolation, template seam, extensibility, audit coverage),
a11y + i18n verified, deferred-dependency closure recorded, the final full gate green. **Feature 008 is
complete.**

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — can start immediately.
- **Foundational (Phase 2)**: depends on Setup — **BLOCKS every user story** (schema, tenant registration, the
  `RECORDING_ACTIONS` catalog + the `recording:read` RBAC permission + recorder allowlist, the error codes, the
  egress sub-capability + object-storage port, the `recordingState` realtime method, the retention predicate, and
  the consent/retention/template ports).
- **US1 (Phase 3)**: depends on Foundational. The MVP recording spine — every later story composes on it.
- **US2 (Phase 4)**: depends on US1 (the consent consult is wired into the US1 `start` path; this phase hardens
  + proves the not-satisfied block + the notice + the recorded outcome).
- **US3 (Phase 5)**: depends on US1 (access composes on a finalized recording). Independent of US2.
- **US4 (Phase 6)**: depends on US1 (the `contentHash` + stored media) and US3 (the access trail + the serve
  refusal on mismatch).
- **US5 (Phase 7)**: depends on US1 (a finalized recording) and US4 (the record/`contentHash`/custody that must
  survive deletion); reads the US3 access path for the deleted-media branch.
- **US6 (Phase 8)**: depends on US3 (access events) + US4 (integrity status) + US5 (retention status) for the
  full library/access-log.
- **US7 (Phase 9)**: depends on US1/US3/US4/US6 (it proves the default-deny built into them) — a consolidated
  suite, no new implementation.
- **Realtime (Phase 10)**: depends on US1 (the service publishes through the port) + Foundational (the port
  method). Can run in parallel with US3–US6.
- **Resilience (Phase 11)**: depends on US1 (the finalize primitive) + US5 (the `retentionDueAt` backfill).
- **Owned-seam wiring (Phase 12)**: depends on US1 (the live `recordingActive`). Can run after US1.
- **Frontend web (Phase 13)**: depends on US1+US2 client regen (T031). Can start against MSW once T031 lands.
- **Frontend admin (Phase 14)**: depends on US6 client regen (T055). Can start against MSW once T055 lands.
- **Polish (Phase 15)**: depends on all desired stories + frontends being complete; T078 is the final gate.

### User-story dependencies

- **US1 (P1)**: after Foundational — no dependency on other stories (the spine).
- **US2 (P1)**: after US1 — hardens the consent gate wired into US1.
- **US3 (P1)**: after US1 — independent of US2; composes on a finalized recording.
- **US4 (P1)**: after US1 + US3 — the verify routine + the serve-refusal.
- **US5 (P1)**: after US1 + US4 — the record/custody must survive deletion.
- **US6 (P2)**: after US3 + US4 + US5 — the full library/access-log/retention view.
- **US7 (P1)**: after US1/US3/US4/US6 — proves the default-deny across them.

### Within each user story

- API test tasks are written **first** and MUST fail before implementation (Article XV).
- DTOs/mappers before services; services before controllers; controllers before client regen.
- Core implementation before integration; story complete before moving to the next priority.

### Parallel opportunities

- All Setup tasks marked [P] run in parallel.
- Within Foundational, the database / shared / API-foundation / realtime-port / cross-feature-port tracks run in
  parallel after their internal ordering (see Parallel Examples).
- Once Foundational completes, US1 must land first; then US2 ∥ US3 can proceed in parallel (different surfaces),
  with US4→US5 and US6 following; the Realtime + Owned-seam phases run in parallel with the later stories.
- Frontend web (after T031) and Frontend admin (after T055) run in parallel with each other and with the
  later backend stories.
- All [P] tests within a story run in parallel.

---

## Parallel Examples

```text
# Phase 2, after T005 (migration) + T009 (shared barrel) land — independent foundational tracks:
Track A: T006 → T007                       (tenant registration + test, packages/database)
Track B: T008 → T009 → T010                (shared RECORDING_ACTIONS catalog + tests, packages/shared)
Track C: T011, T012, T013, T014 → T015     (error codes / egress sub-capability / object-storage port /
                                            recording audit constructors; T015 widens the runtime recorder
                                            allowlist after T014, sequential)
Track D: T016 → T017 → T018, T019          (realtime payload + port + no-op/recording adapter; egress test double)
Track E: T020 → T023, T021, T022           (retention port + pure predicate test; consent-gate + template ports)

# Phase 3 (US1): the lifecycle suite + the no-silent-capture suite in parallel, before implementation:
T024 us1-recording-lifecycle | T025 recording-no-silent-capture

# Phase 5 (US3): the access suite + the bypass suite + the token unit test in parallel:
T035 us3-recording-access | T036 recording-access-bypass | T037 recording-access-token

# Phase 7 (US5): the retention suite + the legal-hold suite in parallel:
T046 us5-recording-retention | T047 us5-recording-legal-hold

# Phase 13 web: the hook + indicator + locales in parallel before room.tsx wiring:
T063 use-recording | T064 recording-indicator | T067 locales  → then T065/T066 room + socket → T068 test

# Phase 15: the cross-cutting suites in parallel:
T072 tenant-isolation | T073 template-seam | T074 extensibility | T075 audit-coverage | T076 a11y/i18n

# Story-level parallelism after the MVP slice (US1–US3) completes (if capacity allows):
Developer A: Phase 6 (US4) → Phase 7 (US5) | Developer B: Phase 8 (US6) | Developer C: Phase 10 (realtime) + Phase 12 (owned-seam)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): the env vars, the additive schema + migration (**after 004/007**) +
   tenant registration, the shared `RECORDING_ACTIONS` catalog, the error codes + the egress sub-capability +
   the `ObjectStoragePort` filesystem-fallback (encrypt-at-rest) + the recording audit constructors + the
   recorder allowlist, the `recordingState` `SessionRealtimePort` method, the pure retention predicate, and the
   consent-gate + retention-policy + template-policy ports with safe defaults — nothing downstream works without
   it.
2. **The recording spine = US1 → US2 → US3** (Phases 3–5, the MVP slice): the authorized, consent-gated start +
   egress orchestration + finalize + `contentHash` + the always-visible indicator broadcast (US1, no silent
   capture by construction); then the hardened consent gate (US2, the not-satisfied block + the notice + the
   recorded outcome); then role-gated access via signed/expiring/single-recording URLs with issuance/use/denial
   logging + the serve re-verification (US3). The cross-cutting **default-deny** authorization is woven through
   every control as it is built (`requireHost`, `authorizeAccess`, the serve re-check). Stop, run the
   SC-001/002/004 suites + the no-silent-capture + access-bypass suites, validate. **This is the demoable MVP
   backend** ("record + a visible indicator for all + consented + role-gated logged access").
3. **Tamper-evidence + retention = US4 → US5** (Phases 6–7, V1): the integrity-verify routine + tamper-detect +
   the serve refusal (US4, SC-005); then the server-authoritative idempotent retention delete honoring legal
   hold + the safe per-vertical default + the record-survives-media-deletion guarantee (US5, SC-007/008/009,
   Articles IX/X). The sweeper is invoked directly in tests (the harness skips `ScheduleModule.forRoot()` under
   `NODE_ENV==='test'`). **This completes the compliance-evidence backbone.**
4. **Admin oversight + default-deny proof = US6 → US7** (Phases 8–9, V1): the recording library + access-log +
   role-gated playback/download + auditor read-only (US6, SC-011), then the consolidated default-deny
   authorization suite proving every control is enforced server-side (US7, SC-010). **This completes the V1
   backend.**
5. **Realtime + resilience + owned-seam wiring** (Phases 10–12): the `recordingState` indicator broadcast on the
   existing `/session` gateway (push-only — tests use the recording adapter, no live socket), the
   server-authoritative resolve on disconnect/session-end + the egress-failure → FAILED path (reusing the 004
   reconcile), and the stub→real replacement binding the 005/007 recording seams to the live recording state +
   a test.
6. **Frontend + admin** (Phases 13–14): the web recording indicator (non-color cue + a11y) + host record toggle
   + consent-prompt flow over the generated client + MSW + mocked socket + mocked media, then the admin
   recording library + access-log + role-gated playback/download (signed capability URL) + auditor read-only.
7. **Polish** (Phase 15): the tenant-isolation + template-seam + extensibility + audit-coverage suites, the
   i18n/a11y pass, the deferred-dependency closure, and the final full gate (T078).
8. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build`
   (Article XVIII) — T078 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams):
**transcript generation, searchable playback, and clipping** (V2 — the `RecordingLifecycleEventType` open enum +
the future-`RecordingDerivedAsset`-FK + `Recording.appliedTemplateConfig` are *designed to accommodate* them
additively, FR-029/SC-016 — proven by T074; **no** transcript/search/clip surface ships); **live media editing /
transcoding / thumbnails / an advanced player beyond playback+download** (V2/plan — only the observable
playback/download behavior ships); the **media service deployment, egress codecs, object-store provider
internals, transport, and KMS mechanics** (behind the egress + object-storage seams — the spec asserts only
encrypted/in-region/integrity-verifiable observable behavior). Cross-feature **seams** consumed with safe
defaults and replaced (not rebuilt) when their owning feature lands: **012** consent via `ConsentGatePort`
(safe default *notice-shown/allowed*; 012 owns the consent content/versioning/per-participant enforcement +
decline policy — the prompt + the gate check exist here, the durable records + real gating land with 012);
**014** retention value + legal hold via `RecordingRetentionPolicyPort` (safe per-vertical default + `legalHold`
honored; 014 owns the retention-value config UI + hold administration — this feature owns the *enforcement*);
**011** niche defaults via `RecordingTemplatePolicyPort` (record-by-default / audience / retention default /
consent-notice key — safe defaults; 011 owns template authoring); **009** audit backbone (events through the
existing `AuditRecorder` — the recorded Article XIV exception from 001 — the same `recording.*` events flow
through the hash-chained store + the BEFORE UPDATE/DELETE triggers DB-harden the append-only rows when 009
lands); **013** session timeline (the `RecordingLifecycleEvent`/`RecordingAccessEvent` rows carry
actor/target/action/before-after/`contentHash`/timestamp/correlation; no timeline view built here); **007**
per-breakout recording scoping (at MVP recording captures the **main room** as the media service composes it,
incl. a screen-share track per the egress config 005; per-breakout recording is 007's when it applies — this
feature reshapes nothing for it).

This feature **OWNS** recording, access URLs, the recording `contentHash`, and recording retention/legal-hold
enforcement (the first feature to introduce them). Per the orchestrator's owned-capability rule it **REPLACES
the earlier-feature recording stubs**: feature 004 reserved `MediaSession.recordingActive` and feature 005's
`ShareRecordingPort` + feature 007's `RecordingInheritancePort` read a safe `recordingActive:false` default —
this feature becomes the **writer** of `recordingActive`/`activeRecordingId` and **binds the 005/007 recording
seams to the REAL live recording state** (T062), proven by T061 (the 004→008 stub→real replacement, analogous to
004 replacing 003's `droppedAt`). It is a **NEW `RecordingModule`** (a 004 **sibling** under
`apps/api/src/recording/`, the feature-006 `ChatModule` / feature-007 `BreakoutModule` pattern, NOT a `media/`
extension) that **REUSES** 004's exported `SESSION_REALTIME_PORT` (`/session` gateway, +1 `recordingState` push
event), 004's exported `MEDIA_SERVER_PORT` (extended with the egress sub-capability — no second SFU adapter), the
existing `TokenService`/`jose` key (the signed access URL — no new crypto), Node `crypto` (the `contentHash` — no
new dependency), `AuditRecorder`, the public token-in-handler pattern, the `@OrgScoped`/`TenantPrismaService`
pattern (the admin read), the `MediaSession`/`ParticipantMediaState` roster + resolved-identity + reconcile
context, and the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape — rather than
duplicating any of it. The **only** changes to existing modules are: drive `MediaSession.recordingActive` +
add `activeRecordingId` (data-model), add `recordingState` to the `SessionRealtimePort`/gateway, add the egress
sub-capability to `MediaServerPort`, widen the recorder allowlist + the shared audit union, add the error codes,
and re-bind the 005/007 recording seams to the live state (T062).

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (start, consent satisfied → indicator for ALL, recorded) | T024, T025, T058 |
| US1-AS2 (any participant sees the indicator; not color alone) | T024, T025, T068 |
| US1-AS3 (stop → indicator clears for all + media finalized/stored/encrypted) | T024, T025 |
| US1-AS4 (finalized → record captures who started/stopped/when + storage ref) | T024 |
| US1-AS5 (multi-segment → distinct finalized recording rows) | T024 |
| US1-AS6 (host disconnect → consistent finalize, indicator resolved, recorded) | T059, T060 |
| US2-AS1 (start consults the gate; starts only if satisfied) | T032, T033 |
| US2-AS2 (gate not satisfied → start blocked, told why, recorded, no capture) | T032, T033 |
| US2-AS3 (consent notice surfaced before start; niche-aware) | T032, T034, T068 |
| US2-AS4 (safe default allows after notice; 012 can harden without reshape) | T032, T033 |
| US2-AS5 (every gate outcome recorded — gate decision/host/ts/correlation) | T032, T075 |
| US2-AS6 (012 verdict block/hold/exclude honored, not overridden) | T032, T033 |
| US3-AS1 (permitted → signed/expiring/scoped URL issued + issuance recorded) | T035, T037 |
| US3-AS2 (URL used to view/download → use recorded) | T035 |
| US3-AS3 (non-permitted → denied default-deny + recorded; no URL, no media) | T035, T036, T056 |
| US3-AS4 (issued URL expires → grants nothing; fresh re-authorized request) | T035, T036, T037 |
| US3-AS5 (URL scoped to one recording; never cross-org) | T035, T036, T072 |
| US3-AS6 (auditor/admin views the access log — full issuance/use history) | T051, T054 |
| US4-AS1 (finalize → contentHash computed + recorded with lifecycle facts) | T042, T024 |
| US4-AS2 (re-hash match verifies; altered file detected — tamper detectable) | T042, T043 |
| US4-AS3 (every lifecycle/access event appended to custody trail in order) | T042, T075 |
| US4-AS4 (metadata/records cannot be edited/deleted through the app — append-only) | T042, T075 |
| US4-AS5 (hash + events emitted via the audit interface; flow into 009 later) | T042, T075 |
| US4-AS6 (record/hash/custody survive media deletion) | T046, T050 |
| US5-AS1 (retention window elapses → media deleted server-side + recorded) | T046, T048 |
| US5-AS2 (deletion idempotent — re-run/overlap/missed-tick safe; recovers) | T046, T048 |
| US5-AS3 (no policy → safe per-vertical default applies) | T046, T023, T073 |
| US5-AS4 (legal hold → deletion suppressed while held + recorded) | T047, T048 |
| US5-AS5 (hold lifted → eligible again, deleted on next run) | T047, T048 |
| US5-AS6 (deleted → record/lifecycle/hash/policy/deletion retained + provable) | T046, T050 |
| US6-AS1 (admin lists org recordings with lifecycle facts + status, org-scoped) | T051, T054 |
| US6-AS2 (admin opens a recording's access log — every issuance + use) | T051, T053 |
| US6-AS3 (admin plays/downloads permitted recording via signed URL, logged) | T051, T071 |
| US6-AS4 (auditor read-only; every write blocked; restricted content gated) | T051, T056, T071 |
| US6-AS5 (no cross-org recordings/access visible) | T051, T072 |
| US6-AS6 (deleted-by-retention recording shows deleted with custody intact) | T051, T046 |
| US7-AS1 (non-host start/stop blocked + recorded) | T056, T024 |
| US7-AS2 (non-permitted access denied + recorded; no URL, no media) | T056, T035 |
| US7-AS3 (host/admin permitted actions succeed) | T056 |
| US7-AS4 (control-plane enforcement; direct client bypass refused server-side) | T056, T036 |
| US7-AS5 (denial recorded — actor/action/target/reason/ts/correlation) | T056, T075 |
| US7-AS6 (default-deny ambiguity → denial + audit; consistent across surfaces) | T056 |
| SC-001 (indicator for 100% on start; visible while active; clears on stop; late joiner) | T024, T025, T058, T068 |
| SC-002 (starts only when consent satisfied; blocked recorded; notice surfaced) | T032, T033 |
| SC-003 (in-region encrypted storage; finalized + ref associated; multi-segment) | T024, T072 |
| SC-004 (non-permitted access denied + recorded; signed/expiring/scoped; no cross-org; bypass) | T035, T036, T037, T072 |
| SC-005 (contentHash at finalize; re-hash verify/detect; metadata append-only) | T042, T043 |
| SC-006 (all trust actions audited w/ fields; none editable/deletable) | T075 |
| SC-007 (retention delete server-side; idempotent; safe default; recorded) | T046, T048, T023 |
| SC-008 (legal hold suppresses; lift → eligible again; both recorded) | T047, T048 |
| SC-009 (record survives media deletion; deleted access → clear logged state) | T046, T050 |
| SC-010 (default-deny on every control; blocked + recorded; server-side; auditor read-only) | T056, T024, T035, T036 |
| SC-011 (admin reviews recordings + who accessed; signed URLs; auditor read-only; no cross-org) | T051, T071, T072 |
| SC-012 (zero cross-org exposure across every recording surface) | T072 |
| SC-013 (host disconnect/session-end → consistent finalize; egress failure → FAILED) | T059, T060 |
| SC-014 (indicator non-color cue + announced; controls keyboard; AA; en+hi strings) | T068, T076 |
| SC-015 (niche defaults via the template seam; safe defaults; model identical across verticals) | T073 |
| SC-016 (no transcript/search/clip surface; metadata accommodates a later transcript) | T074, T068, T071 |
| FR-002 (no silent capture — indicator always shown while recording) | T025, T024 |
| FR-006 (recording MUST NOT start until the consent gate is satisfied) | T032, T033 |
| FR-012 (signed/expiring/single-recording/role-scoped; cannot be shared open/cross) | T035, T036, T037 |
| FR-016 (integrity verification by re-hash; tamper detected + flagged + recorded) | T042, T043 |
| FR-018 (metadata/records append-only; emitted via the single audit interface) | T042, T075 |
| FR-020 (server-authoritative idempotent retention delete; exactly-once; recovers) | T046, T048 |
| FR-021 (legal hold suppresses deletion; delays never cancels) | T047, T048 |
| FR-022 (record/contentHash/custody survive media deletion) | T046, T050 |
| FR-025 (tenant isolation at the data-access layer across every surface) | T072 |
| FR-029 (metadata accommodates transcript/derived assets without reshape; no V2 surface) | T074 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Realtime/Resilience/
  Owned-seam/Frontend-consolidation/Admin/Polish carry no story label (per the checklist format), except the
  consolidated frontend tasks which are tagged by the story whose surface they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail
  before implementation (Article XV). The five highest-coverage **critical paths** carry negatives: **(a)** the
  control-plane default-deny authorization of record-start/stop/access (blocked + recorded, server-side, bypass
  refused, auditor read-only), **(b)** the consent gate before capture (not-satisfied blocks the start with no
  capture + records the decision + the denied start; the safe default allows after the notice; every outcome
  recorded), **(c)** the always-visible indicator / no silent capture (broadcast to all incl. a late joiner;
  cleared on stop; impossible to capture without the indicator by construction), **(d)** the
  signed/expiring/single-recording/role-scoped access + full access audit (issuance + each use + each denial
  recorded; the serve re-verifies so expired/forged/cross-recording/cross-org tokens are refused), and **(e)**
  the `contentHash` tamper-evidence + chain-of-custody (computed at finalize + recorded; re-hash verify/detect;
  the serve refused on mismatch; metadata append-only); plus the server-authoritative idempotent retention +
  legal hold, tenant isolation, and the resilience (disconnect/session-end finalize + egress-failure → FAILED).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends consume
  `@repo/api-client` only and mock HTTP from the generated OpenAPI via openapi-msw (Articles XIX/XX). The socket
  `/session` channel is push-only and NOT in the OpenAPI contract (recording-realtime.md) — it never gates
  client regeneration; the web socket hook reuses the generated DTO types and reconciles by cache-invalidation.
  The signed **media-download GET** is a direct browser GET to a capability URL (a presigned-style URL) — **not**
  a generated-client call (Article XIX note in contracts/README.md), so it carries no client binding. The
  retention **sweeper has no HTTP surface** (server-scheduled, Article X) and carries no client-regen step; US2,
  US4, US7, the Realtime/Resilience/Owned-seam phases carry their regen only when they add an endpoint (US4
  adds `verify` → T045; US6 adds the library/access-log → T055; US2 reuses US1's regen).
- This feature is a **NEW `RecordingModule`** (a 004 **sibling** under `apps/api/src/recording/`, the
  feature-006 `ChatModule` / feature-007 `BreakoutModule` pattern, NOT a `media/` extension — because recording
  adds a new resource tree (recordings, access grants/events, a lifecycle trail) + a retention sweeper + an
  object store, so a sibling module keeps `media/` focused): it **REUSES** 004's exported
  `SESSION_REALTIME_PORT` (the `/session` gateway, +1 `recordingState` push event), 004's exported
  `MEDIA_SERVER_PORT` (extended with the egress sub-capability — the default `LocalLiveKitAdapter` gains a
  non-connecting `startEgress`/`stopEgress`; no second SFU adapter), the existing `TokenService`/`jose` key (the
  signed expiring access URL — no new crypto scheme), Node `crypto` (the `contentHash` — no new dependency),
  `AuditRecorder`, the public token-in-handler pattern, the `@OrgScoped`/`TenantPrismaService` pattern (the
  admin read), the `MediaSession`/`ParticipantMediaState` roster + resolved-identity + reconcile context, and
  the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape — rather than
  duplicating any of it.
- The **no-silent-capture** guarantee is **structural**: the start handler commits the `Recording` row + the
  `recordingActive`/`activeRecordingId` flags + the `recordingState` indicator broadcast **in the same
  committed transition** as starting egress, and the indicator is never suppressed/role-hidden while recording
  — so a participant is never in a recording session without the indicator (FR-002, proven by T025).
- **Access is always audited** (issuance + each use + each denial) — there is **no** per-viewer telemetry
  analogue (research C6); unlike 004–007, every recording access has evidentiary value. The signed
  **access-URL token is never stored** (only its `sha256` hash — the 002 join-link rule, so a leaked DB row
  cannot be replayed); the serve endpoint **re-verifies** the token server-side on every fetch.
- **Retention is server-authoritative + idempotent** (Article X): the sweeper claims due recordings
  (`FINALIZED` AND `retentionDueAt <= now` AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in bounded
  batches and deletes each via a shared guarded primitive → exactly-once; a re-run/overlap/missed-then-recovered
  tick never double-deletes/errors/resurrects; a **legal hold suppresses** deletion (delays, never cancels); the
  record/`contentHash`/custody **survive** media deletion (FR-022). The sweeper is invoked **directly**
  (`sweepDueRecordings()`) in tests — the harness skips `ScheduleModule.forRoot()` under `NODE_ENV==='test'`, so
  a `@Cron` never fires in the suite.
- The SFU egress is mocked at the `MediaServerPort` boundary and `LIVEKIT_*` is empty in tests, the object store
  is the **filesystem-fallback** adapter at a temp dir (real AES-256-GCM encrypted files — so encrypt-at-rest
  placement + the re-hash integrity check run against real bytes), `SESSION_REALTIME_ENABLED=false` (recording
  realtime adapter), and `RECORDING_RETENTION_SWEEP_ENABLED=false` — the gates need no running SFU, Redis, live
  cloud storage, or socket server (quickstart §2/§4/§5).
- This feature **OWNS** recording and **replaces the earlier-feature recording stubs**: it drives
  `MediaSession.recordingActive` (reserved by 004), adds `activeRecordingId`, adds the egress sub-capability to
  `MediaServerPort`, adds `recordingState` to the `SessionRealtimePort`/gateway, and **re-binds the 005
  `ShareRecordingPort` + 007 `RecordingInheritancePort` recording half to the REAL live recording state**
  (T062, proven by T061). The **consent** half of those seams remains 012's. All other dependencies are forward
  (later-feature-owned) and consumed with safe defaults via ports / the existing `AuditRecorder` (the recorded
  Article XIV exception from 001).
- Standing decisions recorded: recording is **produced by the SFU egress via the 004 `MediaServerPort`** into an
  in-region (Mumbai) object store behind the `ObjectStoragePort` (S3 in prod, **filesystem-fallback** for
  dev/tests, **encrypted at rest**); the **indicator broadcasts over the 004 `/session` gateway to ALL**
  participants (no silent capture); the **consent gate is 012's** (consumed via `ConsentGatePort`, safe default
  notice-shown/allowed — the prompt + gate check exist now, real per-participant enforcement lands with 012);
  access = **signed, expiring, role-scoped capability URLs** (the existing `TokenService` key) with every
  issue/use logged; the **`contentHash` + every lifecycle/access event** written to the audit trail
  (`AuditRecorder`) for tamper-evidence + chain-of-custody (the hash-chain store is 009's); **retention =
  server-authoritative scheduled deletion honoring legal-hold, idempotent** (014 owns the value + hold
  administration, this feature owns enforcement); **default-deny** on record-start/stop/access enforced at the
  control plane (not the UI); **transcript/search/clip = V2** (metadata designed to accommodate, not built).
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
