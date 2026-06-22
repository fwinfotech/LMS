# Tasks: Files & Document Workflow

**Input**: Design documents from `specs/010-files/`
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/README.md), [quickstart.md](./quickstart.md)
**Branch**: `010-files`

**Tests**: INCLUDED and mandatory — Constitution Article XV makes automated tests covering every acceptance
criterion non-optional, and the plan's Constitution Check XV + the tasks note flag the **security-boundary
critical paths** that carry the highest coverage including negatives: **(a)** the **secure default-invisible
upload** via a signed, scoped, single-use, expiring authorization into encrypt-at-rest storage (a freshly
uploaded file is **not visible** to any participant/client without a grant; the on-disk bytes are ciphertext;
an **expired** authorization is refused; a disallowed **type/oversize** upload is rejected with nothing stored,
SC-001/SC-002/SC-014/FR-001/FR-002/FR-003/FR-004); **(b)** the **malware-scan gate** as a security boundary
(PENDING = not accessible to **anyone** incl. a grant-holder; FAILED = quarantined, **never served, overriding
any grant**; PASSED = accessible per grants; identical gate behavior under the stub and a real scanner; each
**version** scanned independently, SC-003/FR-006/FR-007/FR-008); **(c)** the **default-deny access + per-access
audit** (a granted user previews/downloads **per their capability** — VIEW allows preview, denies download; a
**non-granted** user can neither list, preview, nor download — cannot even discover the file; **every** preview
and download is hash-chained who/which-file/which-version/when, SC-004/FR-009/FR-010/FR-014/FR-015/FR-016/
FR-024); **(d)** **grant + revocation incl. post-session + the in-flight-URL-stops-working** (per-role and
per-user grants take effect; a revoke — including **after the meeting ends** — blocks list/preview/download
**and** makes an **already-issued signed access URL stop working**; every grant/revoke recorded,
SC-005/FR-011/FR-012/FR-013); **(e)** the **real `FilesFileLinkAdapter`** replacing 006's stub (for the **same**
chat-shared reference: a granted viewer → `{renderable:true, accessible:true}`; a non-granted/revoked/expired/
quarantined/cross-tenant viewer → `accessible:false`; the decision made **here by the file owner**, chat
unchanged, SC-009/FR-028/FR-029); and **(f)** **tenant isolation across every file surface** (no file/version/
grant/listing/preview/download/audit/chat-link of one org is observable or actionable by another,
SC-010/FR-031). Plus the **server-authoritative idempotent retention/expiry deletion honoring legal hold**
(a due file is made inaccessible + its encrypted blob removed exactly once; a re-run/missed tick neither
double-deletes, errors, nor resurrects; a legal hold **suppresses** deletion until lifted; expiry/deletion
recorded, SC-007/FR-020/FR-021/FR-022/FR-023), the **versioning that preserves history** (prior versions remain
retrievable; the current version is served by default; each version has its own integrity hash + scan result; a
grant continues to apply without silent loss/widen, SC-006/FR-017/FR-018/FR-019), the **integrity-check-on-serve
unreadable path** (a stored-bytes/`contentHash` mismatch is treated as unreadable, **not** served as corrupt
bytes, SC-012/FR-018), the **evidence-pack `fileAccess` population** through 009's unchanged recorder (SC-008/
FR-026), and the **attribution** (member **and** guest; a per-user grant does not outlive the grantee's
membership, SC-011/FR-030). The template's "tests optional" rule is overridden. Within each user-story phase the
API test tasks come **first** and MUST fail before the implementation tasks make them pass. The pure-predicate
tests (the retention due-time + legal-hold predicate; the access-token / upload-token claim verification; the
shared `FilesAccessAuthorizer` decision) are **unit** tests (no HTTP, no live storage/scanner); everything else
is integration over a booted Nest app (the 001–009 `apps/api/test/helpers.ts` pattern) with the **object store
bound to the filesystem-fallback adapter** pointed at a temp dir (so encrypt-at-rest placement + the re-hash
integrity check run against **real files**), the **`MalwareScanPort` bound to a test stub** driven to PENDING /
PASSED / FAILED (so the gate's three paths run deterministically), and the consent / retention-value /
plan-limits ports bound to their **safe-default adapters** (or a test stub flipping "not satisfied" / "short
window" / "legal hold" / "tighter quota"). The **retention sweeper is invoked directly** (`sweepDueFiles()`)
so the idempotency / missed-tick / legal-hold paths run without a `@Cron` wait (the 006/008 pattern). Tests run
with `FILE_RETENTION_SWEEP_ENABLED=false`, so the gates need no running scanner, live cloud storage, or scheduler.

**Organization**: Tasks are grouped by user story (US1–US7 from spec.md) so each story is an independently
implementable, independently testable increment. **This feature is a NEW `FilesModule`** (a 008 **sibling**
under `apps/api/src/files/`, the feature-006 `ChatModule` / feature-008 `RecordingModule` pattern — NOT a `chat/`
or `recording/` extension): it **REUSES — does not duplicate** — the `AuditRecorder` port (AuditModule, the
live 009 hash-chained store — `file.*` events emit through the **unchanged** recorder and are hash-chained
there); the **public token-in-handler** pattern for participant/host surfaces (the 002 `meeting_host`/
`guest_session` token verified in-handler, scoped by the token's `org` claim via the **raw** `PrismaClient` — the
004/006/008 split) for upload-authorize / upload-finalize / list / preview / download / grant / revoke; the
`@OrgScoped` + `TenantPrismaService` + `@RequirePermission('file:read')` pattern (the 008 recording-admin shape)
for the admin file-library / per-file access-log read; the existing `TokenService`/`jose` HS256 key (the signed
**upload-target** URL and the signed **access** URL are capability JWTs minted with the **existing** key, the
002/004/008 capability-URL pattern — **NOT** a new crypto scheme); Node's built-in `crypto` (`createHash('sha256')`
for each version's `contentHash`; AES-256-GCM in the filesystem storage adapter — **no new dependency**); the
`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape (006's `ChatRetentionSweeper`
/ 008's `RecordingRetentionSweeper`); and the `AppException` typed-error envelope. New persistence is **additive
only** (`File`, `FileVersion`, `FileAccessGrant`, `FileUploadAuthorization`, `FileAccessEvent` + 6 enums); **no
existing model is rewritten** — only back-relations are added to `Organization` and `Meeting`. The file **blob
bytes** live in the object store (filesystem-fallback in dev/tests, S3 in prod), **never** in Postgres.

**This feature OWNS files, the file object store, per-file grants, the per-version integrity hash, and file
retention/legal-hold enforcement (the first feature to introduce them).** Per the orchestrator's owned-capability
rule it **REPLACES the earlier-feature stubs** and **POPULATES the earlier-feature seams**: feature 006 (chat)
binds `FILE_LINK_PORT` to `UnavailableFileLinkAdapter` (returns `{renderable:true, accessible:false}` —
documented `chat/file-link.port.ts:9` "When 010 lands it REPLACES the binding") and calls `resolveAccess`
(`chat.service.ts:501`); this feature provides the **real `FilesFileLinkAdapter`** so a chat `fileRef` resolves
to **real, per-viewer access** (renderable always; accessible per the file's grants + scan + expiry + tenant —
**default-deny at the file owner**), in a dedicated wiring phase that **repoints the `ChatModule` binding** (the
`FileLinkPort` interface is consumed **unchanged**, `chat.service.ts` is **unchanged**), proven by a drop-in
contract test. And feature 009 (audit) reserved a **present-but-empty `fileAccess` section** in the session
evidence pack (`evidence-pack.service.ts:83` returns `fileAccess: []`) + a `file.*` taxonomy slot; this feature
emits the full set of `file.*` actions through the **unchanged** recorder (adding `FILE_ACTIONS` to the shared
catalog + the recorder's runtime `KNOWN_ACTIONS` allowlist) and **populates** the `fileAccess` section from this
feature's append-only `FileAccessEvent` rows for the session — **with no pack reshape** — proven by a population
test. The **consent** gate (012), the **retention value + legal-hold** value (014), the **plan-tier storage/size
quota** (015), the **production S3 adapter** (008's port shape), and the **real malware scanner**
(`MalwareScanPort`) are all consumed via ports / the existing interface with safe defaults and recorded under
**Deferred dependencies**.

**Build order within the feature is fixed by the plan's "Phase 2 — Task planning approach" + the tasks note**
("MVP = upload + download + role visibility + access logging; versioning, expiring links, and revocation = V1;
annotations/intake packets = V2"). The **MVP slice** ships first and is composed of **US1 (secure default-invisible
upload) → US6 (the malware-scan gate, default-deny security boundary) → US2 (default-deny role+per-user grants +
preview/download per capability + per-access audit) → US3 (grant + revocation incl. post-session +
in-flight-URL-stops-working) → US7 (the real `FileLinkPort` adapter replacing 006's stub) + the evidence-pack
`fileAccess` population** — with tenant isolation + attribution woven through every surface as it is built. The
**V1 slice** follows as **US4 (versioned uploads preserving history) → US5 (server-authoritative retention/expiry
deletion honoring legal hold) + the integrity-check-on-serve unreadable path + the admin file library + access-log
read**. Phase numbering therefore sequences **US1 → US6 → US2 → US3 → US7 → US4 → US5** (security-boundary order,
not raw story-number order — the malware gate and the upload spine must exist before access/grants compose on
them); the **evidence-pack population** + the **admin library** land in dedicated phases after the surfaces that
feed them.

## Format: `[ID] [P?] [Story?] Description with exact file path`

- **[P]**: parallelizable — different files, no dependency on an incomplete task
- **[Story]**: US1–US7 — present only on user-story phase tasks; Setup/Foundational/Owned-capability-wiring/Admin/
  Frontend-consolidation/Polish carry none (per the checklist format), except the consolidated frontend tasks
  which are tagged by the story whose surface they implement
- Ordering rule (binding, from the orchestrator + Articles XI/XIX): backend tasks → emit OpenAPI +
  regenerate `@repo/api-client` → frontend tasks. Each story phase that changes the contract repeats this
  sequence so stories stay independently deliverable. The signed **upload-PUT** and the signed **preview/download
  GET** are direct browser calls to **capability URLs** (presigned-style, like 008's media URL) — **not**
  generated-client calls (the Article XIX note in contracts/README.md), so they carry no client-regen step.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Add the feature's new environment scaffolding. **No new runtime dependency is introduced** —
`@nestjs/schedule`/`jose` (backend) are present from features 004/006/008; the signed upload/access URLs reuse
the existing `TokenService`/`jose` key, each version's `contentHash` is built-in `crypto`, the object store is a
new `FILE_OBJECT_STORAGE_PORT` with a **local filesystem-fallback** default (no live cloud), and the malware
scan is a new `MalwareScanPort` with a **pass-through stub** (no real scanner). No behavior changes here.

- [X] T001 [P] Add the feature-010 env vars to `apps/api/.env.example` with safe dev defaults documented per quickstart §2: `FILE_STORAGE_DIR=.files` (the filesystem-fallback object-store root for dev/tests, **gitignored**; the S3 adapter is the prod binding behind the same port, FR-003/SC-014), `FILE_ENC_KEY=<base64 32 bytes>` (the AES-256-GCM key for encrypt-at-rest, the same shape as `RECORDING_ENC_KEY`/`MFA_ENC_KEY`; dev has a default, required in prod), `FILE_UPLOAD_URL_TTL_SEC=300` (the signed **upload-target** URL lifetime — single-use + expiring; after expiry a fresh authorization is required, FR-002), `FILE_ACCESS_URL_TTL_SEC=300` (the signed **preview/download** URL lifetime, FR-012), `FILE_MAX_SIZE_BYTES=26214400` (the org-configurable max upload size ceiling — 25 MiB safe default; the plan-tier seam may bound it tighter, FR-004), `FILE_ALLOWED_MIME_TYPES='application/pdf,image/png,image/jpeg,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document'` (the org-configurable allow-list with a safe document/image default, FR-004), `FILE_RETENTION_DEFAULT_DAYS=30` (the safe-default expiry/retention window = `createdAt` + N days when 014 supplies none, FR-020), and `FILE_RETENTION_SWEEP_ENABLED=true` (mount the retention `@Cron` sweeper; tests set `false` and invoke `sweepDueFiles()` directly, Article X). All have safe defaults so dev/test work with none set, exactly as 006/008. Add `.files/` (the `FILE_STORAGE_DIR` default) to the repo `.gitignore` so **no file blob is ever committed** (SC-014)
- [X] T002 [P] Extend the Zod env loader in `apps/api/src/config/env.ts`: add to `envSchema` — `FILE_STORAGE_DIR` (`z.string().min(1).default('.files')`), `FILE_ENC_KEY` (the `base64Bytes(32, true)` helper used by `RECORDING_ENC_KEY` at line 183 — a dev default, required in prod), `FILE_UPLOAD_URL_TTL_SEC` (`z.coerce.number().int().min(30).default(300)`), `FILE_ACCESS_URL_TTL_SEC` (`z.coerce.number().int().min(30).default(300)`), `FILE_MAX_SIZE_BYTES` (`z.coerce.number().int().min(1).default(26214400)`), `FILE_ALLOWED_MIME_TYPES` (a `z.string()` transformed to a `readonly string[]` by splitting on `,` + trimming, with the safe document/image default — the boundary-validation rule, Article XVII), `FILE_RETENTION_DEFAULT_DAYS` (`z.coerce.number().int().min(0).default(30)`), and `FILE_RETENTION_SWEEP_ENABLED` (`z.enum(['true','false']).default('true').transform((v) => v === 'true')` — the exact `CHAT_RETENTION_SWEEP_ENABLED`/`RECORDING_RETENTION_SWEEP_ENABLED` pattern); add the matching `readonly` fields to the `ApiEnv` interface (`fileStorageDir: string; fileEncKey: Uint8Array; fileUploadUrlTtlSec: number; fileAccessUrlTtlSec: number; fileMaxSizeBytes: number; fileAllowedMimeTypes: readonly string[]; fileRetentionDefaultDays: number; fileRetentionSweepEnabled: boolean`) and the matching entries to the `loadApiEnv` mapping (decoding `fileEncKey` from base64 exactly as `recordingEncKey` at line 304), failing fast on malformed values. No new secret type is introduced

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: The additive Prisma schema + migration (timestamped **after** 009's `20260612030000_audit_hash_chain`
+ the append-only trigger tail), the tenant-model registration, the shared `FILE_ACTIONS` audit catalog + the
`file:read` RBAC permission, the error-code extensions, the typed file audit-event constructors + recorder
allowlist widening, the `FILE_OBJECT_STORAGE_PORT` (filesystem-fallback encrypt-at-rest default), the
`MalwareScanPort` (pass-through stub), the consent / retention-policy / plan-limits cross-feature ports with safe
defaults, the pure retention due-time + legal-hold predicate, and the **shared `FilesAccessAuthorizer`** (the
single source of truth for the default-deny access decision that the serve path, the list, the grant issuance,
**and** the chat-link adapter all consult). Per the plan's Structure Decision this blocks **every** user story —
no file behavior can be built until the schema, the audit catalog, the error codes, the storage + scan ports, the
deferred-dependency seams, and the shared authorizer exist.

**⚠️ CRITICAL**: No user-story work can begin until this phase is complete.

### Database layer (`packages/database`)

- [X] T003 Add the 6 new enums (`FileLifecycleState`, `FileScanStatus`, `FileAccessCapability`, `FileGrantSubjectType`, `FileAccessEventType`, `FileDeletionReason`) and 5 new models (`File`, `FileVersion`, `FileAccessGrant`, `FileUploadAuthorization`, `FileAccessEvent`) to `packages/database/prisma/schema.prisma` in a clearly-headed "Feature 010 — files & document workflow" block, **exactly per [data-model.md](./data-model.md)** — including every field and the precise scoping: `File` (`organizationId`/`meetingId`; the owner attribution columns reusing the **001 `AuditActorType`** enum — `ownerActorType`/`ownerAccountId`/`ownerGuestId`; `displayName`/`declaredType`; `lifecycleState FileLifecycleState @default(PENDING_UPLOAD)`; `currentVersionId String?` — the **soft pointer**, NOT an FK, the 004 `MediaSession.activeRecordingId` choice; the lifecycle fields `expiresAt?`/`retentionPolicyApplied?`/`retentionDueAt?`/`legalHold Boolean @default(false)`/`deletedAt?`/`deletionReason FileDeletionReason?`; `consentGateOutcome?`; `createdAt`/`updatedAt`/`correlationId`), `FileVersion` (`organizationId`/`fileId`; `versionSequence Int`; the created-by attribution columns; `declaredType`/`sizeBytes?`; the storage-reference fields `storageBackend?`/`storageKey?` — **cleared on retention deletion**; the tamper-evidence fields `contentHash?`/`integrityVerifiedAt?`/`integrityMismatch Boolean @default(false)`; the malware-scan fields `scanStatus FileScanStatus @default(PENDING)`/`scanCompletedAt?`/`scanBackend?`; `createdAt`/`correlationId`), `FileAccessGrant` (`organizationId`/`fileId`; `subjectType FileGrantSubjectType`/`subjectRole?`/`subjectAccountId?`/`subjectGuestId?`; `capability FileAccessCapability`; the grantor attribution columns; `grantedAt`/`revokedAt?`/`revokedByAccountId?`; `createdAt`/`correlationId`), `FileUploadAuthorization` (`organizationId`/`meetingId`/`fileId`/`versionSequence`; the requested-by attribution columns; `declaredType`/`declaredSize?`; `tokenHash String @unique` — **only the token HASH is stored**, the 002 join-link rule; `issuedAt`/`expiresAt`/`consumed Boolean @default(false)`/`consumedAt?`; `createdAt`/`correlationId`), and `FileAccessEvent` (`organizationId`/`fileId`/`fileVersionId?`/`meetingId`; `eventType FileAccessEventType`; the actor columns `actorType`/`actorAccountId?`/`actorGuestId?`/`actorRole?`; `capability?`/`reason?`/`versionSequence?`; `createdAt`/`correlationId`); every `@@index` named in data-model.md (notably `File @@index([organizationId, meetingId, createdAt(sort: Desc)])` for the meeting list + admin library, `@@index([organizationId, lifecycleState])`, `@@index([lifecycleState, retentionDueAt])` + `@@index([lifecycleState, expiresAt])` for the retention sweeper's due-row claim; `FileVersion @@unique([fileId, versionSequence])` + `@@index([organizationId, fileId, versionSequence(sort: Desc)])` + `@@index([scanStatus])`; `FileAccessGrant @@unique([fileId, subjectType, subjectRole, subjectAccountId, subjectGuestId, capability])` + `@@index([organizationId, fileId])` + `@@index([organizationId, subjectAccountId])`; `FileUploadAuthorization @@index([organizationId, meetingId, issuedAt(sort: Desc)])` + `@@index([expiresAt])`; `FileAccessEvent @@index([organizationId, fileId, createdAt])` + `@@index([organizationId, meetingId, createdAt])`); and `onDelete: Cascade` on the `meeting`/`file` relations. Additive only (no feature-001…009 model is altered in this task)
- [X] T004 Add the **back-relation fields only** (no scalar columns) to the existing `Organization` and `Meeting` models in `packages/database/prisma/schema.prisma` per data-model.md "Back-relations": on `Organization` — `files File[]`, `fileVersions FileVersion[]`, `fileAccessGrants FileAccessGrant[]`, `fileUploadAuthorizations FileUploadAuthorization[]`, `fileAccessEvents FileAccessEvent[]`; on `Meeting` — `files File[]`. No existing column changes type or nullability (Article XVI additive migration) (depends on T003)
- [X] T005 Create and apply the migration: `pnpm --filter @repo/database migrate:dev -- --name files` (filed with a **2026-06-12** timestamp prefix **`20260612040000_files`** so it sorts **after** 009's `20260612030000_audit_hash_chain` — see the **build-order constraint** below), then regenerate the client (`postinstall` / `pnpm --filter @repo/database db:generate`); **append the append-only trigger tail** to the generated `migration.sql` (the identity/lobby/009 precedent): `BEFORE UPDATE OR DELETE` triggers that `RAISE EXCEPTION` on `FileAccessEvent` (the access trail is immutable evidence) and a guard so a `FileVersion.contentHash`/`storageKey` **cannot be re-written once set** (the integrity proof is immutable — **except** the specific ACTIVE→deleted transition where the retention sweep may NULL `storageKey`, mirroring 008's `Recording` integrity-field immutability), and note the trigger block in `packages/database/prisma/migrations-extra/append_only.sql` (the 009 precedent). **Build-order constraint (Article XVI):** the migration timestamp prefix MUST sort **after** `20260612030000_audit_hash_chain` because `File` FKs `Meeting` (002) + `Organization` (001) and the version/grant/event rows reuse the `AuditActorType` enum (001) — otherwise a fresh `prisma migrate deploy` fails with `relation "Meeting" does not exist`. Verify with a **fresh-DB** `prisma migrate deploy` of all migrations in order (against a clean DB), not just `migrate status` against the dev DB (depends on T004)
- [X] T006 Register the 5 new models in `TENANT_OWNED_MODELS` in `packages/database/src/tenant.ts` (`File`, `FileVersion`, `FileAccessGrant`, `FileUploadAuthorization`, `FileAccessEvent`) under a "Feature 010 — files & document workflow (Article VII)" comment, and re-export the new model types + enums from `packages/database/src/index.ts` under a matching "Feature 010 — files & document workflow" block (`FileLifecycleState`, `FileScanStatus`, `FileAccessCapability`, `FileGrantSubjectType`, `FileAccessEventType`, `FileDeletionReason`; `type File`, `type FileVersion`, `type FileAccessGrant`, `type FileUploadAuthorization`, `type FileAccessEvent`) per data-model.md "Tenant scoping" (Article VII — the admin staff read goes through the request-scoped tenant client that is forcibly org-scoped; the public token-verified host/participant + access surfaces use the `org`-claim-scoped **raw** client, the 004/006/008 split) (depends on T005)
- [X] T007 [P] Extend the tenant-extension unit tests in `packages/database/src/tenant.test.ts`: assert `organizationId` is injected on reads/writes for `file`, `fileVersion`, `fileAccessGrant`, `fileUploadAuthorization`, and `fileAccessEvent`, and that addressing another org throws `TenantIsolationError` (mirrors the 001–009 coverage) (depends on T006)

### Shared package (`packages/shared`)

- [X] T008 [P] Extend `packages/shared/src/audit.ts`: add a `FILE_ACTIONS` const-array export (with a header comment mirroring the `RECORDING_ACTIONS` block at lines 261–280 documenting the SYSTEM/denial/access-always-audited semantics) containing exactly the file actions from contracts/README.md "Audit linkage" + data-model.md `FileAccessEventType`: `file.uploaded`, `file.version_added`, `file.viewed`, `file.downloaded`, `file.access_granted`, `file.access_revoked`, `file.quarantined`, `file.expired`, `file.deleted`, `file.access_denied`, `file.integrity_mismatch`, `file.upload_rejected`; add the derived `FileAction` type (`(typeof FILE_ACTIONS)[number]`), and **widen the shared `AuditEventInput.action` field union** (currently includes `…| RecordingAction`) to include `FileAction` so the typed file constructors (T014) type-check against the port. NOTE: a **list** of permitted files and the admin **library/access-log reads are NOT audit actions** (a self-listing / a read is not trust-relevant — the 004/006/008 convention), so there is deliberately **no** `file.read`/`file.listed` entry. Compile-time type only — the API recorder's runtime allowlist is widened separately in T015
- [X] T009 Re-export the `FILE_ACTIONS` / `FileAction` additions from `packages/shared/src/index.ts` if not surfaced wholesale (confirm they surface from the barrel, alongside the already-exported `RECORDING_ACTIONS`/`CHAT_ACTIONS`/`PERMISSIONS`/`ROLE_PERMISSIONS`); **and add the `file:read` permission to the RBAC catalog** in `packages/shared/src/rbac.ts` — append `'file:read'` to the `PERMISSIONS` const-array (the read-permission shape mirroring the existing `recording:read`/`chat:export` entries at lines 63–65) and grant it in `ROLE_PERMISSIONS` to the **Owner, Admin, and Read-only Auditor** roles (the admin file-library/access-log read; auditor read-only per Article VI — the 006/008 precedent), confirming it surfaces from the barrel and is **absent** from `MUTATING_PERMISSIONS`/`PRIVILEGED_PERMISSIONS` (the AUDITOR read-only invariant holds); then confirm `pnpm --filter @repo/shared typecheck` stays green (depends on T008). This is the single place `file:read` is defined — the admin controller (T061) consumes it, it is not created ad-hoc downstream
- [X] T010 [P] Extend `packages/shared/src/index.test.ts` (the `FILE_ACTIONS` sibling of the `RECORDING_ACTIONS (feature 008, T010)` block at line 163): assert `FILE_ACTIONS` contains exactly the 12 expected action strings + has no duplicates, that `FileAction` is assignable into the shared `AuditEventInput.action` union (the compile-time-surface guard, mirroring the 004–008 coverage), that `file.read`/`file.listed` are **deliberately absent** (a list / a library or access-log read is not audited), and that the SYSTEM/denial actions (`file.expired`, `file.deleted`, `file.quarantined`, `file.access_denied`, `file.integrity_mismatch`, `file.upload_rejected`) and the access actions (`file.viewed`, `file.downloaded`) are present; **and extend the RBAC test** (`packages/shared/src/rbac.test.ts`, the `recording:read` block at lines 305–320) to assert `file:read` is in `PERMISSIONS`, is granted to Owner/Admin/Auditor but **not** to Participant/Assistant (the default-deny read shape), and is absent from `MUTATING_PERMISSIONS`/`PRIVILEGED_PERMISSIONS` (depends on T009)

### API foundation — error codes, audit constructors, storage + scan ports (`apps/api`)

- [X] T011 [P] Extend the error-code catalog in `apps/api/src/common/error-codes.ts` (`ERROR_CODES`) with the new codes from [contracts/errors.md](./contracts/errors.md) with their bound HTTP statuses: `FILE_NOT_PERMITTED` (403), `FILE_SCAN_PENDING` (403), `FILE_QUARANTINED` (403), `FILE_ACCESS_TOKEN_INVALID` (403), `UPLOAD_TOKEN_INVALID` (403), `FILE_EXPIRED` (409), `UPLOAD_AUTHORIZATION_EXPIRED` (409), `UPLOAD_AUTHORIZATION_CONSUMED` (409), `FILE_TYPE_NOT_ALLOWED` (422), `FILE_TOO_LARGE` (422), `FILE_UNREADABLE` (422), `INVALID_GRANT_SUBJECT` (422); the reused `NOT_FOUND` (404) keeps its existing meaning (a cross-org resource is `404` — never a `403` that leaks existence) and is **not** redefined; the existing global exception filter envelope (`{ statusCode, code, message, correlationId, details }`) is reused unchanged
- [X] T012 [P] Create `apps/api/src/files/file-object-storage.port.ts` (mirrors `apps/api/src/recording/object-storage.port.ts` exactly): the `FileObjectStoragePort` interface (`put({ key, bytes }): Promise<{ backend: string; sizeBytes: number }>`, `get({ key }): Promise<Uint8Array | null>`, `delete({ key }): Promise<void>` — the blob-bytes seam, C2) + `FILE_OBJECT_STORAGE_PORT` symbol + the default `FilesystemObjectStorageAdapter` that writes **AES-256-GCM encrypted** bytes (using `FILE_ENC_KEY`, the `RECORDING_ENC_KEY` crypto shape — `crypto.createCipheriv('aes-256-gcm', …)` with a random IV + the auth tag persisted alongside) under `FILE_STORAGE_DIR` at the **org-namespaced** key path `org/<organizationId>/file/<fileId>/v<versionSequence>`; `get` decrypts; `delete` removes the file (**idempotent** — a missing file is a no-op, the retention exactly-once rule). The on-disk file is **never plaintext** (encrypt-at-rest, FR-003/SC-001); the S3-compatible (AWS Mumbai) adapter is the production binding behind the **same** port, **not built tonight**. Document `backend: 'filesystem'` (`'s3'` for the prod binding). Validate the result at the port boundary before use (Article XVII)
- [X] T013 [P] Create `apps/api/src/files/malware-scan.port.ts`: the `MalwareScanPort` interface (`scan({ key, fileId, versionId, organizationId }): Promise<{ status: 'PASSED' | 'FAILED'; backend: string }>` — the scan-a-version seam, C1) + `MALWARE_SCAN_PORT` symbol + the default `PassThroughMalwareScanAdapter` that reports **`PASSED`** in dev/tests (`backend: 'stub'`). **The gate behavior (no access until clean; quarantine on FAIL) lives in the access authorizer (T017) + the finalize/scan transition (T031), NOT in the adapter** — so it is identical regardless of backend (FR-006/SC-003). The production scanner binds behind the **same** port; the gate is unchanged. A **test stub** flipping `PENDING`/`FAILED` is supplied in the harness (T020) to exercise the three gate paths. Validate the result at the port boundary before use (Article XVII)
- [X] T014 [P] Create typed file audit-event constructors in new file `apps/api/src/audit/file-events.ts` mirroring `apps/api/src/audit/recording-events.ts` / `chat-events.ts`: one constructor per `FILE_ACTIONS` entry — `file.uploaded` (actor uploader, target file, `newValue:{ fileId, versionSequence, declaredType }`), `file.version_added` (actor uploader, target file, `newValue:{ versionSequence }`), `file.viewed` / `file.downloaded` (actor caller, target file, `newValue:{ versionSequence, capability }` — so the record shows **which version**, US4-AS5), `file.access_granted` (actor grantor, target file, `newValue:{ subjectType, subjectRole|subjectAccountId|subjectGuestId, capability }`), `file.access_revoked` (actor revoker, target file, `newValue:{ grantId, subject, capability }`), `file.quarantined` (actor SYSTEM/uploader, target file, `newValue:{ versionSequence }` — a version's scan FAILED), `file.expired` / `file.deleted` (actor **SYSTEM**, target file, `newValue:{ deletionReason }`), `file.access_denied` (actor caller, target file, `newValue:{ reason }` not_permitted|scan_pending|quarantined|expired|revoked|cross_tenant), `file.integrity_mismatch` (actor caller/SYSTEM, target file, `newValue:{ versionSequence }`), `file.upload_rejected` (actor uploader, target meeting/file, `newValue:{ reason }` type_not_allowed|too_large); each structurally excludes tokens/secrets and stores **no file content** and **no signed-URL/storage-credential** (only ids, capability, versionSequence, reason, deletionReason — FR-027); all emit through the existing `AuditRecorder` port (the live 009 hash-chained store) (depends on T008)
- [X] T015 Extend the runtime known-actions allowlist in `apps/api/src/audit/audit-recorder.service.ts`: the recorder builds `KNOWN_ACTIONS` from the identity + meeting + lobby + media + screen-share + chat + breakout + recording action arrays (line 22) and throws `Unknown audit action` for anything absent. Add `...FILE_ACTIONS` (importing from `@repo/shared`, alongside `...RECORDING_ACTIONS` at line 30) so file events pass the allowlist at runtime. WITHOUT this, every `file.*` emission throws at runtime and all backend file tests fail. The `scrub()` PII/secret backstop is unchanged. (depends on T008; must land in Foundational before any user-story backend phase emits a file audit event)

### Cross-feature ports + retention predicate + the shared access authorizer (Deferred dependencies — plan)

- [X] T016 [P] Create the three consumed-seam ports under `apps/api/src/files/`, each with its safe-default adapter (the 008 port-with-safe-default pattern), per the plan's **Deferred dependencies** table: **(1)** `consent-gate.port.ts` — `ConsentGatePort` (`evaluateForFileExchange({ meetingId, fileId }): Promise<{ outcome: 'ALLOWED' | 'BLOCKED' }>`, the 012 seam) + `CONSENT_GATE_PORT` symbol + `PermissiveConsentGateAdapter` returning `{ outcome: 'ALLOWED' }` (the safe default — the file workflow is not blocked before 012 lands; this feature consults it where a workflow requires consent before exchange and honors a `BLOCKED` verdict, recording the outcome in `File.consentGateOutcome`); **(2)** `file-plan-limits.port.ts` — `FilePlanLimitsPort` (`limitsFor(organizationId): Promise<{ allowedMimeTypes: readonly string[]; maxSizeBytes: number }>`, the 015 seam) + `FILE_PLAN_LIMITS_PORT` symbol + `DefaultFilePlanLimitsAdapter` returning the **org-configured allow-list + max size** from env (`FILE_ALLOWED_MIME_TYPES`/`FILE_MAX_SIZE_BYTES`); the effective ceiling is the **min** of the org limit and the plan limit (the default returns "no tighter limit"). Document: 012/015 REPLACE the bindings without an interface change
- [X] T017 [P] Create `apps/api/src/files/file-retention-policy.port.ts` (mirrors `apps/api/src/recording/recording-retention-policy.port.ts` exactly): the `FileRetentionPolicyPort` interface (`policyFor(fileId: string): Promise<{ retainUntil: Date | null; legalHold: boolean }>` — the 008 contract, renamed for files) + `FILE_RETENTION_POLICY_PORT` symbol + the default `DefaultFileRetentionPolicyAdapter` returning `{ retainUntil: createdAt + FILE_RETENTION_DEFAULT_DAYS, legalHold: false }` (the safe **expiry default**, FR-020); PLUS the **pure** predicate helpers (no side effects, the rule the sweeper enforces, Article X, mirroring 008's `computeRecordingRetentionDueAt`/`isRecordingRetentionDue`): `computeFileRetentionDueAt({ createdAt, expiresAt, retainUntil }): Date | null` (the earliest of the file's own `expiresAt` and the policy `retainUntil`, the safe default when both null) and `isFileRetentionDue(file, now): boolean` (= `file.lifecycleState === 'ACTIVE' && !file.legalHold && file.retentionDueAt !== null && file.retentionDueAt <= now`). **014 REPLACES the binding** without an interface change (FR-020/FR-022)
- [X] T018 [P] Create the **shared `FilesAccessAuthorizer`** in `apps/api/src/files/files-access.authorizer.ts` (the single source of truth for the default-deny access decision, R-B — the serve path, the list, the grant-bounded URL issuance, **and** the chat-link adapter ALL consult it so there is one rule, never a duplicated check): a pure-ish `authorize({ file, version, subject, capability }): { allow: boolean; denyReason: 'not_permitted' | 'scan_pending' | 'quarantined' | 'expired' | 'cross_tenant' | null }` implementing data-model.md's **access-decision rule** — ALLOW iff the file is `ACTIVE` (not PENDING_UPLOAD/QUARANTINED/EXPIRED_DELETED) AND the requested (or current) version's `scanStatus === 'PASSED'` AND the file is not past `expiresAt`/`retentionDueAt` AND the subject is in the file's organization AND there exists a **non-revoked** grant on the file that is (a) a `USER` grant for the subject OR (b) a `ROLE` grant whose role the subject holds on the file's meeting — with `capability >= C` (DOWNLOAD ⊇ VIEW); anything ambiguous ⇒ `{ allow: false }` with the specific `denyReason` (the caller records `file.access_denied`). A separate helper resolves a `ROLE` grant against the subject's **active** meeting membership/role so a **departed member's** per-user grant or a lapsed role stops conferring access (FR-030). **No HTTP, no token** — the authorizer takes already-loaded rows; the controllers/serve/adapter do the loading + the audit. Mirrors no single 008 file but consolidates the 008 `authorizeAccess` logic into a reusable unit
- [X] T019 [P] Unit test `apps/api/src/files/file-retention-policy.port.spec.ts` (PURE, no HTTP/storage/DB — the 008 `recording-retention-policy.port.spec.ts` pattern): assert `computeFileRetentionDueAt` returns the **earliest** of `expiresAt`/`retainUntil` (and the safe default when both null) and `isFileRetentionDue` is true **only** when `lifecycleState === 'ACTIVE'` AND `retentionDueAt` is set + in the past AND `legalHold` is false (false for PENDING_UPLOAD/QUARANTINED/EXPIRED_DELETED, false while held, false when `retentionDueAt` is null or future); and assert the `DefaultFileRetentionPolicyAdapter` picks the `createdAt + FILE_RETENTION_DEFAULT_DAYS` window and `legalHold:false` (depends on T017)
- [X] T020 [P] Unit test `apps/api/src/files/files-access.authorizer.spec.ts` (PURE, no HTTP/storage/DB — the shared decision is the security spine and must be unit-pinned): assert `authorize` ALLOWs only for a file ACTIVE + version PASSED + not expired + same org + a non-revoked grant ≥ capability; assert each deny path returns the correct `denyReason` — **scan_pending** (version PENDING, even with a DOWNLOAD grant — the gate beats the grant), **quarantined** (version FAILED — overrides any grant), **expired** (past `expiresAt`/`retentionDueAt`), **not_permitted** (no grant / a VIEW-only grant asked for DOWNLOAD / a revoked grant / a ROLE grant the subject does not hold / a **departed-member** USER grant), **cross_tenant** (subject's org ≠ the file's org); assert DOWNLOAD ⊇ VIEW (a DOWNLOAD grant satisfies a VIEW request) and a VIEW grant does **not** satisfy a DOWNLOAD request (capability granularity, FR-010/FR-016). **Also create the harness file `apps/api/test/files-helpers.ts`** here (the 008 `media-helpers.ts` analogue): a `FilesystemObjectStorageAdapter` pointed at a temp dir, a **driveable `MalwareScanPort` test stub** (a `setNextResult('PENDING'|'PASSED'|'FAILED')` knob + a "leave PENDING" mode so the gate's three paths run deterministically), and helpers to authorize an upload + PUT bytes + finalize a file to a target scan state — consumed by every US integration spec (depends on T018, T012, T013)

**Checkpoint**: Schema migrated (after 009) + tenant-scoped, the shared `FILE_ACTIONS` catalog + the `file:read`
RBAC permission + the file audit constructors + the runtime recorder allowlist widened (T015), error codes added,
the `FILE_OBJECT_STORAGE_PORT` filesystem-fallback encrypt-at-rest default (T012) + the `MalwareScanPort`
pass-through stub (T013), the consent/retention/plan-limits ports with safe defaults, the pure retention
predicate + unit test (T017/T019), and the shared `FilesAccessAuthorizer` + its unit test + the test harness
(T018/T020) — user-story phases can begin.

---

## Phase 3: User Story 1 — A host securely uploads a meeting document, default-invisible until shared (Priority: P1) 🎯 MVP (the secure-upload spine, sequenced first)

**Goal**: An authorized member (host/assistant/admin) attaches a document to a meeting — **before** or **during**
the session — through a **signed, scoped, single-use, expiring** upload authorization into **encrypt-at-rest**
storage; the file is **linked to the meeting**, **scoped to the organization**, and **default-invisible** to
participants/clients (no grant ⇒ cannot list/preview/download/discover). The upload records the file's metadata
(owner, name, declared type, size, version 1) and is **audited** (`file.uploaded`). The type allow-list + the
max-size ceiling are enforced **at authorize and re-validated at the PUT/finalize**, rejecting a disallowed
upload with nothing stored.

**Independent Test** (spec US1): as an authorized member, `POST /session/:meetingId/files/authorize` → a
**signed, scoped, single-use, expiring** upload target is issued (bound to that org/meeting); PUT the bytes →
they are stored **encrypted at rest** (the on-disk bytes are not the plaintext) + the version's `contentHash` is
computed; `POST …/finalize` → the file is **linked to the meeting**, **org-scoped**, metadata recorded (owner/
name/type/size/version 1), `file.uploaded` recorded; a participant/client with **no grant cannot list/preview/
download** it (default-deny); a second organization sees **nothing**; an **expired** authorization PUT/finalize
is refused; a **disallowed type** or **oversize** upload is rejected with nothing stored.

**Why first** (plan Phase 2 sequence + tasks note "upload = MVP"): secure, meeting-linked, default-invisible
upload is the foundation every other capability (gate, preview, grant, version, audit, lifecycle) composes on —
and the constitutional baseline (Article I security-by-default; Article VI/cross-cutting default-deny). A leaked
default-visible upload is exactly the harm the product exists to prevent. **CRITICAL PATH (the secure
default-invisible upload + the type/size rejection + the expiring single-use authorization (a)).**

### Tests for User Story 1 (write FIRST — must fail before implementation)

- [X] T021 [P] [US1] Integration test `apps/api/test/us1-files-upload.spec.ts` (CRITICAL PATH, SC-001/SC-014, FR-001/FR-002/FR-003/FR-005) — **US1-AS1 (signed scoped expiring authorization)**: an authorized member `POST /session/:meetingId/files/authorize { sessionToken, displayName, declaredType, declaredSize }` → 200 `UploadAuthorizationDto` (`fileId`, `versionSequence:1`, `uploadUrl` = `/files/{fileId}/upload?token=…`, `expiresAt` = now + `FILE_UPLOAD_URL_TTL_SEC`); a `File` (PENDING_UPLOAD) + a `FileUploadAuthorization` row persisted storing **only the token HASH** (the raw token is never stored); **US1-AS2 (store + finalize + metadata)**: `PUT /files/:fileId/upload?token=<signed>` (raw bytes) → 200 `UploadResultDto` (`sizeBytes`, `contentHash`), the bytes are stored via the filesystem-fallback `FileObjectStoragePort` (the on-disk file is **encrypted**, asserted **not** equal to the plaintext bytes, SC-014), the version's `contentHash` = `sha256(plaintext)`; then `POST /session/:meetingId/files/:fileId/finalize { sessionToken, uploadAuthorizationId }` → 200 `<orgFile>` (the file is **ACTIVE** once the scan stub resolves PASSED — wired in US6; at MVP the stub default PASSED proceeds), the `File` carries `meetingId`/`organizationId`/`ownerActorType`/`displayName`/`declaredType` + `currentVersionId` → version 1 with `sizeBytes`; `file.uploaded` (version 1) **recorded** (actor uploader, target file/meeting, correlation) + a `FileAccessEvent` (`UPLOADED`); **US1-AS3 (default-invisible)**: a participant/client **without a grant** `GET /session/:meetingId/files?token=<their session>` → the file is **absent** from the list, and a `POST /files/:fileId/access` / a direct content GET attempt → 403 `FILE_NOT_PERMITTED` + `file.access_denied` (they cannot list/preview/download/**discover** it); **US1-AS6 (pre- and in-meeting)**: an upload **before** the session starts and another **during** a live session both complete and are governed identically; **idempotency (Article XII)**: a re-`finalize` of the same `uploadAuthorizationId` is a safe no-op returning the already-created version (no duplicate)
- [X] T022 [P] [US1] Integration test `apps/api/test/us1-files-upload-rejection.spec.ts` (CRITICAL PATH, SC-002, FR-004; the upload-authorization-expiry edge) — **type/size rejection**: `POST …/authorize` with a `declaredType` **not in** the org allow-list → 422 `FILE_TYPE_NOT_ALLOWED`, **nothing stored** (no `File` becomes ACTIVE / no blob), `file.upload_rejected` (reason `type_not_allowed`) recorded; `POST …/authorize` with a `declaredSize` **exceeding** the org/plan ceiling → 422 `FILE_TOO_LARGE`, nothing stored, `file.upload_rejected` (reason `too_large`) recorded; a `PUT …/upload` whose **actual** stored size exceeds the ceiling → 422 `FILE_TOO_LARGE` (re-validated at the PUT, not just the declared size); **upload-authorization expiry**: a `PUT …/upload?token=<expired>` (advance past `FILE_UPLOAD_URL_TTL_SEC`) → 409 `UPLOAD_AUTHORIZATION_EXPIRED` (no stale write credential lingers; the partial blob never becomes an accessible file), and a subsequent `finalize` of the expired authorization → 409 `UPLOAD_AUTHORIZATION_EXPIRED`; **single-use**: a second `PUT …/upload` on an already-consumed authorization → 409 `UPLOAD_AUTHORIZATION_CONSUMED`; **forged/cross-org token**: a `PUT …/upload?token=<forged|cross-org>` → 403 `UPLOAD_TOKEN_INVALID`; conforming allowed-type/size uploads succeed (the positive control)

### Backend implementation for User Story 1

- [X] T023 [P] [US1] Create the upload DTOs in `apps/api/src/files/dto/files.dto.ts`: the wire enums (`FileLifecycleStateDto` = `'PENDING_UPLOAD'|'ACTIVE'|'QUARANTINED'|'EXPIRED_DELETED'`, `FileScanStatusDto` = `'PENDING'|'PASSED'|'FAILED'`, `FileAccessCapabilityDto` = `'VIEW'|'DOWNLOAD'`), `AuthorizeUploadDto` (`sessionToken`/`displayName`/`declaredType` — `@IsString @IsNotEmpty`; `declaredSize` — `@IsInt @Min(1)`), `UploadAuthorizationDto` (`fileId`/`versionSequence`/`uploadUrl`/`expiresAt`), `UploadResultDto` (`fileId`/`versionId`/`sizeBytes`/`contentHash`), `FinalizeUploadDto` (`sessionToken`/`uploadAuthorizationId`), and the `<orgFile>` projection `OrgFileDto` (`id`/`meetingId`/`displayName`/`declaredType`/`lifecycleState`/`currentVersion {id, versionSequence, sizeBytes, scanStatus, createdAt}`/`expiresAt`/`createdAt`) per [contracts/files-upload.md](./contracts/files-upload.md) — with **explicit `@ApiProperty({ type })`** on every property (repo gotcha — tsx/esbuild emit no decorator metadata); the global ValidationPipe (whitelist + forbidNonWhitelisted) rejects unknown fields. (The list/access/grant/library DTOs are added in US2/US3/the admin phase in the same file or a sibling)
- [X] T024 [P] [US1] Create `apps/api/src/files/files.mappers.ts` (the single DTO projection point for file / version / grant / access-event / library views): `toOrgFileDto(file, currentVersion)` → `OrgFileDto`, `toUploadAuthorizationDto(file, auth, uploadUrl)` → `UploadAuthorizationDto`, `toUploadResultDto(version)` → `UploadResultDto` — the only place file rows become DTOs so no handler hand-rolls a shape; **never** projects a token / storage credential / file content (depends on T023)
- [X] T025 [US1] Create `apps/api/src/files/files.service.ts` (upload-authorize + upload-finalize + the shared principal/session resolution + type/size enforcement + audit + append-only `FileAccessEvent`): `resolvePrincipal(sessionToken, meetingId)` — verify the `guest_session`/`meeting_host` token in-handler via `TokenService`, resolve identity + role + `resolvedIdentityKey` + the host signal exactly as the 008 recording service does (the 004/006/008 token-in-handler pattern), scoping every query by the token's `org` claim via the **raw `PrismaClient`** (never `TenantPrismaService`); `requireUploader(principal, meeting)` — the default-deny gate (host/assistant/admin role, else throw the path that records `file.access_denied` + returns 403 `FILE_NOT_PERMITTED`, FR-001/FR-014); `authorizeUpload({ sessionToken, meetingId, displayName, declaredType, declaredSize })` — `requireUploader`, require the meeting in the caller's org (else 404 `NOT_FOUND`), **consult the `FilePlanLimitsPort`** + the org allow-list/size ceiling and **reject** a disallowed type (422 `FILE_TYPE_NOT_ALLOWED`) / oversize (422 `FILE_TOO_LARGE`) recording `file.upload_rejected` (nothing stored, FR-004), **consult the `ConsentGatePort`** where the workflow requires consent (a `BLOCKED` verdict blocks the exchange + records the outcome in `File.consentGateOutcome`; the permissive default `ALLOWED` proceeds), create the pending `File` (PENDING_UPLOAD) + version-1 row + a `FileUploadAuthorization` (storing **only** the `sha256` token hash), **mint a signed single-use expiring upload token** via the existing `TokenService`/`jose` key (claims `fileId`/`uploadAuthorizationId`/`organizationId`/`cap:'upload'`/`exp`= now + `FILE_UPLOAD_URL_TTL_SEC`/`jti`), return `UploadAuthorizationDto` (the `/files/:fileId/upload?token=…` url); a `versions/authorize` variant for a new version (US4); `finalizeUpload({ sessionToken, meetingId, fileId, uploadAuthorizationId })` — `requireUploader`, **idempotently** consume the authorization (guarded `updateMany` `consumed:false→true`; a re-finalize of a consumed authorization is a safe no-op returning the already-created version, Article XII), 409 `UPLOAD_AUTHORIZATION_EXPIRED` if expired, mark the version `scanStatus=PENDING` + **kick off the `MalwareScanPort`** (the scan transition + the ACTIVE/QUARANTINED flip is hardened in US6's T031), record `file.uploaded`/`file.version_added` + a `FileAccessEvent` (`UPLOADED`/`VERSION_ADDED`), return the `<orgFile>`. Raw `PrismaClient` org-claim scoping throughout (depends on T012, T013, T016, T017, T023, T024, T014)
- [X] T026 [US1] Create `apps/api/src/files/files-access.service.ts` **upload-target serve half** (the signed PUT; the preview/download half is added in US2's T036): `storeUpload({ fileId, token, bytes })` — **re-verify the signed upload token server-side** (signature via the existing key; claims `fileId` matches the path, `organizationId`, `cap:'upload'`, `exp` not elapsed; the `FileUploadAuthorization` is **unconsumed + unexpired**) → a forged/cross-org token 403 `UPLOAD_TOKEN_INVALID`, an expired authorization 409 `UPLOAD_AUTHORIZATION_EXPIRED`, an already-consumed authorization 409 `UPLOAD_AUTHORIZATION_CONSUMED`; re-validate the **actual** byte size against the ceiling (422 `FILE_TOO_LARGE`); **`FileObjectStoragePort.put`** the bytes at the org-namespaced key (encrypt-at-rest), **compute the `contentHash`** = `crypto.createHash('sha256')` over the **plaintext** bytes, stamp `storageBackend`/`storageKey`/`sizeBytes`/`contentHash` on the version; the file stays PENDING_UPLOAD (not yet openable) until finalize. Raw `PrismaClient` org-claim scoping (depends on T012, T025)
- [X] T027 [US1] Create the public files controller `apps/api/src/files/files.controller.ts` (PUBLIC, token-verified in-handler) per contracts/files-upload.md + contracts/files-access.md — at MVP US1 it exposes `POST /session/:meetingId/files/authorize` (`AuthorizeUploadDto`; 200 `UploadAuthorizationDto`; 403 `FILE_NOT_PERMITTED`; 422 `FILE_TYPE_NOT_ALLOWED`/`FILE_TOO_LARGE`; 404 `NOT_FOUND`), `POST /session/:meetingId/files/:fileId/versions/authorize` (the new-version variant — US4 hardens the body, the route ships here), and `POST /session/:meetingId/files/:fileId/finalize` (`FinalizeUploadDto`; 200 `OrgFileDto`; 403 `FILE_NOT_PERMITTED`; 409 `UPLOAD_AUTHORIZATION_EXPIRED`; 404 `NOT_FOUND`); and create `apps/api/src/files/files-access.controller.ts` (PUBLIC) exposing `PUT /files/:fileId/upload?token=<signed>` (raw `application/octet-stream` body; 200 `UploadResultDto`; 403 `UPLOAD_TOKEN_INVALID`; 409 `UPLOAD_AUTHORIZATION_EXPIRED`/`UPLOAD_AUTHORIZATION_CONSUMED`; 422 `FILE_TOO_LARGE`) — the signed PUT verifies the **upload capability token** in `?token=`, NOT the session token. All session-scoped routes verify the session token in-handler, never `@OrgScoped` (the 004/006/008 pattern). The preview/download serve GET + list + grants are added to these controllers in US2/US3 (depends on T025, T026)
- [X] T028 [US1] Create the new `apps/api/src/files/files.module.ts` (a 008 **sibling** module — NOT an extension of `ChatModule`/`RecordingModule`): register `FilesController` + `FilesAccessController` + `FilesService` + `FilesAccessService` + `FilesMappers` + the `FilesAccessAuthorizer` + the ports `FILE_OBJECT_STORAGE_PORT`→`FilesystemObjectStorageAdapter`, `MALWARE_SCAN_PORT`→`PassThroughMalwareScanAdapter`, `CONSENT_GATE_PORT`→`PermissiveConsentGateAdapter`, `FILE_RETENTION_POLICY_PORT`→`DefaultFileRetentionPolicyAdapter`, `FILE_PLAN_LIMITS_PORT`→`DefaultFilePlanLimitsAdapter`; `imports: [AuthModule, RbacModule, AuditModule]` so it injects the `TokenService` + the shared `AuditRecorder`. Register `FilesModule` in `apps/api/src/app.module.ts` (after `RecordingModule`). (The grants controller/service, the admin controller/service, the retention sweeper, and the `FilesFileLinkAdapter` are added to this module in US3/US7/the admin & lifecycle phases) (depends on T027, T012, T013, T016, T017, T018)

### API client regeneration (after US1 backend)

- [X] T029 [US1] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate` (re-emits `apps/api/openapi.json`, regenerates `packages/api-client/src/schema.ts`); commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The new `/session/:meetingId/files/authorize|finalize` + `/session/:meetingId/files/:fileId/versions/authorize` operations surface for web; the **upload PUT is a direct browser capability-URL call, NOT a generated-client call** (Article XIX note) — it carries no client binding (depends on T027)

**Checkpoint**: US1 — an authorized member uploads a meeting document via a signed/scoped/single-use/expiring
authorization into encrypt-at-rest storage; the file is meeting-linked, org-scoped, metadata recorded, and
**default-invisible** to non-grantees; a disallowed type/oversize/expired upload is rejected with nothing stored;
the upload is audited. **The secure default-invisible upload spine.** (Frontend lands in the consolidated frontend
phase after the V1 backend so the room shows the upload + file list + preview together.)

---

## Phase 4: User Story 6 — Malware is caught before anyone can open a file (Priority: P1) 🎯 MVP (the malware-scan gate, security boundary, critical-path)

**Goal**: An uploaded file is **not openable by anyone until it has passed a malware scan**. While the scan is
**PENDING**, the file cannot be previewed or downloaded (default-deny — **including by a grant-holder**). If the
scan **FAILS**, the file is **QUARANTINED** — never served, flagged, and the event recorded — so a malicious
document can never reach a user through VideoMeet. Each **version** is scanned **independently** (a clean prior
version does not bless a new one). The gate behavior is **identical** under the dev/test stub and a real scanner.

**Independent Test** (spec US6, with the `MalwareScanPort` stub driven to each outcome): upload a file and
confirm that **while the scan is PENDING** no one — **including a grant-holder** — can preview or download it
(403 `FILE_SCAN_PENDING`); when the scan **PASSES** the file becomes openable per the access model (US2); when
the scan **FAILS** the file is **QUARANTINED** (never served to anyone — 403 `FILE_QUARANTINED` — overriding any
grant, flagged) and the failure is **recorded** (`file.quarantined`); a **new version** is independently scanned
and unopenable until its own scan passes.

**Why second (before access/grants)** (plan Phase 2 sequence "the malware-scan gate … MVP, critical-path … FAILED
-overrides-grant"): the gate is a **security boundary** that **overrides grants** — it must exist and be proven
before access (US2) and grants (US3) compose on a file, so a grant can never beat a failed/pending scan. Pending/
failed = not accessible is default-deny on a security boundary. **CRITICAL PATH (the malware-scan gate; FAILED
overrides any grant; PENDING blocks everyone incl. a grant-holder (b)).**

### Tests for User Story 6 (write FIRST — must fail before implementation)

- [X] T030 [P] [US6] Integration test `apps/api/test/us6-files-malware-gate.spec.ts` (CRITICAL PATH, SC-003, FR-006/FR-007/FR-008) — **US6-AS1 (pending blocks everyone, incl. grant-holder)**: drive the `MalwareScanPort` stub to **leave PENDING**, upload + finalize a file, **grant a participant DOWNLOAD** (the US3 path, available after this phase — or grant directly via the service in the test setup), then as the grant-holder `POST /files/:fileId/access` / a content GET → 403 `FILE_SCAN_PENDING` + `file.access_denied` (reason `scan_pending`) — **a grant never beats a pending scan**; the file is also absent from the grant-holder's list (not openable); **US6-AS2 (passed → openable)**: drive the stub to **PASSED** at finalize → the file becomes `ACTIVE`, the grant-holder can now preview/download per the grant (US2); **US6-AS3 (failed → quarantined, overrides grant)**: drive the stub to **FAILED** at finalize → the `File` → `QUARANTINED`, the version `scanStatus=FAILED`, `file.quarantined` (actor SYSTEM/uploader, target file) + a `QUARANTINED` `FileAccessEvent` recorded; **even a grant-holder** `POST …/access` / content GET → 403 `FILE_QUARANTINED` + `file.access_denied` (reason `quarantined`) — **never served to anyone**; **US6-AS4 (per-version independent scan)**: upload version 1 (PASSED, openable), then a **new version** (US4 path) whose scan is PENDING → the new version is unopenable until **its own** scan passes (a clean prior version does not bless it); a version-2 FAILED quarantines the file though version 1 had passed; **US6-AS5 (backend-independent gate)**: assert the gate's pending/fail/pass behavior is identical whether the port is the stub or (by construction) a real scanner — the decision lives in the `FilesAccessAuthorizer` + the finalize transition, not the adapter

### Backend implementation for User Story 6

- [X] T031 [US6] Harden the scan transition in `apps/api/src/files/files.service.ts` `finalizeUpload(...)` (the scan kickoff was stubbed in US1's T025): on the `MalwareScanPort.scan` result — **PASSED** → flip the version `scanStatus=PASSED` + `scanCompletedAt`/`scanBackend` and the `File` `PENDING_UPLOAD→ACTIVE` (set `currentVersionId`, and for a new version advance the pointer); **FAILED** → flip the version `scanStatus=FAILED` + the `File`→`QUARANTINED`, record `file.quarantined` + a `QUARANTINED` `FileAccessEvent` (the file is **never served**, overriding any grant); **PENDING** (the stub's "leave pending" / a real async scanner not yet resolved) → the file stays PENDING_UPLOAD/the version PENDING (not openable). A real scanner is async-off-the-open-path; the **gate blocks access until PASSED** regardless. The scan runs **per version** (US4 — each new version is scanned independently). The `File.lifecycleState` + the version `scanStatus` are the **only** inputs the `FilesAccessAuthorizer` (T018) consults for the gate — so the behavior is backend-independent (depends on T025, T013, T018)
- [X] T032 [US6] Confirm the gate in the `FilesAccessAuthorizer` (T018) and wire its `denyReason` → the typed error in the serve/issue path (added in US2's T036): `scan_pending` → 403 `FILE_SCAN_PENDING`, `quarantined` → 403 `FILE_QUARANTINED`, both recording `file.access_denied`. No new endpoint — the gate rides the existing access decision (the authorizer is the single source of truth, so this task is a thin mapping + a confirmation test that the gate fires for the **list** too: a PENDING/QUARANTINED file is absent from a grant-holder's list). The malware gate **overrides any grant** by construction (the authorizer checks the version `scanStatus`/the file `lifecycleState` **before** the grant) (depends on T018, T031)

**Checkpoint**: US6 — a file is unopenable until its version's scan **passes**; a **pending** scan blocks
**everyone incl. a grant-holder**; a **failed** scan **quarantines** the file (never served, overriding any grant,
flagged + recorded); each version is scanned **independently**; the gate is backend-independent (stub ≡ real
scanner). **The malware-scan security-boundary critical path is proven** — and it now guards every access the
later stories build. (No client-regen step — the gate rides the existing access decision; no new endpoint.)

---

## Phase 5: User Story 2 — A participant previews/downloads only files they were granted, and every access is logged (Priority: P1) 🎯 MVP (default-deny access + per-access audit, critical-path)

**Goal**: A participant/client can **see, preview, and download only the files explicitly approved for them**,
**per their grant's capability** (VIEW allows preview, denies download). A file they were **not** granted remains
**invisible and unopenable** (cannot even discover it). **Every** preview and download is **recorded** —
who/which-file/which-version/when — through the shared **hash-chained** recorder (009). Access is **default-deny
at the data-access layer** (the `FilesAccessAuthorizer`), behind the malware-scan gate (US6) + the expiry gate.

**Independent Test** (spec US2): upload a file (US1), grant a participant **VIEW** (and separately **DOWNLOAD**);
as that participant the file is **visible**, **previewable**, and **downloadable per the grant** (VIEW allows
preview but **not** download → 403); a **different** participant with **no** grant **cannot list/preview/download**
it (default-deny); **each** preview and download produces a **hash-chained** audit record (who/file/version/when);
a participant of another org sees none of it.

**Why after US6** (plan Phase 2 sequence "default-deny access … MVP, critical-path"): access composes on a
finalized, scan-PASSED file (US1+US6) and is the core value proposition + explicit acceptance criteria. The
serve path re-checks the live grant + scan + expiry + tenant on every fetch (so US3's revocation stops an
in-flight URL). **CRITICAL PATH (the default-deny access + signed-URL + per-access audit; the capability
VIEW-vs-DOWNLOAD granularity; the non-granted-blocked + cross-org negatives (c)).**

### Tests for User Story 2 (write FIRST — must fail before implementation)

- [X] T033 [P] [US2] Integration test `apps/api/test/us2-files-access.spec.ts` (CRITICAL PATH, SC-004, FR-009/FR-010/FR-014/FR-015/FR-016/FR-024) — **US2-AS1 (granted → visible + previewable)**: grant a participant VIEW on a scan-PASSED file; that participant `GET /session/:meetingId/files?token=…` → the file appears with `effectiveCapability:'VIEW'`; `POST /files/:fileId/access { sessionToken, capability:'VIEW' }` → 200 `FileAccessUrlDto` (`accessUrl` = `/files/{id}/content?token=…`, `expiresAt`); `GET /files/:fileId/content?token=<signed>` → 200 the **decrypted** inline bytes (`Content-Disposition: inline`, `Cache-Control: no-store`); **US2-AS2 (capability granularity)**: a participant with a **VIEW-only** grant `POST …/access { capability:'DOWNLOAD' }` → 403 `FILE_NOT_PERMITTED` (a VIEW grant cannot issue a DOWNLOAD URL) while VIEW preview remains allowed; a participant with a **DOWNLOAD** grant downloads successfully (`Content-Disposition: attachment`); **US2-AS3 (non-granted → all denied, cannot discover)**: a participant with **no** grant → the file is **absent** from the list, `POST …/access` → 403 `FILE_NOT_PERMITTED` + `file.access_denied`, a direct content GET → 403 (default-deny; cannot list/preview/download/discover); **US2-AS4/AS6 (per-access audit incl. preview)**: a served VIEW → `file.viewed`, a served DOWNLOAD → `file.downloaded` — actor = the caller (member or guest), `versionSequence` in the payload (**which version**, US4-AS5) + a `VIEWED`/`DOWNLOADED` `FileAccessEvent`; **every preview is audited exactly like a download** (preview is not an un-audited back door); **US2-AS5 (tenant isolation)**: a participant from another org `GET …/files` / `POST …/access` / content GET → nothing / 404 / 403 (no listing/preview/download/audit visibility)
- [X] T034 [P] [US2] Integration test `apps/api/test/files-access-bypass.spec.ts` (CRITICAL PATH [data-access-layer enforcement], SC-004/SC-010, FR-012/FR-014) — assert the serve endpoint **re-verifies** the signed access token + **re-checks the live state** server-side on EVERY fetch (it does not trust the issuance): a **forged/invalid/expired** access token presented directly → 403 `FILE_ACCESS_TOKEN_INVALID` + `file.access_denied`; a **cross-file** token (signed for file A, path B) → 403 + recorded; a **cross-org** token → 403; a direct `POST …/access` (issue) call by a **non-granted** client (bypassing the UI) → 403 + recorded (the right to access is **not** UI-only — the serve + issue re-check server-side at the data-access layer); a **PENDING-scan** / **QUARANTINED** / **expired** file's content GET → 403 `FILE_SCAN_PENDING`/`FILE_QUARANTINED` / 409 `FILE_EXPIRED` (the gate + expiry override any token). This pins FR-014's data-access-layer default-deny + the gate-beats-token rule

### Backend implementation for User Story 2

- [X] T035 [P] [US2] Extend `apps/api/src/files/dto/files.dto.ts` with the access + list DTOs per contracts/files-access.md "projections": `FileListPageDto` (`items: OrgFileDto[]` each with `effectiveCapability:'VIEW'|'DOWNLOAD'` — the caller's max capability, for the UI, **never** authorizes; `nextCursor`), `IssueFileAccessDto` (`sessionToken`; `capability` — `@IsEnum(['VIEW','DOWNLOAD'])`; `versionId?` — optional, defaults to the current version), and `FileAccessUrlDto` (`fileId`/`versionId`/`capability`/`accessUrl`/`expiresAt`) — with **explicit `@ApiProperty({ type })`** on every property. The content-serving GET returns a **binary stream** (documented as `application/octet-stream` / the declared type in the OpenAPI `responses`), not a JSON DTO
- [X] T036 [US2] Extend `apps/api/src/files/files-access.service.ts` with the **preview/download half** (the upload half landed in US1's T026): `listForMeeting({ sessionToken, meetingId, cursor, limit })` — resolve the principal (raw client org-claim scope), return **only** the files for which the caller holds a **non-revoked** grant whose current version is scan-PASSED and which are not expired/quarantined (the `FilesAccessAuthorizer` decides each; a non-granted file is **absent** — the caller cannot discover it, FR-009), projecting `FileListPageDto` with the caller's `effectiveCapability`; **not audited** (a self-listing is not trust-relevant, the 004/006/008 read convention); `issueAccessUrl({ sessionToken, fileId, capability, versionId })` — resolve the caller, 404 if the file is another org's, run the `FilesAccessAuthorizer` (a deny → record `file.access_denied` with the specific reason + throw 403 `FILE_NOT_PERMITTED`/`FILE_SCAN_PENDING`/`FILE_QUARANTINED` / 409 `FILE_EXPIRED`), bound the capability by the grant (a VIEW grant cannot mint a DOWNLOAD URL), **mint a signed expiring single-file token** via the existing `TokenService`/`jose` key (claims `fileId`/`versionId`/`grantId`/`capability`/`organizationId`/`exp`= now + `FILE_ACCESS_URL_TTL_SEC`), return `FileAccessUrlDto`; **issuing is not itself audited** — the access is recorded on the eventual use (a denied issue records `file.access_denied`); `serveContent({ fileId, token })` — **re-verify the signed token server-side** (signature via the existing key; `fileId` matches the path, `organizationId`, `capability`, `exp` not elapsed; reject if the grant `revokedAt` is set — the in-flight URL stops working, US3/FR-012) → an invalid/forged/expired token 403 `FILE_ACCESS_TOKEN_INVALID`, a cross-file/cross-org token 403, a revoked grant 403 `FILE_NOT_PERMITTED`, a PENDING/QUARANTINED version 403 `FILE_SCAN_PENDING`/`FILE_QUARANTINED`, an expired/deleted file 409 `FILE_EXPIRED`; re-run the `FilesAccessAuthorizer` against the **live** rows; **`FileObjectStoragePort.get` + decrypt** + **re-hash** and compare to `contentHash` (a mismatch → 422 `FILE_UNREADABLE` + `file.integrity_mismatch` — the integrity-check-on-serve, hardened in US5's T053) + stream the bytes (`VIEW`→`inline`, `DOWNLOAD`→`attachment`, `Cache-Control: no-store`), record `file.viewed`/`file.downloaded` (with `versionSequence`) + a `VIEWED`/`DOWNLOADED` `FileAccessEvent`. **Every** preview + download is recorded (access is always audited) (depends on T018, T026, T035, T014, T024)
- [X] T037 [US2] Add the access + list routes to the controllers per contracts/files-access.md: to `apps/api/src/files/files.controller.ts` add `GET /session/:meetingId/files?token=<session>` (200 `FileListPageDto`; 403 `FILE_NOT_PERMITTED`/`INVALID_TOKEN`; 404 `NOT_FOUND`); to `apps/api/src/files/files-access.controller.ts` add `POST /files/:fileId/access` (`IssueFileAccessDto`; 200 `FileAccessUrlDto`; 403 `FILE_NOT_PERMITTED`/`FILE_SCAN_PENDING`/`FILE_QUARANTINED`; 409 `FILE_EXPIRED`; 404 `NOT_FOUND`) and `GET /files/:fileId/content?token=<signed access token>` (the **signed access token** in `?token=`, NOT the session token; 200 the decrypted stream `application/octet-stream` / the declared type; 403 `FILE_ACCESS_TOKEN_INVALID`/`FILE_NOT_PERMITTED`/`FILE_SCAN_PENDING`/`FILE_QUARANTINED`; 409 `FILE_EXPIRED`; 422 `FILE_UNREADABLE`; 404 `NOT_FOUND`). The content GET streams a binary body; the list + issue verify the session token in-handler (depends on T036)
- [X] T038 [US2] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green (Articles XI/XIX). The new `GET /session/:meetingId/files` + `POST /files/:fileId/access` operations surface for web/admin; the **content GET is a direct browser capability-URL call, NOT a generated-client call** (Article XIX note) — it carries no client binding (depends on T037)

**Checkpoint**: US2 — a granted participant previews/downloads **per their capability** (VIEW allows preview,
denies download); a non-granted participant can **neither list, preview, nor download** (cannot discover the
file); **every** preview + download is hash-chained who/file/version/when; the serve re-verifies the token + the
live grant/scan/expiry so a forged/expired/cross-file/cross-org token presented directly is refused + recorded.
**The default-deny access + per-access-audit critical path is proven; the append-only `FileAccessEvent` emission
lands.** (Frontend access surfaces land with the file panel in the consolidated phase.)

---

## Phase 6: User Story 3 — A host grants and later revokes file access, including after the session ends (Priority: P1) 🎯 MVP (grant + revocation + in-flight-URL-stops-working, critical-path)

**Goal**: A host decides **who** may see a document — granting **per role** (all hosts on the meeting) or **per
individual** (this specific client), at a capability (VIEW/DOWNLOAD) — and can **revoke** that access later,
**including after the meeting has ended**. Once revoked, the person can **no longer** list/preview/download the
file **and** any **signed access URL already issued to them stops working** (the serve re-checks `revokedAt`).
A file **already fully downloaded** before revocation **cannot be recalled** (stated, not implied away). Every
grant + revoke is **recorded**. Both operations are **idempotent**.

**Independent Test** (spec US3): upload a file + grant a participant access (confirm preview/download), then
**revoke** — **including after the meeting's end** — and confirm the participant can **no longer** list/preview/
download it **and** a signed access URL previously issued to them **no longer works**; confirm a **role-level**
grant and a **per-user** grant both work and both revoke; confirm each grant/revoke is **recorded** with actor/
target/file/capability/time.

**Why after US2** (plan Phase 2 sequence "grant/revoke … MVP→V1, critical-path … post-session-revoke +
revoked-URL-stops-working"): grant/revoke is the lifecycle control that makes sharing safe for regulated
workflows; it composes on the access path (US2) — without revocation a one-time share is a permanent exposure.
**CRITICAL PATH (grant + revocation incl. post-session; the already-issued-URL-stops-working; per-role + per-user
(d)).**

### Tests for User Story 3 (write FIRST — must fail before implementation)

- [X] T039 [P] [US3] Integration test `apps/api/test/us3-files-grant-revoke.spec.ts` (CRITICAL PATH, SC-005, FR-010/FR-011/FR-012/FR-013) — **US3-AS1 (grant per-role / per-user)**: a host `POST /session/:meetingId/files/:fileId/grants { sessionToken, subjectType:'ROLE', subjectRole:'HOST', capability:'VIEW' }` → 201 `<grant>` + `file.access_granted` + an `ACCESS_GRANTED` `FileAccessEvent`; a per-user grant (`subjectType:'USER', subjectAccountId`) and a per-guest grant (`subjectGuestId`) likewise; the targeted role/user can now see/preview/download per the capability (the US2 path); **idempotency**: an identical grant returns the existing one (no duplicate, the `@@unique` guard); **US3-AS2 (revoke blocks)**: the host `DELETE /session/:meetingId/files/:fileId/grants/:grantId { sessionToken }` → 200 `<grant>` with `revokedAt` set; the user can **no longer** list/preview/download (the file is absent from the list; `POST …/access` → 403 `FILE_NOT_PERMITTED`); **US3-AS3 (post-session revoke)**: end the meeting, then revoke a still-standing grant → revocation **still applies** (access removed after the session ends); **US3-AS4 (in-flight URL stops working)**: issue a DOWNLOAD URL to the grant-holder (it works), **revoke** the grant, then re-use the **already-issued** `GET /files/:fileId/content?token=<that URL>` → 403 `FILE_NOT_PERMITTED` + `file.access_denied` (reason `revoked`) — the serve re-checks `revokedAt`, so the URL **stops working** (revocation governs in-flight/future access, not merely new requests); **US3-AS5 (grant/revoke recorded)**: `file.access_granted`/`file.access_revoked` each carry actor (grantor/revoker), target (role/user), file, capability, time; **idempotent revoke**: re-revoking a revoked grant is a no-op; **US3-AS6 (already-downloaded not recalled)**: a file fully downloaded **before** revocation is **not** recalled by the system (a doc assertion + the explicit FR-013 limit; revocation governs **future** access through the system) — assert the API exposes no "recall" affordance and the downloaded bytes are out of the system's reach

### Backend implementation for User Story 3

- [X] T040 [P] [US3] Extend `apps/api/src/files/dto/files.dto.ts` with the grant DTOs per contracts/files-grants.md: `CreateFileGrantDto` (`sessionToken`; `subjectType` — `@IsEnum(['ROLE','USER'])`; `subjectRole?`/`subjectAccountId?`/`subjectGuestId?` — **exactly one subject form**, cross-validated; `capability` — `@IsEnum(['VIEW','DOWNLOAD'])`), `RevokeFileGrantDto` (`sessionToken`), and the `<grant>` projection `FileGrantDto` (`id`/`fileId`/`subjectType`/`subjectRole`/`subjectAccountId`/`subjectGuestId`/`capability`/`grantedAt`/`revokedAt`) — with **explicit `@ApiProperty({ type })}`** on every property; the global ValidationPipe rejects unknown fields, and the exactly-one-subject rule is enforced in the service (422 `INVALID_GRANT_SUBJECT`)
- [X] T041 [US3] Create `apps/api/src/files/files-grants.service.ts` (grant + revoke, per-role|per-user, capability; idempotent; audited): `requireGranter(principal, file)` — the default-deny gate (host/admin role on the file's meeting, else record `file.access_denied` + 403 `FILE_NOT_PERMITTED`); `grant({ sessionToken, meetingId, fileId, subjectType, subjectRole, subjectAccountId, subjectGuestId, capability })` — `requireGranter`, 404 if the file is another org's, validate **exactly one** subject form + a known role (422 `INVALID_GRANT_SUBJECT`), **idempotently** upsert the `FileAccessGrant` (the `@@unique([fileId, subjectType, subjectRole, subjectAccountId, subjectGuestId, capability])` makes a re-grant return the existing row), record `file.access_granted` + an `ACCESS_GRANTED` `FileAccessEvent`, return `FileGrantDto`; `revoke({ sessionToken, meetingId, fileId, grantId })` — `requireGranter` (allowed **at any time, including after the meeting ends** — the host/admin authorization does not require a live meeting, FR-011), 404 if the grant/file is another org's, set `revokedAt`/`revokedByAccountId` (idempotent — re-revoking a revoked grant is a no-op returning current state), record `file.access_revoked` + an `ACCESS_REVOKED` `FileAccessEvent`, return the `<grant>`; `listGrants({ sessionToken, meetingId, fileId })` — host/admin only, **not audited** (a read), returns `{ items: FileGrantDto[] }`. The grant attaches to the **file** (persists across versions, FR-019); revocation's effect on an in-flight URL is enforced by the US2 serve path re-checking `revokedAt` (FR-012) — **no** separate URL-revocation list needed. Raw `PrismaClient` org-claim scoping (depends on T025, T040, T014, T024)
- [X] T042 [US3] Create the public grants controller `apps/api/src/files/files-grants.controller.ts` (PUBLIC, token-verified in-handler) per contracts/files-grants.md — `POST /session/:meetingId/files/:fileId/grants` (`CreateFileGrantDto`; 201 `FileGrantDto`; 403 `FILE_NOT_PERMITTED`; 422 `INVALID_GRANT_SUBJECT`; 404 `NOT_FOUND`), `DELETE /session/:meetingId/files/:fileId/grants/:grantId` (`RevokeFileGrantDto`; 200 `FileGrantDto`; 403 `FILE_NOT_PERMITTED`; 404 `NOT_FOUND`), and `GET /session/:meetingId/files/:fileId/grants?token=<session>` (200 `{ items: FileGrantDto[] }`; 403 `FILE_NOT_PERMITTED`). Register `FilesGrantsController` + `FilesGrantsService` in `FilesModule` (T028). All verify the session token in-handler (depends on T041, T028)
- [X] T043 [US3] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green. The new `/session/:meetingId/files/:fileId/grants*` operations surface for web/admin (depends on T042)

**Checkpoint**: US3 — a host grants **per-role** and **per-user** at a capability (idempotent) + revokes **at any
time including post-session**; a revoked user can no longer list/preview/download **and** an already-issued signed
access URL **stops working**; every grant/revoke is recorded; an already-downloaded copy cannot be recalled
(stated). **The grant + revocation + in-flight-URL-stops-working critical path is proven.**

---

## Phase 7: User Story 7 — A file link shared in chat resolves to real, per-viewer access (replaces feature 006's stub) (Priority: P1) 🎯 MVP (the owned `FileLinkPort` replacement, critical-path)

**Goal**: A file reference shared in a chat message resolves to **real, per-viewer access**: the reference is
**renderable** to any chat viewer who can see the message, but whether **a given viewer can actually open it** is
decided **here, by the file's grants + the scan + expiry gates + tenant scope** — **default-deny at the file
owner**, **never by chat**. This feature provides the **real `FilesFileLinkAdapter`** and **repoints the
`ChatModule` binding** from 006's `UnavailableFileLinkAdapter` — the `FileLinkPort` interface is consumed
**unchanged**, `chat.service.ts` is **unchanged** (it still stores only `fileRef` and calls `resolveAccess`).

**Independent Test** (spec US7): share a file reference in chat and, for the **same** reference, resolve access
as **different** viewers: a viewer **granted** access → `{renderable:true, accessible:true}` (and can open it via
the file path); a viewer **without** a grant → `{renderable:true, accessible:false}` (the link shows but confers
nothing); a **revoked**/**expired**/**quarantined** case → `accessible:false`; a viewer from **another org** →
`accessible:false` (tenant isolation); the decision is made by the **file's grants** (changing/revoking the grant
changes the resolution) and **never** by chat — proving the real adapter is a drop-in replacement for 006's stub.

**Why a dedicated phase** (the explicit build-order obligation + plan Phase 2 sequence "the real
`FilesFileLinkAdapter` + repoint the `ChatModule` binding + the drop-in contract test … MVP, critical-path,
SC-009"): this feature **owns files** and **replaces 006's `FileLinkPort` stub** — until this lands a chat file
link is *renderable but never accessible*; fulfilling it makes chat file sharing actually work **without**
weakening default-deny. **CRITICAL PATH (the real chat-file-link resolution; the non-granted/revoked/expired/
quarantined/cross-tenant negatives (e)).**

### Tests for User Story 7 (write FIRST — must fail before implementation)

- [X] T044 [P] [US7] Unit test `apps/api/src/files/file-link-port.spec.ts` (the **drop-in for 006's `chat-file-link-port.spec.ts`** contract, SC-009; the 006 stub test pins `{renderable:true, accessible:false}` — this parallel test pins the **real** adapter) — for the **same** `fileRef`/`viewerKey` inputs: a viewer holding a **non-revoked grant ≥ VIEW** on a scan-PASSED, not-expired file in the same org → `{renderable:true, accessible:true}`; a viewer with **no grant** → `{renderable:true, accessible:false}` (default-deny at the owner); a viewer whose grant was **revoked** → `accessible:false`; a viewer on an **expired/deleted** or **quarantined** file → `accessible:false`; a viewer from **another organization** → `accessible:false`; a `fileRef` that resolves to **no such file** → `{renderable:true, accessible:false}`; assert `renderable` is **always true** (a reference always renders) and the `accessible` decision is delegated to the shared `FilesAccessAuthorizer` (T018) — proving one source of truth, the **same** logic the serve path uses
- [X] T045 [P] [US7] Integration test `apps/api/test/us7-files-chat-link.spec.ts` (CRITICAL PATH, SC-009, FR-028/FR-029) — through the real binding (the `ChatModule` repointed to `FilesFileLinkAdapter`): share a file `fileRef` in a chat message; resolve the link as a **granted** chat viewer → `accessible:true` and they can **actually open** the file through the file-access path (subject to the scan + expiry gates); as a **non-granted** chat viewer → `renderable:true, accessible:false` (the link shows, confers nothing); **revoke** the granted viewer's grant → re-resolving the link → `accessible:false` (tracks the file's state, decided here, not by chat); **expire/quarantine** the file → `accessible:false`; a **cross-tenant** chat viewer → `accessible:false`; and **confirm chat is unchanged** — `chat.service.ts` still stores only the `fileRef` and calls `resolveAccess` (the binding repoint is the only change; no chat behavior changes)

### Backend implementation for User Story 7

- [X] T046 [US7] Create the **real `FilesFileLinkAdapter`** in `apps/api/src/files/files-file-link.adapter.ts` implementing the **unchanged** `FileLinkPort` interface (`apps/api/src/chat/file-link.port.ts` — imported, NOT modified): `resolveAccess(fileRef, viewerKey)` — **renderable is always true** (a reference always renders, FR-028); resolve `fileRef` → a `File` id (the file's opaque id) and `viewerKey` (chat's `principal.resolvedIdentityKey`) → an `(account|guest, organizationId)` and the viewer's meeting role, then defer the **accessible** decision to the shared `FilesAccessAuthorizer` (T018) at capability VIEW — `accessible = authorizer.allow` (a non-revoked grant ≥ VIEW AND file ACTIVE + version scan-PASSED + not expired/quarantined + same org); a no-such-file / cross-tenant / revoked / expired / quarantined / no-grant viewer → `accessible:false` (**default-deny at the file owner**). The decision is made **here by the file owner**, never by chat. Export the adapter (and the access-reader it needs) from `FilesModule` (depends on T018, T028)
- [X] T047 [US7] Repoint the `ChatModule` binding in `apps/api/src/chat/chat.module.ts`: change the provider `{ provide: FILE_LINK_PORT, useClass: UnavailableFileLinkAdapter }` (line 55) to `{ provide: FILE_LINK_PORT, useClass: FilesFileLinkAdapter }`, importing `FilesModule` (which exports `FilesFileLinkAdapter`); **remove** the now-dead `UnavailableFileLinkAdapter` import (or leave it only if still referenced elsewhere — confirm it is not). This is the **one** change to the chat module — `chat.service.ts` is **unchanged** (it still stores only `fileRef` and calls `resolveAccess`, confirmed `chat.service.ts:501`); the `FileLinkPort` interface is **unchanged** (Article XI). Confirm the existing 006 `chat-file-link-port.spec.ts` (the stub contract) still passes for the stub class in isolation, and the new `file-link-port.spec.ts` (T044) passes for the real adapter (depends on T046)

> No new endpoint in this phase — the chat-file-link resolution rides the existing chat `resolveAccess` seam; the
> only changes are the new adapter (T046) + the binding repoint (T047). No client-regen step.

**Checkpoint**: US7 — a chat file-link resolves to **real, per-viewer access**: renderable always; accessible
only per the file's grants + scan + expiry + tenant, **default-deny at the file owner**, decided **here** not by
chat; the `ChatModule` binding is repointed (the `FileLinkPort` interface + `chat.service.ts` unchanged). **The
owned `FileLinkPort` stub→real replacement is proven (SC-009).**

---

## Phase 8: Evidence-pack `fileAccess` population (009's present-but-empty seam → populated) 🎯 MVP

**Purpose**: This feature emits `file.*` actions through the **unchanged** `AuditRecorder` (the live 009
hash-chained store) so each is hash-chained; the session evidence pack's **`fileAccess` section** (009 reserved
it present-but-empty, `evidence-pack.service.ts:83` returns `fileAccess: []`) is now **composed** from this
feature's append-only `FileAccessEvent` rows for the session — **with no pack reshape**. This is the second
owned-capability obligation (after US7).

### Test for the evidence-pack population (write FIRST — must fail before implementation)

- [X] T048 [P] Integration test `apps/api/test/files-evidence-pack.spec.ts` (SC-008, FR-026) — a session that **exchanged files** (upload + a view + a download + a grant) is composed into an evidence pack via the 009 `EvidencePackService`; assert the `fileAccess` section is **no longer empty** and reflects **which files were exchanged and who accessed them** — shaped parallel to the `recording` section per contracts/file-link-port.md §2 (`[{ fileId, displayName (metadata-only, redacted for the support profile), events: [{ eventType, actor, capability, versionSequence, createdAt }] }]`); assert the **pack shape is unchanged** (the other sections — timeline, recording, consent, verification — are untouched, no field added/removed); assert the payloads carry **facts only** — never file content (FR-027); assert a session that exchanged **no** files still yields `fileAccess: []` (the empty default holds when there is nothing to populate); assert the section is **tenant-scoped** (another org's `FileAccessEvent` rows never appear)

### Backend implementation for the evidence-pack population

- [X] T049 Populate the `fileAccess` section in `apps/api/src/audit/evidence-pack.service.ts` (the section-population only — **no pack reshape**, FR-026): replace the `fileAccess: []` placeholder (line 83) with a composition that reads this feature's append-only `FileAccessEvent` rows for the pack's `meetingId`/session (tenant-scoped, redaction-aware — the `displayName` is redacted to metadata-only for the support profile), grouped by `fileId`, projecting the section shape from contracts/file-link-port.md §2 (exactly as the composer reads `RecordingAccessEvent` for the `recording` section). The composer reads the `FileAccessEvent` rows directly (the 008 precedent — the pack service already reaches into the feature tables for the `mediaSessionId`); the `EvidencePackService` keeps its existing signature + the rest of the pack untouched. The `file.*` events themselves are hash-chained because they emit through the unchanged `AuditRecorder` (no change needed there beyond the T015 allowlist). Add a small read helper on `files.service.ts` (or a `files-evidence.reader.ts`) if a direct cross-module table read would couple awkwardly — prefer the direct read the 008 composer already uses (depends on T014, T015, the US2 `FileAccessEvent` emission T036)

**Checkpoint**: The evidence pack's `fileAccess` section **populates** from this feature's `file.*` events
(hash-chained via the unchanged 009 recorder) — reflecting which files were exchanged and who accessed them —
with the pack shape **unchanged**. **The owned evidence-pack `fileAccess` seam is populated (SC-008).**

---

## Phase 9: User Story 4 — A host uploads a new version; prior versions are preserved and the change is recorded (Priority: P2) (versioning preserves history, V1)

**Goal**: When a document changes, the host **uploads a new version** of the **same** file. **All prior versions
are preserved** (nothing is overwritten/lost), the **change is recorded** (who/when), the system serves the
**current** version by default while authorized actors can still retrieve **earlier** versions, each version is
independently **integrity-hashed** and **malware-scanned**, and an existing access **grant continues to apply to
the file** across the new version (neither silently lost nor silently widened).

**Independent Test** (spec US4): upload a file (version 1), then a **new version**; confirm **version 1 is still
retrievable** by an authorized actor, the **current** version is now version 2 (served by default), the **change
is recorded** (who/when), each version has its **own integrity hash** + **own malware-scan result**, and a
participant's grant continues to apply across the new version per the access model.

**Why after US7/evidence-pack** (plan Phase 2 sequence "versioning … V1"; tasks note "versioning = V1"):
versioning builds on the upload (US1) + scan-gate (US6) + access (US2) core, so it is a high-value enhancement
rather than the MVP-critical baseline — hence P2/V1. The new-version **authorize** route already shipped in US1
(T027); this phase wires + proves the new-version finalize, history preservation, per-version hash/scan, and
grant continuity.

### Tests for User Story 4 (write FIRST — must fail before implementation)

- [X] T050 [P] [US4] Integration test `apps/api/test/us4-files-versioning.spec.ts` (SC-006, FR-017/FR-018/FR-019) — **US4-AS1 (new version preserves history)**: upload a file (version 1, scan PASSED, ACTIVE), grant a participant DOWNLOAD; `POST /session/:meetingId/files/:fileId/versions/authorize { sessionToken, displayName, declaredType, declaredSize }` → an upload authorization for **versionSequence 2**; PUT + `finalize` → version 2 stored + scanned; **version 1 remains retrievable** by an authorized actor (`POST /files/:fileId/access { capability:'DOWNLOAD', versionId:<v1> }` → 200; a prior version requires authorization but is **not** deleted), and `currentVersionId` now points to **version 2**; **US4-AS2 (change recorded + per-version hash/scan)**: `file.version_added` (actor uploader, target file, `newValue:{ versionSequence:2 }`) + a `VERSION_ADDED` `FileAccessEvent` recorded; version 2 has its **own** `contentHash` (≠ version 1's) + its **own** `scanStatus` (independent — a clean version 1 does not bless version 2, cross-ref US6-AS4); **US4-AS3 (current served by default)**: `POST …/access` with **no** `versionId` → the **current** version (2) is served; **US4-AS4 (grant continuity — no silent loss/widen)**: the participant's DOWNLOAD grant (issued on version 1) **continues to apply** to the file → they can download version 2 per the grant; the grant is **neither silently lost** (still works) **nor silently widened** (a VIEW-only grant still cannot download version 2); **US4-AS5 (which version audited)**: a served access records the **specific** `versionSequence` accessed (so history shows not just *that* the file was opened but *which version*); **new-version-while-prior-downloading edge**: uploading version 2 does **not** invalidate an in-progress authorized access to version 1 (history preserved; the current-version default applies to **new** accesses)

### Backend implementation for User Story 4

- [X] T051 [US4] Harden the new-version path in `apps/api/src/files/files.service.ts` (the `versions/authorize` route shipped in US1's T027; the finalize already branches `UPLOADED`/`VERSION_ADDED` in T025): `authorizeNewVersion({ sessionToken, meetingId, fileId, ... })` — `requireUploader`, require the existing file in the caller's org (404 else), compute the **next** `versionSequence` (`max + 1`), re-check the type/size allow-list (FR-004), create a new `FileVersion` (PENDING) + a `FileUploadAuthorization` for that sequence (the grant set is **unchanged** — grants attach to the file, FR-019), mint the signed single-use upload token; the PUT (`storeUpload`, T026) computes the new version's **own** `contentHash`; the finalize (T025/T031) scans the new version **independently** and on PASSED **advances `currentVersionId`** to the new version (on FAILED the file → QUARANTINED though a prior version had passed — US6-AS4), recording `file.version_added` + a `VERSION_ADDED` `FileAccessEvent`. The serve path (`issueAccessUrl`/`serveContent`, T036) already accepts an optional `versionId` (a prior version requires authorization but is retrievable by an authorized actor; the default is the current version); confirm the `FilesAccessAuthorizer` evaluates the **requested** version's `scanStatus` (a prior version that passed remains retrievable even after a later version quarantines — unless the **file** is QUARANTINED, in which case the gate denies all). No new endpoint beyond the `versions/authorize` shipped in T027 (depends on T025, T026, T031, T036, T018)

> No client-regen step — the `versions/authorize` operation shipped in US1's regen (T029); this phase wires its
> body + the finalize/scan/serve behavior, adding no new operation.

**Checkpoint**: US4 — a new version **preserves** all prior versions (retrievable by authorized actors), the
**current** version is served by default, the **change is recorded** (who/when), each version has its **own**
integrity hash + scan result (independent), and an existing grant **continues to apply** across versions without
silent loss or silent widening. **Versioning preserves history (SC-006).**

---

## Phase 10: User Story 5 — Files expire and are deleted on a server-decided schedule, honoring legal hold (Priority: P1) (server-authoritative idempotent retention + legal hold + integrity-on-serve, V1, critical-path)

**Goal**: A file becomes **inaccessible** and its **encrypted blob(s) are removed from storage** when it passes
its **expiry** or **retention** boundary — on a schedule the **server decides and executes**, **idempotently**
(deleted exactly once; a re-run is a no-op). A file under **legal hold** is **preserved** even past retention
until the hold is **lifted** (hold overrides retention). Expiry/deletion is **recorded**. This phase also lands
the **integrity-check-on-serve unreadable** path (a stored-bytes mismatch is treated as unreadable, not served as
corrupt bytes — SC-012).

**Independent Test** (spec US5): create a file with an expiry/retention boundary, advance past it, invoke
`sweepDueFiles()` → the file is **inaccessible** (list/preview/download all denied) **and** its **encrypted blob
removed**; the deletion is **idempotent** (a re-run is a no-op, no error/double-delete); a file under **legal
hold** is **not deleted** past retention and **becomes** deletable once the hold is lifted; the expiry/deletion is
**recorded**. The retention/legal-hold **value** is consumed from the 014 seam's **safe default**.

**Why after US4** (plan Phase 2 sequence "the retention policy port + the idempotent retention sweeper … V1, with
idempotency + missed-tick + legal-hold suppress/lift" + "integrity-check-on-serve unreadable path … V1,
SC-012"): retention composes on a finalized file (US1) + its versions/blobs (US4); server-authoritative idempotent
retention with a legal-hold override is the data-minimization spine (Articles IX/X). **CRITICAL PATH (the
idempotent retention + legal hold; the integrity-on-serve unreadable path).**

### Tests for User Story 5 (write FIRST — must fail before implementation)

- [X] T052 [P] [US5] Integration test `apps/api/test/us5-files-retention.spec.ts` (CRITICAL PATH, SC-007, FR-020/FR-021/FR-023) — **US5-AS1 (scheduled delete)**: bind the `FileRetentionPolicyPort` stub to a SHORT window (or set the file's `expiresAt` in the past), upload a scan-PASSED file with `retentionDueAt` in the past, invoke `sweeper.sweepDueFiles()` directly → the encrypted blob(s) are **removed** from the filesystem-fallback store (the file is gone), the `File.lifecycleState=EXPIRED_DELETED`, each version's `storageKey`/`sizeBytes` nulled, `deletedAt`/`deletionReason='RETENTION_EXPIRY'|'FILE_EXPIRY'` set; the file is now **inaccessible** (`GET …/files` omits it; `POST …/access` → 409 `FILE_EXPIRED`; a content GET → 409 `FILE_EXPIRED`); `file.expired` + `file.deleted` (SYSTEM → file) + `EXPIRED`/`DELETED` `FileAccessEvent` rows recorded; **US5-AS2 (idempotent)**: re-invoke `sweepDueFiles()` (and simulate an overlapping/missed tick) → **no** double-delete, **no** error, **no** resurrection (the blobs stay gone, the state stays EXPIRED_DELETED; `delete` on a missing key is a no-op); a file that became due between runs is picked up on the next run (missed-tick recovery, Article X); **US5-AS5 (recorded)**: the expiry/deletion is recorded with the policy/hold state; **US5-AS6 (server-authoritative)**: a client cannot keep a file alive or force its deletion — the server's retention/hold decision governs (Article X)
- [X] T053 [P] [US5] Integration test `apps/api/test/us5-files-legal-hold.spec.ts` (CRITICAL PATH, SC-007, FR-022) — **US5-AS3 (hold suppresses)**: bind the policy stub to `{ retainUntil: <past>, legalHold: true }`, upload a due file, invoke `sweepDueFiles()` → the file is **SKIPPED** (blobs preserved, state stays ACTIVE), and (the sweeper logs the suppression when it observes a due+held row) the suppression is recorded; the file **remains accessible** to grant-holders (the hold preserves it); **US5-AS4 (hold lifted → deletable)**: flip the stub to `{ legalHold: false }` (the hold lifted), re-invoke → the file is now deleted (the hold delayed, never cancelled, the deletion), `file.expired`/`file.deleted` recorded; assert `isFileRetentionDue` returns false while held (the pure predicate guards the claim, T019)
- [X] T054 [P] [US5] Integration test `apps/api/test/files-integrity.spec.ts` (CRITICAL PATH, SC-012, FR-018) — **integrity-mismatch-on-serve = unreadable**: upload a scan-PASSED file, grant a participant DOWNLOAD, then **mutate the stored encrypted bytes on disk** (simulate a storage-layer corruption/tamper), and `GET /files/:fileId/content?token=<valid>` → the serve **re-hashes** the decrypted bytes, the recomputed `sha256` **≠** the recorded `contentHash`, so the response is 422 `FILE_UNREADABLE` (the file is treated as **unreadable**, **not** served as corrupted/tampered bytes), `integrityMismatch=true` set on the version, `file.integrity_mismatch` + an `INTEGRITY_MISMATCH` `FileAccessEvent` recorded; an unaltered file serves normally (the positive control) and stamps `integrityVerifiedAt`

### Backend implementation for User Story 5

- [X] T055 [US5] Create `apps/api/src/files/files-retention.sweeper.ts` (the server-authoritative, idempotent retention/expiry delete sweep honoring legal hold — mirrors 008's `recording-retention.sweeper.ts` / 006's `chat-retention.sweeper.ts` exactly): a `@Cron` method (gated on `FILE_RETENTION_SWEEP_ENABLED`; the harness skips `ScheduleModule.forRoot()` under `NODE_ENV==='test'`) that calls `sweepDueFiles()`; `sweepDueFiles()` — claim due files (`lifecycleState='ACTIVE'` AND (`retentionDueAt <= now` OR `expiresAt <= now`) AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in **bounded batches**, and for each: **`FileObjectStoragePort.delete`** every version's blob (idempotent — a missing key is a no-op), guarded `updateMany` setting `lifecycleState=EXPIRED_DELETED` + null each version's `storageKey`/`sizeBytes` + `deletedAt`/`deletionReason` (the **exactly-once** primitive — a re-run/overlapping tick finds the row no longer ACTIVE-due and skips it; never double-deletes/errors/resurrects), record `file.expired` + `file.deleted` (SYSTEM) + the `EXPIRED`/`DELETED` `FileAccessEvent`. For a **held** file that is otherwise due (the predicate already excludes `legalHold`, but the sweeper additionally logs the suppression when it observes a due+held row) — record the suppression (a `file.*` SYSTEM note) without deleting (the hold delays, never cancels — FR-022). The `contentHash`/lifecycle facts/custody/metadata are **never** touched by the metadata side (only `storageKey`/`sizeBytes` null + the lifecycle flip — the record survives, the proof it existed). Server-authoritative; clients never decide retention. Register the sweeper in `FilesModule` (T028) (depends on T012, T017, T014, T028)
- [X] T056 [US5] Set `retentionDueAt`/`expiresAt` at finalize in `apps/api/src/files/files.service.ts` `finalizeUpload(...)` (the hook stubbed in US1's T025): on the file becoming ACTIVE, read the `FileRetentionPolicyPort.policyFor(fileId)` → `{ retainUntil, legalHold }`, set `File.expiresAt` (the safe default = `createdAt + FILE_RETENTION_DEFAULT_DAYS` when none supplied), `File.retentionDueAt = computeFileRetentionDueAt({ createdAt, expiresAt, retainUntil })`, `File.legalHold`, and `File.retentionPolicyApplied` (the policy label, for the record). Honor the `legalHold` flag as supplied by the seam (014 sets it; this feature honors it). The expiry has a **safe default** so the behavior is correct before 014 lands (depends on T025, T017)
- [X] T057 [US5] Confirm + harden the **integrity-check-on-serve** in `apps/api/src/files/files-access.service.ts` `serveContent(...)` (the mismatch branch stubbed in US2's T036): after `FileObjectStoragePort.get` + decrypt, recompute `crypto.createHash('sha256')` over the plaintext and compare to the version's recorded `contentHash`; on **match** stamp `integrityVerifiedAt` + serve; on **mismatch** set `integrityMismatch=true`, record `file.integrity_mismatch` + an `INTEGRITY_MISMATCH` `FileAccessEvent`, and return 422 `FILE_UNREADABLE` (do **not** serve corrupt/tampered bytes, FR-018/SC-012). The `EXPIRED_DELETED` access branch (a permitted `issueAccessUrl`/`serveContent` on an expired/deleted file → 409 `FILE_EXPIRED`, still recorded `file.access_denied` reason `expired`) is likewise confirmed here (the US2 path already denies; this asserts the deleted-blob case) (depends on T036, T012)

**Checkpoint**: US5 — a due file's blob is deleted server-authoritatively + the file made inaccessible +
recorded; the sweep is **idempotent** (re-run/overlap/missed-tick safe); a **legal hold** suppresses deletion
until lifted (delays, never cancels); a safe expiry default applies; the record survives blob deletion; an
integrity-mismatch-on-serve is treated as **unreadable** (422, not corrupt bytes). **The idempotent retention +
legal-hold + integrity-on-serve critical path is proven.** (No HTTP surface for the sweeper — server-scheduled,
Article X — so no client-regen step.)

---

## Phase 11: Admin — file library + per-file access-log read (`@OrgScoped` staff, auditor read-only)

**Purpose**: An org admin (and a read-only auditor, within permitted visibility) can see **every file in the
org** with its lifecycle facts + status, and for each its **access log** (the append-only `file.*` trail) + its
version history. The admin reads are `@OrgScoped` + `@RequirePermission('file:read')` (the 008 recording-admin
shape — Owner/Admin + Read-only Auditor); the auditor is **read-only** (no grant/revoke route exists for the
auditor — grant/revoke live on the public host surface; `file:read` is **non-mutating**). Reads are **NOT
audited**. A cross-org file is `404`.

**Independent Test** (spec US2-AS / FR-014 / the per-file evidence view): finalize several files with varied
access/lifecycle; as an admin `GET /orgs/:orgId/files` → the org's files with lifecycle facts + status (scoped to
the org); `GET /orgs/:orgId/files/:fileId/access-log` → the version history + every `file.*` event (upload/
version/view/download/grant/revoke/quarantine/expiry/deletion/denied) in order; as an **auditor** confirm
read-only (no grant/revoke/write); an `EXPIRED_DELETED`/`QUARANTINED` file shows its state with its access
log intact; no cross-org rows.

### Tests for the admin surface (write FIRST — must fail before implementation)

- [X] T058 [P] Integration test `apps/api/test/files-admin-library.spec.ts` (FR-014, SC-010) — **library**: finalize several files (incl. a multi-version file + a QUARANTINED one + an EXPIRED_DELETED one); an admin `GET /orgs/:orgId/files?meetingId=&status=&cursor=&limit=` → 200 `FileLibraryPageDto` each with the lifecycle facts (`owner`, `displayName`, `declaredType`, `lifecycleState`, `currentVersionSequence`, `versionCount`, `expiresAt`, `legalHold`, `deletedAt`, `deletionReason`, `createdAt`), scoped to the org; **access log**: `GET /orgs/:orgId/files/:fileId/access-log` → 200 `FileAccessLogDto` (`file`, `versions[]` with `scanStatus`/`contentHash`/`integrityMismatch`/`createdBy`, `events[]` with `eventType`/`actor`/`capability`/`versionSequence`/`reason`/`createdAt`) showing the version history + every `file.*` event in order; reads are **NOT audited**; **auditor read-only**: a read-only auditor can `GET` the library + access-log (per permitted visibility) but has **no** grant/revoke/write route (the public grant/revoke surface requires host/admin; the admin surface is read-only) — assert a write attempt elsewhere is blocked by the RBAC guard; **tenant isolation**: an admin/auditor of org B sees **only** org B's files + access — a cross-org `fileId` → 404 `NOT_FOUND` (covered deeper in the tenant-isolation suite)

### Backend implementation for the admin surface

- [X] T059 [P] Extend `apps/api/src/files/dto/files.dto.ts` with the admin DTOs per contracts/files-admin.md: `FileLibraryItemDto` (`id`/`meetingId`/`displayName`/`declaredType`/`lifecycleState`/`owner {type, accountId, guestId}`/`currentVersionSequence`/`versionCount`/`expiresAt`/`legalHold`/`deletedAt`/`deletionReason`/`createdAt`), `FileLibraryPageDto` (`items`/`nextCursor`), `FileVersionDto` (`id`/`versionSequence`/`sizeBytes`/`scanStatus`/`contentHash`/`integrityMismatch`/`createdBy`/`createdAt`), `FileAccessEventDto` (`eventType`/`actor {type, accountId, guestId}`/`capability`/`versionSequence`/`reason`/`createdAt`), and `FileAccessLogDto` (`file`/`versions[]`/`events[]`) — with **explicit `@ApiProperty({ type })`** on every property; the cursor/limit query shape matches the 002/006/008 pagination
- [X] T060 [P] Create `apps/api/src/files/files-admin.service.ts` (the `@OrgScoped` library + access-log read via the request-scoped **`TenantPrismaService`** — forcibly org-scoped, the 008 recording-admin pattern): `listFiles({ orgId, filters })` — paginated, projecting `FileLibraryItemDto` via `files.mappers.ts`; `getAccessLog({ orgId, fileId })` — the file's `FileVersion` history + the `FileAccessEvent` rows (upload/version/view/download/grant/revoke/quarantine/expiry/deletion/denied) in order, projecting `FileVersionDto`/`FileAccessEventDto`; both return **no file content**; a cross-org `fileId` → 404. Extend `files.mappers.ts` with `toLibraryItem`/`toFileVersionDto`/`toAccessEventDto` (depends on T059, T024)
- [X] T061 [US-admin] Create the admin controller `apps/api/src/files/files-admin.controller.ts` (`@OrgScoped` + `@RequirePermission('file:read')`, the 008 recording-admin shape) per contracts/files-admin.md — `GET /orgs/:orgId/files` (query `?meetingId=&status=&cursor=&limit=`; 200 `FileLibraryPageDto`; 403 the guard's `access.denied`; 404 `NOT_FOUND`) and `GET /orgs/:orgId/files/:fileId/access-log` (200 `FileAccessLogDto`; 403; 404 `NOT_FOUND`) — both **read-only** (no audit on a read, the 009/audit-read convention); the auditor read is allowed per permitted visibility, every auditor **write** is blocked by the RBAC guard (there is **no** admin grant/revoke route — FR-014). The `file:read` permission was added to the RBAC catalog (Owner/Admin/Auditor) in T009 — reuse it. Register `FilesAdminController` + `FilesAdminService` in `FilesModule` (T028) (depends on T060, T028, T009)
- [X] T062 [US-admin] Regenerate the typed client: `pnpm --filter @repo/api openapi:emit` then `pnpm --filter @repo/api-client generate`; commit both; verify `pnpm -r typecheck` stays green. The `GET /orgs/:orgId/files` + `…/access-log` operations surface for admin (depends on T061)

**Checkpoint**: An admin lists the org's files (lifecycle facts + status) + opens any file's access log (version
history + every `file.*` event in order); the auditor read is read-only (no grant/revoke/write route); a
QUARANTINED/EXPIRED_DELETED file shows its state with its access log intact; no cross-org rows. **The admin
oversight surface is complete.** (Frontend admin library lands in the admin phase.)

---

## Phase 12: Frontend (web) — the in-room file panel (upload, role-gated list, preview, version history)

**Purpose**: The participant/host file surface in the 008 session room: **upload** (pre/in-meeting), a **file
list with role-gated visibility** (default-deny — only files the caller may see; a **non-color cue** + a11y for
the access/scan/version states), **preview** (inline, audited), and **version history** — over TanStack Query +
`@repo/api-client` + the signed upload/preview capability URLs. HTTP mocked via MSW from the generated OpenAPI;
the signed upload-PUT / preview-download GET mocked at the fetch boundary; no live storage, no live scanner.
Frontend can start against MSW once US1/US2's contract is regenerated (T029/T038).

### Web implementation

- [X] T063 [P] Create `apps/web/src/hooks/use-files.ts` — TanStack Query hooks over `@repo/api-client`: `useFileList(meetingId)` (`GET /session/:meetingId/files` — the role-gated list), `useAuthorizeUpload(meetingId)` / `useFinalizeUpload(meetingId)` (the `POST …/authorize` + `…/finalize` mutations; the PUT to the returned `uploadUrl` is a **direct browser `fetch`** to the capability URL — a presigned-style PUT, NOT a generated-client call), `useIssueFileAccess(fileId)` (`POST /files/:fileId/access` → the signed `accessUrl`, opened/streamed as a **direct browser GET**), invalidating the file-list query on upload/finalize success. Map the typed error codes (`FILE_TYPE_NOT_ALLOWED`/`FILE_TOO_LARGE` → the rejection reason; `FILE_SCAN_PENDING` → "scanning — not yet available"; `FILE_QUARANTINED` → "blocked by malware scan"; `FILE_NOT_PERMITTED` → hide/deny; `FILE_EXPIRED` → "no longer available"; `UPLOAD_AUTHORIZATION_EXPIRED` → "upload link expired — try again") per contracts/errors.md
- [X] T064 [P] Create `apps/web/src/pages/session/files-panel.tsx` — the in-room file panel: an **upload control** (keyboard-operable, RHF + Zod for the metadata — displayName/declaredType/declaredSize; shown only when the server signals the caller may upload) that calls `useAuthorizeUpload` → PUTs the bytes to the capability URL → `useFinalizeUpload`; a **file list** rendering **only** the files the caller may see (default-deny), each row showing its **access/scan/version state with a non-color cue** (icon + localized text, **not color alone**, FR-032/SC-013) in an `aria-live` region for state changes and keyboard-navigable; a **preview** affordance (calls `useIssueFileAccess` VIEW → opens the signed URL inline — audited server-side) and a **download** affordance (DOWNLOAD, shown only when the caller's `effectiveCapability` permits); a **version history** view (the current + prior versions for an authorized actor). All strings are `session.files.*` i18n keys (depends on T063)
- [X] T065 [US1] Extend `apps/web/src/pages/session/room.tsx` — render the `files-panel.tsx` in the session room (driven by `useFileList`); the upload + list + preview + version-history state is real (TanStack Query); the signed upload/preview capability calls are mocked at the fetch boundary in tests (no live storage). The panel is shown to permitted participants/hosts (not a join gate) (depends on T064)
- [X] T066 [P] Extend `apps/web/src/locales/en.ts` and `apps/web/src/locales/hi.ts` — add the `session.files.*` i18n keys (en + hi): the upload prompts (displayName/type/size labels, the upload button), the type/size-**rejection** reasons (`FILE_TYPE_NOT_ALLOWED`/`FILE_TOO_LARGE`), the access/denied states (`FILE_NOT_PERMITTED`/`FILE_SCAN_PENDING`/`FILE_QUARANTINED`/`FILE_EXPIRED`), the version labels ("Version N", "Current"), the preview/download affordance labels, and the expiry notices — **all** participant-facing file strings internationalized (FR-032/SC-013); niche-aware content arrives via the 011 template seam later

### Web tests

- [X] T067 [P] [US1] Create `apps/web/src/pages/session/files.test.tsx` (RTL + MSW from the generated OpenAPI; the signed upload-PUT / preview-download GET mocked at the fetch boundary) — **upload**: the keyboard-operable upload control authorizes → PUTs (mocked) → finalizes and the file appears in the list; a disallowed type/oversize surfaces the localized rejection reason (no upload); **default-deny list**: only the files the caller may see render (a non-granted file is **absent**); **preview vs download capability**: a VIEW-only file shows a preview affordance but **no** download; a DOWNLOAD file shows both; **version history**: the current + prior versions render for an authorized actor; **a11y**: the access/scan/version states use a **non-color cue** (icon + text) + are **announced** via `aria-live`, and the controls are keyboard-navigable (WCAG 2.2 AA, SC-013); **i18n**: all file strings are i18n keys (en + hi rendered, no hardcoded copy); the panel calls the **generated client** (not a bespoke fetch layer, Article XIX) (depends on T065, T066)

**Checkpoint**: The web file panel uploads (pre/in-meeting) + lists role-gated files (non-color cue + a11y) +
previews (audited) + shows version history over the generated client + MSW + mocked capability calls. **The
participant/host file UX is complete.**

---

## Phase 13: Frontend (admin) — file library + per-file access log + grant/revoke (host/admin), auditor read-only

**Purpose**: The admin file surface: list the org's files (lifecycle facts + status), open a per-file **access
log** (who viewed/downloaded/granted/revoked, when) + version history, **grant/revoke** access (host/admin), and
an **auditor read-only** view. Over `@repo/api-client` + MSW. Frontend can start against MSW once the admin
contract (T062) + the grants contract (T043) are regenerated.

### Admin implementation

- [X] T068 [P] Create `apps/admin/src/pages/files/index.tsx` — the file library page (alongside the existing `sessions`/`recordings`/`audit` pages): list the org's files via `@repo/api-client` `GET /orgs/:orgId/files` (lifecycle facts + status + the `QUARANTINED`/`EXPIRED_DELETED`/`legalHold` states surfaced with a **non-color cue**), open a per-file **access log** via `GET …/access-log` (every `file.*` event: who/action/when + the version history); offer **grant/revoke** (host/admin) via the public `POST /session/:meetingId/files/:fileId/grants` + `DELETE …/grants/:grantId` (per-role / per-user, capability VIEW|DOWNLOAD); an **auditor** sees a **read-only** view (no grant/revoke controls; restricted content gated — surfaced via the 403). Map the typed error codes (`FILE_QUARANTINED` → "blocked by malware scan"; `FILE_EXPIRED` → "deleted per retention policy"; `FILE_NOT_PERMITTED` → "not permitted") per contracts/errors.md. Register the route in the admin router alongside `sessions`/`recordings`/`audit`
- [X] T069 [P] Extend `apps/admin/src/locales/en.ts` and `apps/admin/src/locales/hi.ts` (if the admin app has locale files; else the shared admin i18n) — add the `files.*` keys (en + hi): the library column labels, the access-log labels (upload/version/view/download/grant/revoke/quarantine/expiry/deletion/denied), the status labels (ACTIVE/QUARANTINED/EXPIRED_DELETED/legal-hold), the grant/revoke actions (per-role/per-user, VIEW/DOWNLOAD), and the error messages

### Admin tests

- [X] T070 [P] [US3] Create `apps/admin/src/pages/files/files.test.tsx` (RTL + MSW from the generated OpenAPI) — the library renders the org's files with lifecycle facts + status (incl. a `QUARANTINED` row flagged, an `EXPIRED_DELETED` row shown as deleted with its access log intact) and calls the **generated client**; a file's **access log** renders every `file.*` event (who/action/when) + the version history; a host/admin **grants** (per-role + per-user, capability) and **revokes** (incl. a post-session revoke) via the generated client and the list reflects it; an **auditor** view is **read-only** (no grant/revoke controls; restricted-content gating surfaced); **no cross-org files** appear (MSW scoped to the org) (depends on T068, T069)

**Checkpoint**: The admin file library lists files + opens access logs + offers grant/revoke (host/admin) +
auditor read-only; no cross-org rows. **The admin oversight UX is complete.**

---

## Phase 14: Polish & Cross-Cutting Concerns

**Purpose**: The remaining cross-cutting suites (tenant isolation across every surface, attribution incl. guest +
departed-member, the audit-coverage assertion, the V2 extensibility design assertion), the i18n/a11y pass, the
deferred-dependency closure, and the final full gate. These span all stories.

- [X] T071 [P] Integration test `apps/api/test/files-tenant-isolation.spec.ts` (CRITICAL PATH, SC-010, FR-031) — no file / version / grant / listing / preview / download / access-log / chat-link of one org is visible or actionable by another across **every** surface: a HOST/admin of org B cannot upload-into / list / preview / download / grant / revoke / read-the-access-log of org A's file (404 `NOT_FOUND` / 403); a signed **upload** token minted in org A is rejected at the PUT when the file is org B's (cross-org, 403 `UPLOAD_TOKEN_INVALID`); a signed **access** token minted in org A is rejected at the content GET when the file is org B's (403); the storage **object key** is org-namespaced (`org/<orgId>/file/…`) so a key cannot address another org's blob; the admin library + access-log show **only** the caller's org; the chat-link adapter resolves `accessible:false` for a cross-tenant viewer (US7); the `TenantPrismaService` auto-scope (admin) + the raw-client org-claim scope (public) both hold (the 004–009 isolation pattern)
- [X] T072 [P] Integration test `apps/api/test/files-attribution.spec.ts` (SC-011, FR-030) — **guest accessor**: a **guest** (link-joiner without an account) granted a file previews/downloads it → the access is attributed to the **guest identity** (the `FileAccessEvent`/audit `actorType=GUEST` + `actorGuestId`), so every access identifies *who* opened the file (no anonymous, unattributable access); **departed-member grant**: a per-user grant for a member who then **leaves the org** (membership removed) **stops conferring access** — the `FilesAccessAuthorizer` re-resolves the subject's **active** membership at access time, so the departed member's `POST …/access` → 403 `FILE_NOT_PERMITTED` (the grant cannot outlive the membership/tenant scope); the file remains, the departed member cannot reach it; **opaque identity**: two files (and two versions) with the **same display name** never collide/shadow — access + audit reference the specific opaque `fileId`/`versionId` (FR-005)
- [X] T073 [P] Audit-coverage test `apps/api/test/files-audit-coverage.spec.ts` (FR-024/FR-025/FR-027) — assert **every** trust-relevant file action appears in the audit trail with actor-or-`SYSTEM`, target, action, `versionSequence` where applicable, capability where applicable, timestamp, and correlation id: `file.uploaded`, `file.version_added`, `file.viewed`, `file.downloaded`, `file.access_granted`, `file.access_revoked`, `file.quarantined` (SYSTEM/uploader), `file.expired`/`file.deleted` (SYSTEM), `file.access_denied`, `file.integrity_mismatch`, `file.upload_rejected`; assert a **list** is **NOT audited** and the **library/access-log reads are NOT audited** (no `file.read`/`file.listed`); assert the records are append-only (no edit/delete path) and carry **no file content** and **no signed-URL/storage credential** (FR-027); assert each `file.*` event lands **hash-chained** through the unchanged `AuditRecorder` (the 009 store) — the 004–008 audit-coverage pattern
- [X] T074 [P] Test `apps/api/test/files-extensibility.spec.ts` (the V2 design assertion, FR-017/Assumptions) — assert **no** co-editing/collaboration, structured-intake-authoring, or annotation/overlay table/field/endpoint/surface ships (the metadata accommodation only): the `FileAccessEventType` enum is **open** (a future annotation/co-edit event type would add additively — a design assertion / comment-anchored test), a future `FileAnnotation`/`FileEditSession` could FK a `FileVersion` (the unit) + reuse the `FileObjectStoragePort`/signed-URL/retention machinery without reshaping `File`/`FileVersion`/`FileAccessGrant`/`FileAccessEvent`, and an intake template/instance could reference a `File` by id without a column add; confirm no co-edit/annotation action exists in `FILE_ACTIONS`
- [X] T075 [P] Accessibility + i18n pass across the file surfaces (`apps/web/src/pages/session/files-panel.tsx` + `room.tsx` file controls; `apps/admin/src/pages/files/`): confirm the file list's access/scan/version states use a **non-color cue** (icon + text, not color alone) + are **announced** via `aria-live`, the upload + grant/revoke + preview controls are **keyboard-operable**, the surfaces meet **WCAG 2.2 AA**, and **all** participant-facing file strings (upload prompts, type/size-rejection reasons, access/denied states, version labels, expiry notices) are en+hi i18n keys (no hardcoded copy) — SC-013. Extend the existing a11y test sibling (the 006/008 `*-a11y.test.tsx` pattern) if a dedicated file is warranted (`apps/web/src/pages/session/files-a11y.test.tsx`)
- [X] T076 Update the **Deferred dependencies** closure note in [plan.md](./plan.md) (a short confirmation comment, not a re-litigation): the consumed seams (`ConsentGatePort` 012 — permissive safe default, hardened later by 011/012; `FileRetentionPolicyPort` 014 — safe expiry default + legal-hold honored; `FilePlanLimitsPort` 015 — safe allow-list/size default; the `MalwareScanPort` — pass-through stub, gate behavior identical with a real scanner; the `FILE_OBJECT_STORAGE_PORT` prod S3 binding — filesystem-fallback tonight; the `AuditRecorder` 009 — emit now, hash-chained now; 013 timeline — `FileAccessEvent` rows provide the data) and the **owned** capabilities populated/replaced (the 006 `FILE_LINK_PORT` stub → the real `FilesFileLinkAdapter`, T046/T047; the 009 evidence-pack `fileAccess` seam → populated, T049) are all in place and recorded. Confirm `FILE_ACTIONS` is added to the recorder allowlist (T015) and the migration sorts after `20260612030000_audit_hash_chain` (T005)
- [X] T077 Final full quality gate from repo root: `pnpm -r typecheck && pnpm -r lint && pnpm -r build` and the TEST gate `pnpm -r --workspace-concurrency=1 test` (the package suites run **sequentially** per the orchestrator's gate note — Article XVIII) — all green; `$env:DATABASE_URL` set to the dev DB for DB-hitting tests. Confirm the contract is regenerated + committed (`packages/api-client/src/schema.ts` reflects the `/session/:meetingId/files*`, `/files/:fileId/*`, and `/orgs/:orgId/files*` operations) and no `console.log`/`any` slipped in (lint-enforced). This is the binding stage-completion gate (depends on every prior task)

**Checkpoint**: All cross-cutting suites green (tenant isolation, attribution, audit coverage, extensibility),
a11y + i18n verified, deferred-dependency closure recorded, the final full gate green. **Feature 010 is
complete.**

---

## Dependencies & Execution Order

### Phase dependencies

- **Setup (Phase 1)**: no dependencies — can start immediately.
- **Foundational (Phase 2)**: depends on Setup — **BLOCKS every user story** (schema, tenant registration, the
  `FILE_ACTIONS` catalog + the `file:read` RBAC permission + recorder allowlist, the error codes, the object-storage
  + malware-scan ports, the consent/retention/plan-limits ports, the pure retention predicate, and the shared
  `FilesAccessAuthorizer` + the test harness).
- **US1 (Phase 3)**: depends on Foundational. The secure-upload spine — every later story composes on it.
- **US6 (Phase 4)**: depends on US1 (the scan kickoff is wired into the US1 `finalize`; this phase hardens +
  proves the PENDING/PASSED/FAILED gate that **overrides grants**). Sequenced **before** access/grants so the gate
  guards them.
- **US2 (Phase 5)**: depends on US1 (a finalized file) + US6 (the scan-PASSED gate the access decision consults).
- **US3 (Phase 6)**: depends on US2 (grants compose on the access path; revocation's in-flight-URL-stops-working
  is enforced by the US2 serve re-check).
- **US7 (Phase 7)**: depends on US1/US2/US6 (the `FilesAccessAuthorizer` + the file state it consults) — the chat
  adapter delegates the access decision to the same authorizer.
- **Evidence-pack population (Phase 8)**: depends on US2 (the `FileAccessEvent` emission) + Foundational (the
  `FILE_ACTIONS` allowlist).
- **US4 (Phase 9)**: depends on US1 (the upload/finalize) + US6 (per-version scan) + US2 (the access path serves a
  specific version) + US3 (grant continuity across versions).
- **US5 (Phase 10)**: depends on US1 (a finalized file + its blobs) + US4 (versions to delete) + US2 (the
  expired/integrity access branches the serve path enforces).
- **Admin (Phase 11)**: depends on US1–US5 (the lifecycle facts + the access-log events the library/access-log
  read).
- **Frontend web (Phase 12)**: depends on US1+US2 client regen (T029/T038). Can start against MSW once they land.
- **Frontend admin (Phase 13)**: depends on US3 + admin client regen (T043/T062). Can start against MSW once they
  land.
- **Polish (Phase 14)**: depends on all desired stories + frontends being complete; T077 is the final gate.

### User-story dependencies

- **US1 (P1)**: after Foundational — no dependency on other stories (the spine).
- **US6 (P1)**: after US1 — the malware-scan gate that **overrides grants**; sequenced before access/grants.
- **US2 (P1)**: after US1 + US6 — default-deny access behind the scan gate.
- **US3 (P1)**: after US2 — grant/revoke composes on the access path.
- **US7 (P1)**: after US1/US2/US6 — delegates the access decision to the shared authorizer.
- **US4 (P2)**: after US1 + US6 + US2 + US3 — versioning preserves history + grant continuity.
- **US5 (P1)**: after US1 + US4 + US2 — server-authoritative retention + the integrity-on-serve path.

### Within each user story

- API test tasks are written **first** and MUST fail before implementation (Article XV).
- DTOs/mappers before services; services before controllers; controllers before client regen.
- The shared `FilesAccessAuthorizer` (Foundational) is the single source of truth for the access decision — the
  serve, the list, the grant-bounded issuance, and the chat-link adapter all consult it (never a duplicated check).
- Core implementation before integration; story complete before moving to the next priority.

### Parallel opportunities

- All Setup tasks marked [P] run in parallel.
- Within Foundational, the database / shared / API-foundation / cross-feature-port / authorizer tracks run in
  parallel after their internal ordering (see Parallel Examples).
- Once Foundational completes, US1 must land first, then US6 (the gate), then US2; US3 ∥ US7 can proceed in
  parallel after US2 (different surfaces); the evidence-pack population (Phase 8) runs after US2 in parallel with
  US3/US7; US4 → US5 follow; the Admin phase follows US5.
- Frontend web (after T029/T038) and Frontend admin (after T043/T062) run in parallel with each other and with the
  later backend stories.
- All [P] tests within a story run in parallel.

---

## Parallel Examples

```text
# Phase 2, after T005 (migration) + T009 (shared barrel) land — independent foundational tracks:
Track A: T006 → T007                       (tenant registration + test, packages/database)
Track B: T008 → T009 → T010                (shared FILE_ACTIONS catalog + file:read RBAC + tests, packages/shared)
Track C: T011, T012, T013, T014 → T015     (error codes / object-storage port / malware-scan port / file audit
                                            constructors; T015 widens the runtime recorder allowlist after T014)
Track D: T016, T017 → T019                 (consent/plan-limits ports; retention port + pure predicate test)
Track E: T018 → T020                       (the shared FilesAccessAuthorizer + its unit test + the test harness)

# Phase 3 (US1): the upload suite + the rejection suite in parallel, before implementation:
T021 us1-files-upload | T022 us1-files-upload-rejection

# Phase 5 (US2): the access suite + the bypass suite in parallel:
T033 us2-files-access | T034 files-access-bypass

# Phase 10 (US5): the retention suite + the legal-hold suite + the integrity suite in parallel:
T052 us5-files-retention | T053 us5-files-legal-hold | T054 files-integrity

# Phase 12 web: the hook + panel + locales in parallel before room.tsx wiring:
T063 use-files | T064 files-panel | T066 locales  → then T065 room → T067 test

# Phase 14: the cross-cutting suites in parallel:
T071 tenant-isolation | T072 attribution | T073 audit-coverage | T074 extensibility | T075 a11y/i18n

# Story-level parallelism after the MVP slice (US1→US6→US2) completes (if capacity allows):
Developer A: Phase 6 (US3) → Phase 9 (US4) → Phase 10 (US5) | Developer B: Phase 7 (US7) + Phase 8 (evidence-pack) | Developer C: Phase 11 (admin)
```

---

## Implementation Strategy

1. **Foundation first** (Phases 1–2): the env vars, the additive schema + migration (**after 009**) + tenant
   registration, the shared `FILE_ACTIONS` catalog + the `file:read` RBAC permission, the error codes + the
   `FILE_OBJECT_STORAGE_PORT` filesystem-fallback (encrypt-at-rest) + the `MalwareScanPort` pass-through stub + the
   file audit constructors + the recorder allowlist, the consent/retention/plan-limits ports with safe defaults,
   the pure retention predicate, and the **shared `FilesAccessAuthorizer`** + the test harness — nothing
   downstream works without it.
2. **The secure-file spine = US1 → US6 → US2 → US3 → US7 + the evidence-pack population** (Phases 3–8, the MVP
   slice): secure default-invisible upload via the signed/scoped/single-use/expiring authorization into
   encrypt-at-rest storage (US1, default-deny by construction); then the malware-scan gate that **overrides
   grants** (US6, the security boundary — sequenced before access so a grant can never beat a pending/failed
   scan); then default-deny role+per-user grants with capability VIEW|DOWNLOAD + preview/download with per-access
   audit (US2); then grant + revocation incl. post-session + the in-flight-URL-stops-working (US3); then the real
   `FilesFileLinkAdapter` replacing 006's stub (US7) + the evidence-pack `fileAccess` population through 009's
   unchanged recorder. Tenant isolation + attribution are woven through every surface as it is built. Stop, run
   the SC-001/002/003/004/005/008/009 suites + the access-bypass + the chat-link drop-in suites, validate. **This
   is the demoable MVP backend** ("secure upload + malware-gated + role-gated logged access + revocable + chat-link
   resolves real access").
3. **Versioning + lifecycle = US4 → US5** (Phases 9–10, V1): versioned uploads preserving history with per-version
   hash/scan + grant continuity (US4, SC-006); then the server-authoritative idempotent retention/expiry deletion
   honoring legal hold + the safe default + the integrity-check-on-serve unreadable path (US5, SC-007/SC-012,
   Articles IX/X). The sweeper is invoked directly in tests (the harness skips `ScheduleModule.forRoot()` under
   `NODE_ENV==='test'`). **This completes the data-lifecycle backbone.**
4. **Admin oversight = the file library + access-log** (Phase 11, V1): the `@OrgScoped` library + per-file
   access-log read + auditor read-only (FR-014). **This completes the V1 backend.**
5. **Frontend + admin** (Phases 12–13): the web file panel (upload pre/in-meeting, role-gated list with a non-color
   cue + a11y, preview, version history) over the generated client + MSW + mocked capability calls, then the admin
   file library + access-log + grant/revoke (host/admin) + auditor read-only.
6. **Polish** (Phase 14): the tenant-isolation + attribution + audit-coverage + extensibility suites, the
   i18n/a11y pass, the deferred-dependency closure, and the final full gate (T077).
7. **Every phase ends green**: `pnpm -r typecheck && pnpm -r lint && pnpm -r build` + the sequential TEST gate
   `pnpm -r --workspace-concurrency=1 test` (Article XVIII) — T077 is the final full-gate run.

Explicitly **deferred** (spec Out of Scope / Assumptions — not built here, documented seams): **document
co-editing / real-time collaboration and structured intake-packet authoring** (V2 — the `FileVersion`-as-unit +
the open `FileAccessEventType` enum + a future `FileAnnotation`/`FileEditSession` FK are *designed to accommodate*
them additively, FR-017/Assumptions — proven by T074; **no** co-edit/intake-builder surface ships);
**annotations/overlays on a document** (V2, related to 005's annotation V2 — not built); the **production
in-region S3 object-storage adapter** (behind the `FILE_OBJECT_STORAGE_PORT` — filesystem-fallback used tonight);
the **real malware scanner** (behind `MalwareScanPort` — pass-through stub used tonight, the gate behavior
identical). Cross-feature **seams** consumed with safe defaults and replaced (not rebuilt) when their owning
feature lands: **012** consent via `ConsentGatePort` (permissive safe default — 012 owns the consent
content/capture/records; this feature honors a `BLOCKED` verdict where a workflow requires consent before
exchange, and **011** composes the real consent-before-file step once 012 lands); **014** retention value + legal
hold via `FileRetentionPolicyPort` (safe expiry default + `legalHold` honored; 014 owns the retention-value config
UI + hold administration — this feature owns the *enforcement*); **015** plan-tier storage/size quota via
`FilePlanLimitsPort` (safe allow-list/size default; 015 owns plan/quota management); **009** audit backbone
(events through the **unchanged** `AuditRecorder` — the live hash-chained store — the same `file.*` events flow
through the chain + the BEFORE UPDATE/DELETE triggers DB-harden the append-only `FileAccessEvent` rows, delivered
in this feature's migration tail per the 009 precedent); **013** session timeline (the `FileAccessEvent` rows
carry actor/target/version/action/timestamp/correlation; no timeline view built here).

This feature **OWNS** files, the file object store, per-file grants, the per-version integrity hash, and file
retention/legal-hold enforcement (the first feature to introduce them). Per the orchestrator's owned-capability
rule it **REPLACES the 006 `FileLinkPort` stub** (the real `FilesFileLinkAdapter` so a chat file-link resolves
real, default-deny-at-the-owner access — T046/T047, proven by T044/T045) and **POPULATES the 009 evidence-pack
`fileAccess` seam** (composed from this feature's `FileAccessEvent` rows, pack shape unchanged — T049, proven by
T048). It is a **NEW `FilesModule`** (a 008 **sibling** under `apps/api/src/files/`, the feature-006 `ChatModule`
/ feature-008 `RecordingModule` pattern, NOT a `chat/` or `recording/` extension) that **REUSES** the
`AuditRecorder` port (the live 009 store — `file.*` emits unchanged), the public token-in-handler pattern (the
`org`-claim-scoped raw `PrismaClient`), the `@OrgScoped`/`TenantPrismaService` + `@RequirePermission('file:read')`
admin-read pattern, the existing `TokenService`/`jose` key (the signed upload + access capability URLs — no new
crypto scheme), Node `crypto` (each version's `contentHash` + the filesystem adapter's AES-256-GCM — no new
dependency), the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` + guarded-`updateMany` sweeper shape (006/008), and
the `AppException` typed-error envelope — rather than duplicating any of it. The **only** changes to existing
modules are: repoint the `ChatModule` `FILE_LINK_PORT` binding to `FilesFileLinkAdapter` (T047 — `chat.service.ts`
unchanged), populate the `EvidencePackService` `fileAccess` section (T049 — pack shape unchanged), widen the
recorder allowlist + the shared audit union (T015/T008), add the error codes (T011), and add the `file:read`
permission (T009).

---

## Acceptance-criteria → test-task traceability (Article XV)

| Spec criterion | Covered by |
|---|---|
| US1-AS1 (authorized member → signed/scoped/single-use/expiring upload authorization) | T021, T022 |
| US1-AS2 (completed upload → meeting-linked, org-scoped, encrypt-at-rest, metadata recorded) | T021 |
| US1-AS3 (fresh upload, no grants → not visible to a non-granted participant; default-deny) | T021, T033 |
| US1-AS4 (upload → audit records who/which-file/which-meeting/when) | T021, T073 |
| US1-AS5 (org A uploads → org B can never list/preview/download/audit it) | T021, T071 |
| US1-AS6 (pre- and in-meeting upload both supported + governed identically) | T021 |
| US2-AS1 (granted → file visible + previewable) | T033 |
| US2-AS2 (DOWNLOAD grant downloads; VIEW-only grant preview-yes/download-no — capability) | T033 |
| US2-AS3 (non-granted → list/preview/download all denied; cannot discover) | T033, T034 |
| US2-AS4 (any preview/download → audit records who/which-file/which-version/when) | T033, T073 |
| US2-AS5 (another-org participant → nothing; tenant isolation) | T033, T071 |
| US2-AS6 (preview is audited as an access like a download — not a back door) | T033 |
| US3-AS1 (grant per-role / per-user takes effect + recorded) | T039 |
| US3-AS2 (revoke → user can no longer list/preview/download) | T039 |
| US3-AS3 (post-session revoke still applies) | T039 |
| US3-AS4 (already-issued signed access URL stops working on revoke) | T039, T034 |
| US3-AS5 (grant + revoke recorded — actor/target/file/capability/when) | T039, T073 |
| US3-AS6 (already-downloaded copy cannot be recalled — limit stated) | T039 |
| US4-AS1 (new version → prior versions preserved + retrievable; new becomes current) | T050 |
| US4-AS2 (new version → change recorded; own blob/integrity-hash/scan result) | T050 |
| US4-AS3 (current version served by default; prior versions retrievable by authorized) | T050, T051 |
| US4-AS4 (grant continues to apply across versions — no silent loss/widen) | T050, T051 |
| US4-AS5 (an accessed version → audit identifies which version) | T050, T033 |
| US5-AS1 (past expiry/retention → inaccessible + encrypted blob removed, server-side) | T052, T055 |
| US5-AS2 (re-run → idempotent; deleted exactly once; no-op; missed-tick recovers) | T052, T055 |
| US5-AS3 (legal hold → not deleted past retention) | T053, T055 |
| US5-AS4 (hold lifted → deletable on next run) | T053, T055 |
| US5-AS5 (expiry/deletion recorded under the policy/hold state) | T052, T053, T073 |
| US5-AS6 (server-authoritative — client never controls deletion truth) | T052 |
| US6-AS1 (pending scan → not accessible to anyone incl. grant-holder) | T030 |
| US6-AS2 (passed → openable per the grant model) | T030, T033 |
| US6-AS3 (failed → quarantined, never served, overrides any grant, recorded) | T030 |
| US6-AS4 (new version independently scanned; clean prior does not bless new) | T030, T050 |
| US6-AS5 (gate behavior identical under the stub and a real scanner) | T030 |
| US7-AS1 (chat reference renderable to any chat viewer who sees the message) | T044, T045 |
| US7-AS2 (granted chat viewer → accessible:true; can open via the file path) | T044, T045 |
| US7-AS3 (non-granted chat viewer → renderable:true, accessible:false; default-deny at owner) | T044, T045 |
| US7-AS4 (revoked/expired/quarantined → accessible:false; tracks the file's state) | T044, T045 |
| US7-AS5 (cross-tenant chat viewer → accessible:false; tenant isolation) | T044, T045, T071 |
| US7-AS6 (decision resolved here by the owner; chat unchanged, stores only the reference) | T045, T047 |
| Edge: upload authorization expires before completion → rejected; no stale credential | T022 |
| Edge: disallowed type/oversize → rejected, nothing stored, localized reason | T022 |
| Edge: access while scan pending → denied (even a grant-holder) | T030 |
| Edge: scan fails after a grant issued → quarantine overrides the grant | T030 |
| Edge: revocation race — in-flight signed URL stops working | T039, T034 |
| Edge: expiry vs legal hold — hold wins while active; deletable once lifted | T053 |
| Edge: idempotent deletion / double lifecycle run | T052, T055 |
| Edge: new version while a prior is downloading — history preserved, prior retrievable | T050 |
| Edge: grant references a user later removed from the org → stops conferring access | T072 |
| Edge: chat link for a no-longer-existing/expired/quarantined file → renders, not accessible | T045 |
| Edge: guest/participant attribution on access | T072 |
| Edge: two files/versions with the same name → opaque identity, never collide | T072 |
| Edge: cross-tenant on any surface → denied/404/accessible:false | T071 |
| Edge: storage blob integrity mismatch on serve → unreadable, not corrupt bytes | T054, T057 |
| Edge: consent-required workflow before 012 → permissive safe default seam | T021 (consent gate consulted), T076 |
| SC-001 (secure default-invisible upload: signed/scoped/expiring/single-use; encrypt-at-rest; org-scoped) | T021, T071 |
| SC-002 (type/size enforcement: violators rejected, nothing stored; conformers succeed) | T022 |
| SC-003 (malware gate: pending blocks all incl. grant-holder; fail quarantines/overrides grant; pass opens; stub ≡ real) | T030 |
| SC-004 (controlled access + per-access audit: capability granularity; non-granted blocked; every access hash-chained) | T033, T034 |
| SC-005 (grant + revocation incl. post-session; already-issued URL stops working; recorded) | T039, T034 |
| SC-006 (versioning preserves history: prior retrievable; current default; per-version hash/scan; grant continuity) | T050 |
| SC-007 (server-authoritative lifecycle: inaccessible + blob removed; idempotent; legal hold; recorded) | T052, T053, T055 |
| SC-008 (evidence-pack fileAccess populates; pack shape unchanged) | T048, T049 |
| SC-009 (chat file-link resolves real default-deny access: granted/non-granted/revoked/cross-tenant) | T044, T045 |
| SC-010 (zero cross-org exposure across every file surface) | T071 |
| SC-011 (attribution incl. guest; per-user grant does not outlive membership) | T072 |
| SC-012 (integrity of served bytes: mismatch → unreadable, not corrupt bytes) | T054, T057 |
| SC-013 (file surfaces accessible + internationalized — non-color cue, keyboard, en+hi) | T067, T070, T075 |
| SC-014 (no file blobs in the repository — gitignored blob dir; tests write only there) | T021, T001 |
| FR-002 (signed/scoped/single-use/expiring upload authorization; expired refused) | T021, T022 |
| FR-003 (encrypt-at-rest behind the object-storage seam; org-namespaced; never committed) | T021, T071 |
| FR-007 (pending scan = not accessible to anyone incl. grant-holder) | T030 |
| FR-008 (failed scan quarantines — never served, overrides any grant) | T030 |
| FR-012 (revocation effective for not-yet-completed accesses — issued URL stops working) | T039, T034 |
| FR-018 (per-version integrity hash; mismatch-on-serve = unreadable) | T054, T057, T050 |
| FR-020 (server-authoritative idempotent retention/expiry delete; safe default) | T052, T055, T056 |
| FR-022 (legal hold overrides retention; deletable once lifted) | T053, T055 |
| FR-026 (file.* events populate the evidence-pack fileAccess section; no reshape) | T048, T049 |
| FR-028 (real FileLinkPort adapter: renderable always; accessible per grant; default-deny at owner) | T044, T045, T046 |
| FR-029 (chat-link decision reflects the file's current state; decided without chat) | T045, T046 |
| FR-030 (attribution incl. guest; grant does not outlive membership) | T072 |
| FR-031 (every file surface tenant-scoped; no cross-org action/observation) | T071 |

---

## Notes

- [P] tasks = different files, no dependency on an incomplete task.
- [Story] label maps each task to its user story for traceability; Setup/Foundational/Evidence-pack/Admin/
  Frontend-consolidation/Polish carry no story label (per the checklist format), except the consolidated frontend
  + admin tasks which are tagged by the story whose surface they implement.
- Every user story is independently completable and testable; API test tasks are written first and must fail
  before implementation (Article XV). The **security-boundary critical paths** carry negatives: **(a)** the secure
  default-invisible upload + the type/size rejection + the expiring single-use authorization (default-deny by
  construction; expired/disallowed refused with nothing stored), **(b)** the malware-scan gate (PENDING blocks
  everyone incl. a grant-holder; FAILED quarantines/overrides any grant; PASSED opens; per-version; backend-
  independent), **(c)** the default-deny access + per-access audit (capability VIEW-vs-DOWNLOAD; non-granted
  blocked + cannot discover; every access hash-chained; serve re-verifies token + live grant/scan/expiry),
  **(d)** grant + revocation incl. post-session + the already-issued-URL-stops-working (per-role + per-user;
  recorded), **(e)** the real chat-file-link resolution (granted/non-granted/revoked/expired/quarantined/cross-
  tenant; decided by the file owner; chat unchanged), and **(f)** tenant isolation across every surface; plus the
  server-authoritative idempotent retention + legal hold, the integrity-on-serve unreadable path, the evidence-pack
  population, and attribution (guest + departed-member).
- Backend → `@repo/api-client` regeneration → frontend is a binding order (Articles XI/XIX); frontends consume
  `@repo/api-client` only and mock HTTP from the generated OpenAPI via MSW (Articles XIX/XX). The signed
  **upload-PUT** and the signed **preview/download GET** are **direct browser calls to capability URLs**
  (presigned-style, like 008's media URL) — **not** generated-client calls (the Article XIX note in
  contracts/README.md), so they carry no client binding and are mocked at the fetch boundary in tests. The
  retention **sweeper has no HTTP surface** (server-scheduled, Article X) and carries no client-regen step; US6,
  US7, US4, the evidence-pack phase carry their regen only when they add an endpoint (US1 → T029; US2 → T038;
  US3 → T043; the admin phase → T062; US6/US7/US4/evidence-pack add no new operation).
- This feature is a **NEW `FilesModule`** (a 008 **sibling** under `apps/api/src/files/`, the feature-006
  `ChatModule` / feature-008 `RecordingModule` pattern, NOT a `chat/` or `recording/` extension — because files add
  a new resource tree (files, versions, grants, upload authorizations, an access trail) + a retention sweeper + an
  object store, so a sibling module keeps `chat/`/`recording/` focused): it **REUSES** the `AuditRecorder` port
  (the live 009 hash-chained store — `file.*` emits through the **unchanged** recorder), the public token-in-handler
  pattern (the `org`-claim-scoped **raw** `PrismaClient`), the `@OrgScoped`/`TenantPrismaService` +
  `@RequirePermission('file:read')` admin-read pattern, the existing `TokenService`/`jose` key (the signed upload +
  access capability URLs — **no new crypto scheme**), Node `crypto` (each version's `contentHash` + the filesystem
  adapter's AES-256-GCM — **no new dependency**), the `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` +
  guarded-`updateMany` sweeper shape (006/008), and the `AppException` typed-error envelope — rather than
  duplicating any of it.
- The **malware-scan gate is a security boundary** (FR-006/FR-007/FR-008): PENDING = not accessible to **anyone**
  (incl. a grant-holder), FAILED = QUARANTINED (never served, **overriding** any grant), PASSED = accessible per
  grants. The gate is decided in the shared `FilesAccessAuthorizer` (it checks the version `scanStatus` / the file
  `lifecycleState` **before** the grant) + the finalize transition, **not** the adapter — so the safety guarantee
  is identical whether the port is the dev/test stub or a real production scanner (proven by T030).
- **Default-deny at the data-access layer** (Articles I/VI; FR-009/FR-014): every access decision (list / preview /
  download / grant / revoke / chat-link-resolve) is made server-side by the **single** `FilesAccessAuthorizer`
  (file ACTIVE + version scan-PASSED + not expired + same org + a non-revoked grant ≥ capability; anything
  ambiguous ⇒ deny + audit), so a crafted request cannot bypass it. The serve path **re-verifies** the signed
  access token + the **live** grant/scan/expiry on every fetch — so a revoked grant's in-flight URL **stops
  working** (FR-012) and a forged/expired/cross-file/cross-org token presented directly is refused + recorded.
- The signed **upload** and **access** URLs are HS256 capability JWTs minted with the **existing**
  `TokenService`/`jose` key (the 002/004/008 capability-URL pattern — **not** a new crypto scheme); only the
  **token HASH** is stored on the `FileUploadAuthorization` (the 002 join-link rule — a leaked DB row cannot be
  replayed); the upload authorization is **single-use + expiring** (a stale write credential never lingers).
- **Retention/expiry is server-authoritative + idempotent** (Article X): the sweeper claims due files
  (`ACTIVE` AND (`retentionDueAt`/`expiresAt` <= now) AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in
  bounded batches and deletes each version's blob via a shared guarded primitive → exactly-once; a
  re-run/overlap/missed-then-recovered tick never double-deletes/errors/resurrects; a **legal hold suppresses**
  deletion (delays, never cancels); the record/metadata **survive** blob deletion (only `storageKey`/`sizeBytes`
  are nulled + the lifecycle flips). The sweeper is invoked **directly** (`sweepDueFiles()`) in tests — the harness
  skips `ScheduleModule.forRoot()` under `NODE_ENV==='test'`, so a `@Cron` never fires in the suite.
- The object store is the **filesystem-fallback** adapter at a temp dir (real AES-256-GCM encrypted files — so
  encrypt-at-rest placement + the re-hash integrity check run against **real** bytes), the `MalwareScanPort` is a
  driveable test stub (PENDING/PASSED/FAILED), and `FILE_RETENTION_SWEEP_ENABLED=false` — the gates need no
  running scanner, live cloud storage, or scheduler (quickstart §2). **No file blob is ever committed to the
  repository** (the blob dir is gitignored; tests write blobs only there — SC-014).
- This feature **OWNS** files and **populates/replaces the earlier-feature seams**: it provides the real
  `FilesFileLinkAdapter` and **repoints the 006 `ChatModule` `FILE_LINK_PORT` binding** (T047 — `chat.service.ts`
  unchanged; the `FileLinkPort` interface unchanged, Article XI), and it **populates the 009 evidence-pack
  `fileAccess` section** from its `FileAccessEvent` rows (T049 — the pack shape unchanged, FR-026). All other
  dependencies are forward (later-feature-owned) and consumed with safe defaults via ports / the existing
  `AuditRecorder` (the live 009 hash-chained store).
- Standing decisions recorded: secure upload via **signed, scoped, single-use, expiring** capability URLs (the
  existing `TokenService` key) into an **encrypt-at-rest** object store behind `FILE_OBJECT_STORAGE_PORT` (S3 in
  prod, **filesystem-fallback** for dev/tests, AES-256-GCM, **never committed**); **malware scan via
  `MalwareScanPort`** (pass-through stub in dev, the gate behavior identical with a real scanner); **default-deny**
  role-gated visibility (RBAC + per-file/per-user grants, capability VIEW|DOWNLOAD, revocable incl. post-session);
  **versioned** uploads preserve history; **server-authoritative idempotent expiry/retention deletion honoring
  legal hold** (014 owns the value + hold administration, this feature owns enforcement); **every file
  access emits `file.*` through the hash-chained `AuditRecorder` (009)** — populating the evidence-pack
  `fileAccess` seam; **the real chat file-link adapter replaces 006's stub** (renderable + accessible-per-grant,
  default-deny at the file owner); **co-editing/collaboration, structured intake authoring, and
  annotations/overlays = V2** (metadata designed to accommodate, not built).
- Commit after each task or logical group; stop at any checkpoint to validate a story independently.
