# Implementation Plan: Files & Document Workflow

**Branch**: `010-files` | **Date**: 2026-06-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/010-files/spec.md`

## Summary

Feature 010 lets practitioners and clients **exchange documents tied to a meeting**
with the tight access control regulated workflows demand. A file in VideoMeet is
never "just a download link": it is **owned**, **scoped to a meeting and an
organization**, **visible only to roles/people explicitly granted access**,
**encrypted at rest**, **scanned before anyone can open it**, **versioned so
history is preserved**, **revocable after the session**, and **deleted on a
server-decided schedule** that honors legal hold. Every view/download records
**who opened which version, when** in the tamper-evident audit trail.

**This feature OWNS files** in VideoMeet — three concrete build-order obligations
follow, each discharged here:

1. **It replaces feature 006's `FileLinkPort` stub.** Chat (006) stores only a
   `ChatMessage.fileRef` and resolves access through `FILE_LINK_PORT`, whose safe
   default `UnavailableFileLinkAdapter` returns `{renderable:true, accessible:false}`
   ("a chat link confers nothing on its own — default-deny at the file owner",
   documented "When 010 lands it REPLACES the binding"). This feature provides the
   **real adapter** (`FilesFileLinkAdapter`) so a chat file-link resolves to
   **real, per-viewer access**: the reference still renders; whether *this* viewer
   may open it is decided **here** by the file's grants + the malware-scan and
   expiry gates + tenant scope — **never** by chat. The `FileLinkPort` interface is
   consumed **unchanged**; the binding in `ChatModule` is repointed (Article XI).

2. **It populates feature 009's evidence-pack `fileAccess` seam.** Audit (009)
   reserved a **present-but-empty `fileAccess` section** in the session evidence
   pack (`EvidencePackService` returns `fileAccess: []`) and the pack is final now.
   This feature emits the full set of `file.*` actions through the **unchanged**
   shared `AuditPort` / `AuditRecorder`, so each is **hash-chained** by 009 and the
   pack's `fileAccess` section **populates with no pack reshape** — adding
   `FILE_ACTIONS` to the shared catalog + the recorder's runtime allowlist, and
   composing the section from this feature's append-only `FileAccessEvent` rows for
   the session.

3. **It reuses feature 008's secure-storage pattern.** Recording (008) stores
   media bytes behind `ObjectStoragePort` — the S3-compatible (AWS Mumbai) adapter
   in prod, the `FilesystemObjectStorageAdapter` (AES-256-GCM ciphertext under a
   gitignored dir, idempotent `delete`) in dev/tests. File **blobs** live behind the
   **same kind of seam** with the same encrypt-at-rest guarantee; **no file blob is
   ever committed to the repository**. This feature provides its own
   `FILE_OBJECT_STORAGE_PORT` binding to a `FilesystemObjectStorageAdapter` (the 008
   shape exactly), org-namespaced keys, encrypt-at-rest, idempotent delete.

**This is a new sibling module (`FilesModule`)**, exactly the relationship
`apps/api/src/recording/` (008), `apps/api/src/chat/` (006), and
`apps/api/src/breakout/` (007) have. It **reuses, does not redefine**, the
established seams: the `AuditRecorder` port (AuditModule); the **public
token-in-handler** pattern for participant/host surfaces (the 002 `meeting_host`/
`guest_session` token verified in-handler, scoped by the token's `org` claim via
the RAW `PrismaClient` — the 004/006/008 split) for upload-authorize / upload-
finalize / list / preview / download / grant / revoke; `@OrgScoped` +
`TenantPrismaService` + `@RequirePermission` for the admin file-library / access-log
read and legal-hold/retention administration *honoring*; the `AppException` typed
error envelope; the signed-expiring-URL mechanism (an HS256 JWT minted with the
existing `TokenService`/`jose` key — the 002/004/008 capability-URL pattern, NOT a
new crypto scheme); the `@nestjs/schedule` retention sweeper (mirrors 008's
`RecordingRetentionSweeper` / 006's `ChatRetentionSweeper` exactly: claim due rows
with `FOR UPDATE SKIP LOCKED`, exactly-once guarded transition, honor legal hold);
Node `crypto` `createHash('sha256')` for each version's integrity hash (no new
dependency).

**New control surface** is a small set of REST endpoints: a `/session/:meetingId/files`
surface (upload-authorize, upload-finalize, list-for-meeting, grant, revoke — all
PUBLIC token-in-handler) and a `/files/:fileId` surface (the signed upload-target
PUT the authorize URL points at, the signed preview/download GET the access URL
points at — capability URLs verified server-side on every call), plus an
`/orgs/:orgId/files` admin surface (the file library + per-file access-log read,
`@OrgScoped` + `recording`-style `file:read`). **New persistence is additive only**:
`File` (meeting-linked, org-scoped, owner/name/declared-type/current-version pointer
+ expiry/retention/legal-hold + lifecycle state), `FileVersion` (one immutable
revision: own storage ref, own integrity hash, own malware-scan result, who/when),
`FileAccessGrant` (per-role OR per-user authorization carrying a capability VIEW|
DOWNLOAD, grantor, revocation), `FileUploadAuthorization` (a signed, scoped,
single-use, expiring upload target — the durable basis the upload-finalize
re-checks), and `FileAccessEvent` (the append-only access record: upload / version /
view / download / grant / revoke / quarantine / expire / delete / denied). Plus
enums. **No existing model is rewritten** — only back-relations are added to
`Organization` and `Meeting`. The consent gate (012), retention value + legal-hold
(014), plan-tier storage/size quota (015), the production S3 adapter (008's port),
and the real malware scanner (`MalwareScanPort`) are all consumed via ports / the
existing interface with safe defaults and recorded under **Deferred dependencies**.
**Document co-editing/collaboration, structured intake-packet authoring, and
annotations/overlays are V2 and NOT built** — the version/metadata model is designed
to accommodate them without reshape.

## Technical Context

**Language/Version**: TypeScript 5.9 (repo strict config — `strict`,
`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`,
`useUnknownInCatchVariables`, `verbatimModuleSyntax`; **no `any`**). Node.js 24 LTS.
Backend ESM (`"type": "module"`, module NodeNext).

**Primary Dependencies**: NestJS 11 (ESM, NodeNext) · Prisma 7.8 +
`@prisma/adapter-pg` (the `File`/`FileVersion`/`FileAccessGrant`/
`FileUploadAuthorization`/`FileAccessEvent` models are additive) · `@nestjs/swagger`
→ OpenAPI 3.1 (upload-authorize/finalize, list, grant/revoke, the signed PUT/GET,
admin library/access-log) · `class-validator` / `class-transformer` DTOs (global
`ValidationPipe` whitelist+forbidNonWhitelisted) + **Zod** for any external
storage/scanner/webhook payloads (FR boundary validation) · `jose` (the existing
`TokenService` — the signed **upload-target** URL and the signed **access** URL are
HS256 JWTs minted with the existing key, the 002/004/008 capability-URL pattern, NOT
a new crypto scheme) · Node `crypto` (built-in — `createHash('sha256')` over the
PLAINTEXT bytes for each version's `contentHash`; AES-256-GCM in the filesystem
storage adapter; no new dependency) · `@nestjs/schedule` (the retention `@Cron`
sweeper, mirrors 006/008) · Pino structured logs with PII/secret redaction
(filenames may carry PII → redacted; the signed URLs / storage keys / tokens are
redacted; `console.log` not used). Frontend: React 19 + Vite, react-router v7,
TanStack Query v5 over `@repo/api-client`, RHF + Zod for upload metadata,
react-i18next (en + hi). **No new runtime dependency is introduced.** Object
storage: a `FILE_OBJECT_STORAGE_PORT` whose default binding is the
`FilesystemObjectStorageAdapter` (encrypt-at-rest, gitignored dir — the 008 shape);
the S3-compatible (AWS Mumbai) adapter is the production binding behind the same
port, **not built tonight**.

**Storage**: PostgreSQL 17 via Prisma. **Additive models only**: `File`,
`FileVersion`, `FileAccessGrant`, `FileUploadAuthorization`, `FileAccessEvent`, and
enums `FileLifecycleState`, `FileScanStatus`, `FileAccessCapability`,
`FileGrantSubjectType`, `FileAccessEventType`, `FileDeletionReason`. The file
**blob bytes** live in the object store (filesystem-fallback in dev/tests, S3 in
prod), **never** in Postgres; the DB holds only metadata + storage references + the
grant/access records. No existing model is rewritten; back-relations are added to
`Organization` and `Meeting`. See [data-model.md](./data-model.md).

**Testing**: Vitest 4. API: black-box over a booted Nest app
(`apps/api/test/helpers.ts`) against the dev Postgres (`DATABASE_URL` →
`postgresql://videomeet:videomeet@localhost:5434/videomeet`); the object store bound
to the **filesystem-fallback** adapter pointed at a temp dir (so encrypt-at-rest
placement + re-hash integrity are asserted against real files); the `MalwareScanPort`
bound to a **test stub** driven to PENDING / PASSED / FAILED (so the gate's three
paths run deterministically); the consent / retention-value / plan-limits ports bound
to their safe-default adapters (or a test stub flipping "not satisfied" / "short
window" / "legal hold" / "tighter quota"). The retention sweeper is invoked
**directly** (`sweepDueFiles()`) so idempotency / missed-tick / legal-hold paths run
without a `@Cron` wait (the 006/008 pattern). The **`FileLinkPort` drop-in**
contract test (the 006 `chat-file-link-port.spec.ts` shape) proves the real adapter
resolves granted/non-granted/revoked/expired/quarantined/cross-tenant viewers. The
**emit-through-hardened-store** + evidence-pack-population test proves `file.*` events
land hash-chained and the pack's `fileAccess` section is no longer empty with the pack
shape unchanged. Web/admin: Vitest + @testing-library/react, HTTP mocked with **MSW**
from the OpenAPI contract; upload / file list (role-gated visibility) / preview /
version history / grant-revoke tested with no live storage. The TEST gate runs package
suites **sequentially** (`pnpm -r --workspace-concurrency=1 test`).

**Target Platform**: Linux server (NestJS API, in-region AWS Mumbai per DPDP) +
modern evergreen browsers (web/admin SPA). File blobs + previews reside **in-region**
(the object store is in-region; content + previews never leave the region — DPDP,
Article IV). In dev/tests the filesystem-fallback store keeps the bytes local under a
gitignored dir.

**Project Type**: Web application — NestJS API + two React SPAs in the existing pnpm
monorepo. Matches the established `apps/api`, `apps/web`, `apps/admin`, `packages/*`
layout. The API change lives in a **new** `apps/api/src/files/` module (a sibling,
like `apps/api/src/recording/` and `apps/api/src/chat/`).

**Performance Goals**: Upload-authorize, upload-finalize (object-store put + sha256),
access-URL issuance, grant/revoke, and the per-access list are sub-request DB
operations (no live network in the default adapters; the malware scan runs behind the
port — the stub is synchronous, a real scanner is async-but-off-the-open-path because
the gate blocks access until PASSED). The retention claim is a guarded, due-time-
bucketed `FOR UPDATE SKIP LOCKED` sweep. `contentHash` is computed once at finalize
over the plaintext bytes (streamed; off the open path).

**Constraints**: **Default-deny** on every file surface (list / preview / download /
grant / revoke / chat-link-resolve) enforced at the **data-access layer**, not the UI,
so a crafted request cannot bypass it (Articles I/VI; FR-009/FR-014). The
**malware-scan gate** is a security boundary: PENDING = not accessible to **anyone**
(including a grant-holder), FAILED = quarantined (never served, **overriding** any
grant) — the gate wins over a grant (FR-006/FR-007/FR-008). Uploads go through a
**signed, scoped, single-use, expiring** authorization — not a general write
credential; an expired authorization is refused (FR-002). Every blob is **encrypted
at rest**, org-namespaced, never committed (FR-003/SC-014). **Revocation** is
effective for **not-yet-completed** accesses — an already-issued signed access URL
**stops working** on revoke (FR-012). Tenant isolation at the data-access layer on
**every** surface (Article VII; FR-031). Retention/expiry deletion is
**server-authoritative and idempotent** (exactly-once blob delete; re-run/missed-tick
safe) honoring **legal hold** (Articles IX/X; FR-020/FR-021/FR-022). Each version is
**integrity-hashed**; a re-hash/serve mismatch is treated as **unreadable**, not
served as corrupt bytes (FR-018/SC-012). Metadata/access records are **append-only**
and cannot be edited/deleted through the application (Article XIV; DB-hardened by
009's trigger template extended to the file-access table). All viewer-facing strings
i18n (en + hi), WCAG 2.2 AA on the file surfaces.

**Scale/Scope**: **MVP slice** — secure default-invisible upload via the signed
scoped expiring authorization into encrypt-at-rest storage (US1), the malware-scan
gate (PENDING/PASSED/FAILED, default-deny — US6), default-deny role+per-user grants
with capability VIEW|DOWNLOAD + preview/download with **per-access audit** (US2),
grant + **revocation incl. post-session + in-flight-URL-stops-working** (US3), the
**real `FileLinkPort` adapter** replacing 006's stub (US7), the **evidence-pack
`fileAccess` population** through 009's unchanged recorder, and tenant isolation +
attribution across every surface. **V1 slice** — **versioned uploads** preserving
history with per-version hash/scan + grant continuity (US4), **server-authoritative
retention/expiry deletion** with idempotency + safe default honoring **legal hold**
(US5), the **integrity-check-on-serve** unreadable path (SC-012), the admin file
library + access-log read, and the type/size **allow-list** enforcement with the
plan-tier seam (US1/SC-002). **Out of scope (documented, unimplemented)**: **document
co-editing / real-time collaboration and structured intake-packet authoring** (V2 —
metadata designed to accommodate, FR/Assumptions); **annotations/overlays** (V2,
related to 005's annotation V2); the **production in-region S3 adapter** (008's port —
filesystem-fallback used tonight); the **real malware scanner** (`MalwareScanPort` —
pass-through stub used tonight); the **consent-before-file** content/capture (012); the
**retention-value config + legal-hold administration UI** (014); the **plan-tier
storage/size quota** management (015); the audit **hash chain / append-only triggers /
verification / evidence-pack composition machinery** (009 — this feature *emits* and
*contributes the section data*). Cross-feature seams — 012 consent, 014 retention
value + hold, 015 plan limits, 009 audit backbone + evidence-pack section, 008 object
store + S3, the malware scanner — all consumed via ports / the existing interface with
safe defaults (see **Deferred dependencies**).

## Constitution Check

*GATE: evaluated before Phase 0 and re-checked after Phase 1 design (below).
Result: PASS — no NEW exceptions required. The only standing exception is the
audit-store-via-port reuse recorded for Article XIV in feature 001's plan — and that
is now **discharged** by feature 009 (the hash-chained backbone is live): this
feature emits through the already-hardened recorder, so even the inherited seam no
longer applies as an exception. Complexity Tracking is empty.*

| Article | Verdict | How this plan complies |
|---|---|---|
| **I — Security by default** | PASS | A file is **default-invisible** (default-deny) the moment it is uploaded — no participant/client can see it until access is explicitly granted (FR-009/US1). An insecure share is impossible by construction: there is no "public file" toggle; visibility is a grant, and an ambiguous permission resolves to **deny + audit**. The malware-scan gate (PENDING/FAILED = not openable, FAILED overrides any grant) is **on by construction**, not opt-in (FR-006..FR-008). The upload credential is a **signed, scoped, single-use, expiring** target, not a general write key (FR-002). |
| **II — Niche-aware UX** | PASS | The file model is **vertical-invariant** (recorded Assumption): the same upload/access/version/lifecycle/audit behavior serves legal case-docs, therapy intake/worksheets, education handouts, fitness plan PDFs. Niche-specific labels live in **i18n** (en+hi keys for upload, type/size-rejection, access/denied, version, expiry) and niche-specific file *steps* are composed later by **011 templates** — not in divergent file logic. The MVP vertical (tele-therapy: intake/worksheets/private archive) is the first-class example, not a special code path. |
| **III — Low-friction joining** | PASS | No new join friction. A guest already in the room (001–004) can be **granted** a file and **preview/download** it (attributed via the guest-identity model, FR-030) without an account; the chat file-link renders for any chat viewer and *resolves* access here. Files are surfaced to permitted viewers, not a gate they must clear to join. |
| **IV — Compliance posture first (DPDP)** | PASS | Blobs are stored **in-region (AWS Mumbai), encrypted at rest, over encrypted transport** behind the object-storage port (S3 in prod; filesystem-fallback AES-256-GCM in dev/tests), org-namespaced, and **never leave the region** (FR-003/SC-001/SC-014). Data minimization: the DB stores metadata + references only — never a copy of content; the audit payload records *that/who/which-file-version/when*, never content or secrets (FR-027). Retention deletion + legal hold honor the minimization/retention rules (Article IX). Every access is written to the tamper-evident audit trail (Article XIV). |
| **V — Workflow over bloat** | PASS | Every capability maps to delivering a session (exchange a document) or proving compliance (consented-where-required, default-deny visible, accountable per-access, tamper-evident, retention-governed). Co-editing / intake-builder / annotations are explicitly **not built** (V2) to keep the slice focused on secure exchange + access control + lifecycle. |
| **VI — Least privilege / default-deny** | PASS | A file is **invisible until granted**; grants are least-privilege (per-role OR per-user, carrying a capability so VIEW can be allowed without DOWNLOAD, FR-010). A non-granted user can neither **list, preview, nor download** — cannot even discover the file (FR-009). **Auditors are strictly read-only** (the admin file-library/access-log read holds `file:read`, a non-mutating permission — never grant/revoke). Every ambiguous permission resolves to **deny + audit**; a non-permitted access / a revoked-but-in-flight URL / a cross-tenant attempt are **denied + recorded** (FR-012/FR-014/US3/US7). |
| **VII — Multi-tenant isolation** | PASS | `File`, `FileVersion`, `FileAccessGrant`, `FileUploadAuthorization`, `FileAccessEvent` are tenant-scoped (`organizationId`) and added to `TENANT_OWNED_MODELS` so the tenant client auto-scopes the admin reads; the storage **object key** is org-namespaced; the signed upload/access URLs carry the org claim and are re-checked server-side; the public token-in-handler surfaces scope every query by the token's `org` claim via the raw client (the 004/006/008 split). No file/version/grant/listing/preview/download/audit/chat-link of one org is observable or actionable by another on **any** surface (FR-031/SC-010). |
| **VIII — Privacy & consent first-class** | PASS (seam) | Where a workflow requires **consent before a document is exchanged** (tele-therapy intake), the consent state is consumed from **012** via `ConsentGatePort` with a **permissive safe default** (the file workflow is not blocked before 012 lands). This feature **authors/stores no consent records** — 012 owns consent content/capture/versioning; this feature **honors the gate** when 012 supplies one and is composed into the real consent-before-file step by **011** once 012 lands. Recorded as a deferred dependency. |
| **IX — Data minimization & retention** | PASS | Files have a defined **deletion path**: expiry (safe default) or retention (value via the 014 seam, safe default), server-side. Defaults favor the shortest defensible retention; the blob is **removed from storage** on deletion and the metadata is minimized (no content copy). **Legal hold overrides deletion** and is itself audited (FR-020..FR-023). The DB stores facts only. |
| **X — Server-authoritative scheduling** | PASS | Retention/expiry deletion is **server-authoritative and idempotent** (Article X): a `@nestjs/schedule` sweeper claims due files (lifecycle=ACTIVE AND `retentionDueAt`/`expiresAt` <= now AND NOT `legalHold`) with `FOR UPDATE SKIP LOCKED` in bounded batches and deletes each version's blob via the idempotent `ObjectStoragePort.delete` then flips ACTIVE→DELETED via a guarded `updateMany` → **exactly-once**; a re-run / overlapping / missed tick never double-deletes, errors, or resurrects, and a missed tick recovers on the next run (FR-020/FR-021/SC-007). Mirrors 008's `RecordingRetentionSweeper`. **Legal hold suppresses** the delete (logged, never cancels) until lifted. Clients never own deletion truth. |
| **XI — Contract-first API** | PASS | All file endpoints are NestJS controllers with `@nestjs/swagger` → OpenAPI 3.1; `@repo/api-client` is regenerated and committed; frontends consume the generated client only. The **`FileLinkPort` interface is consumed UNCHANGED** — only its `ChatModule` binding is repointed to the real adapter (Article XI: the contract is frozen, the emitter does not change). The **`AuditPort` recording contract is unchanged** — `file.*` actions are added to the shared catalog, not the interface. The signed upload-PUT and access-GET are direct browser calls to capability URLs (presigned-style, like 008's media URL) — not API-typed calls, the explicit design. |
| **XII — Idempotency & safe retries** | PASS | Upload-finalize is **idempotent** (re-finalizing the same authorization is a safe no-op returning the already-created version — keyed by the single-use authorization id). New-version creation is idempotent per its authorization. Grant/revoke are idempotent (re-granting an identical grant / re-revoking a revoked grant is a no-op). Retention deletion is exactly-once (above). An invalid transition (finalize an expired/consumed authorization, upload a disallowed type/oversize, open a quarantined/expired file) is rejected **explicitly** with a typed `403`/`409`/`422`, never silently coerced. |
| **XIII — Observability** | PASS | Every file request carries the `x-correlation-id` (existing middleware) and that id is stamped on the emitted audit event, the `FileAccessEvent` row, and the storage operation; logs are structured Pino with mandatory PII/secret redaction — **filenames** (may carry PII), the signed URLs, the storage keys, and the tokens are redacted; `console.log` is not used. |
| **XIV — Tamper-evident audit log** | PASS | Every trust-relevant file action — upload, new-version, **view/preview**, **download**, grant, revoke, malware **quarantine**, expiry, deletion, and **denied** access — is emitted through the **unchanged** shared `AuditPort` / `AuditRecorder` (now the **hash-chained** 009 backbone) under a new `FILE_ACTIONS` catalog added to the recorder's runtime allowlist (`KNOWN_ACTIONS`). Each lands **hash-chained**; the append-only `FileAccessEvent` rows carry actor/target/version/timestamp/correlation and **cannot be edited/deleted through the application** (append-only by service convention now, DB-hardened by extending 009's trigger template to the file-access table). The payload carries facts only — **never** file content or secrets (FR-027). |
| **XV — Tests are mandatory** | PASS | Files are a highest-coverage critical path (security boundary + evidence). Negative + critical tests: default-deny visibility (non-granted cannot list/preview/download/discover); upload-authorization expiry refused; type/size rejection (nothing stored); malware PENDING blocks **everyone incl. grant-holder**, FAILED **overrides grant** (quarantine), PASSED opens per grant; capability VIEW allows preview denies download; **revoke incl. post-session + already-issued-URL-stops-working**; versioning preserves history + per-version hash/scan + grant continuity (no silent loss/widen); retention **idempotent** delete + missed-tick + **legal-hold** suppress/lift; integrity-mismatch-on-serve = unreadable; **chat-link drop-in** (granted/non-granted/revoked/expired/quarantined/cross-tenant); **evidence-pack `fileAccess` populates** with pack shape unchanged; tenant isolation across every surface; guest attribution + departed-member grant. Listed in [quickstart.md](./quickstart.md) and Phase 1. |
| **XVI — Reproducible migrations & builds** | PASS | One additive Prisma migration (`pnpm --filter @repo/database migrate:dev -- --name files`). **Ordering constraint:** `File` has FKs to `Meeting` (002) and `Organization` (001), `FileVersion`/grants/events use the `AuditActorType` enum (001), so this migration's timestamp prefix MUST sort **after** the latest existing migration `20260612030000_audit_hash_chain` (file it `20260612040000_files` or later — verify with a fresh-DB `migrate deploy` of all migrations). The append-only enforcement on `FileAccessEvent` (and the immutable `FileVersion.contentHash`) is authored as the established trigger template appended to the generated `migration.sql` tail (the identity/lobby/009 precedent) and noted in `prisma/migrations-extra/append_only.sql`. |
| **XVII — Type safety & boundary validation** | PASS | Strict TS, no `any`. Every external boundary validated: class-validator DTOs (global ValidationPipe whitelist+forbidNonWhitelisted) for HTTP; explicit in-handler verification of the signed upload/access tokens (`jose`, claims checked: file id, version, capability, org, expiry, single-use jti — the 002/004/008 token pattern); the object-store result and the `MalwareScanPort` result validated at the port boundary before use; Zod for any external storage/scanner/webhook payload; `@ApiProperty({ type })` explicit (tsx/esbuild emit no decorator metadata — repo gotcha). |
| **XVIII — Quality gates** | PASS | `pnpm -r typecheck && pnpm -r lint && pnpm -r build` + sequential `pnpm -r --workspace-concurrency=1 test` + `@repo/api-client generate` all green before merge. `$env:DATABASE_URL` points at the dev DB for DB-hitting tests. |
| **XIX — Generated clients only** | PASS | web/admin call `@repo/api-client` exclusively for upload-authorize/finalize, list, grant/revoke, and the admin library/access-log; no bespoke fetch layer. The signed upload-PUT and the signed preview/download GET are **direct browser calls to capability URLs** (presigned-style, like 008's media URL) — not API-typed calls and need no client; this is the explicit design (signed expiring URLs). |
| **XX — Frontend testing & contract-driven mocks** | PASS | The upload (pre/in-meeting), file list (role-gated visibility), preview, version history, and grant/revoke surfaces have Vitest + RTL tests; HTTP is MSW-mocked from the OpenAPI contract (single layer); the signed upload/download capability calls are mocked at the fetch boundary; frontend work can start against MSW before endpoints are wired. The file list's accessibility (access/denied states **not by color alone**, keyboard-navigable) and i18n (en+hi) are asserted. |

**Cross-cutting**: Accessibility (WCAG 2.2 AA) — the upload control is
keyboard-operable; the file list conveys access/denied/scan/version states with a
**non-color cue** (icon + text, not color alone) and is **announced to assistive
technology**; the grant/revoke and preview surfaces meet AA (FR-032/SC-013). i18n —
all user-facing file strings (upload prompts, type/size-rejection reasons,
access/denied states, version labels, expiry notices) are en+hi keys (FR-032).
Default-deny — every ambiguous file permission resolves to denial plus an audit event.

**No Complexity Tracking entries** — the design introduces no NEW constitution
deviation. The object store is behind a port with a local filesystem encrypt-at-rest
default (no live cloud); the signed upload/access URLs reuse the existing
`TokenService`/`jose` key (not new crypto); the malware scan is behind a port with a
pass-through stub; the `FileLinkPort` and `AuditPort` contracts are consumed unchanged;
the audit store is the already-hardened 009 backbone (the 001 exception is discharged).

## Deferred dependencies (build-order seams)

This feature is number 010; capabilities owned by **higher-numbered** features are
consumed via ports with safe defaults and recorded here. The strict numeric build
order (001→019) is respected: nothing a later feature owns is built here. Where this
feature **owns** a capability earlier features stubbed, the stub is replaced (below,
with a test proving the flow).

**Consumed seams — depend on a port / the existing interface; safe default; no live build tonight:**

| Seam | Owner | This feature's safe default now | Hardened when owner lands |
|---|---|---|---|
| **Consent-before-file** via `ConsentGatePort` | **012** | A `PermissiveConsentGateAdapter` returns **allowed** (the file workflow is not blocked); this feature consults it where a workflow requires consent before exchange and honors a `block` verdict. No consent content/capture/records authored here. | 012 supplies real per-participant, versioned consent; **011** composes the consent-before-file step. The binding is repointed without reshaping the file model. |
| **Retention value + legal hold** via `FileRetentionPolicyPort` | **014** | A `DefaultFileRetentionPolicyAdapter` returns the safe **expiry default** (env-driven window from `createdAt`, the file's own `expiresAt`) and **no legal hold** — mirroring 008's `RecordingRetentionPolicyPort` shape (the `retainUntil`/`legalHold` contract + the pure `computeFileRetentionDueAt`/`isFileRetentionDue` predicates). This feature owns the **enforcement** (the server-authoritative, idempotent, due-time-bucketed delete sweep honoring the hold). | 014 supplies the per-data-class retention value + the legal-hold administration UI; this feature consumes it through the port (legal-hold-aware). The binding is repointed without changing the interface. |
| **Plan-tier storage/size quota** via `FilePlanLimitsPort` | **015** | A `DefaultFilePlanLimitsAdapter` returns the **org-configured allow-list + max size** (env-driven safe defaults); the size ceiling is the min of the org limit and the plan limit (the plan default returns "no tighter limit"). | 015 supplies the per-plan ceiling on file size / total storage; this feature consumes it through the port. The org-configured allow-list/size limit still applies. |
| **Malware scanner** via `MalwareScanPort` | (external) | A `PassThroughMalwareScanAdapter` reports **PASSED** in dev/tests (a test stub flips PENDING/FAILED to exercise the gate); the **gate behavior** (no access until clean; quarantine on fail) is identical regardless of backend. | The production scanner binds behind the same port; the gate is unchanged. |
| **Production in-region S3 object store** behind `FILE_OBJECT_STORAGE_PORT` | (008's port, prod binding) | The `FilesystemObjectStorageAdapter` (008 shape: AES-256-GCM ciphertext under a gitignored dir, org-namespaced keys, idempotent delete) is the dev/test binding. **No file blob is committed.** | The S3-compatible (AWS Mumbai) adapter is the prod binding behind the same port — not built tonight. |
| **Audit hash chain / append-only triggers / verification / evidence-pack composition machinery** | **009 (already built)** | This feature **emits** `file.*` through the unchanged `AuditRecorder` (now the live 009 hash-chained store) and **contributes** the `fileAccess` section *data*; it does not own the chain/trigger/verify/pack-shape machinery. | Already live — `file.*` events are hash-chained the moment they emit; the pack's `fileAccess` section populates from this feature's `FileAccessEvent` rows. |
| **Session-timeline ↔ file-access context (outbound)** | **013** | The `FileAccessEvent` rows carry actor/target/version/action/timestamp/correlation — the data 013 needs to place each file action on the session timeline. This feature provides the data; no timeline view is built here. | 013 owns attendance/participation analytics over the same events; it consumes the source. |

**Owned capability this feature provides (replaces earlier-feature stubs, with a test proving the flow):**

- **The chat file-link adapter (006's `FileLinkPort` stub → real).** Feature 006
  binds `FILE_LINK_PORT` to `UnavailableFileLinkAdapter` (returns
  `{renderable:true, accessible:false}` — documented "When 010 lands it REPLACES the
  binding"). This feature provides `FilesFileLinkAdapter`, exported from
  `FilesModule` (or bound in `ChatModule` to the files-owned adapter via a
  `FilesModule` import — the repointing is recorded in Project Structure), so a chat
  `fileRef` resolves to **renderable=true** always and **accessible = (this viewer's
  file grant permits it AND the file is scan-PASSED, not expired/quarantined/deleted,
  same org)** — **default-deny at the file owner**, decided here, never by chat. A
  drop-in **contract test** (the 006 `chat-file-link-port.spec.ts` shape) and an
  integration test (granted / non-granted / revoked / expired / quarantined /
  cross-tenant viewers for the **same** ref) prove the replacement (SC-009).
- **The evidence-pack `fileAccess` section (009's present-but-empty seam → populated).**
  009's `EvidencePackService` returns `fileAccess: []`. This feature emits `file.*`
  through the unchanged recorder (hash-chained) and the pack's `fileAccess` section is
  composed from this feature's `FileAccessEvent` rows for the session — **with no pack
  reshape**. An evidence-pack-population test confirms the section is no longer empty
  and the pack shape is unchanged (SC-008). (Whether 009's composer reads the
  `FileAccessEvent` rows directly or this feature exposes a small read seam consumed by
  the composer is a Phase-1 contract detail; either way the pack shape is final.)
- 010 is the first feature to own files, the file object store, per-file grants, the
  per-version integrity hash, and file retention/legal-hold enforcement. The audit
  hash chain that protects the access records is 009's; this feature provides the
  events the chain protects and the `fileAccess` section data the pack composes.

## Project Structure

### Documentation (this feature)

```text
specs/010-files/
├── plan.md              # This file
├── research.md          # Phase 0 — decisions + rationale + alternatives (every clarify-focus item + integration patterns)
├── data-model.md        # Phase 1 — Prisma additions: models, enums, relations, indexes, scoping, state machines
├── quickstart.md        # Phase 1 — how to exercise the feature + verify locally (test matrix)
├── contracts/           # Phase 1 — endpoint contracts
│   ├── README.md
│   ├── files-upload.md       # upload-authorize, upload-finalize, the signed PUT target (/session/:meetingId/files, /files/:fileId)
│   ├── files-access.md       # list-for-meeting, preview/download via signed URL, the signed media GET (/session/:meetingId/files, /files/:fileId)
│   ├── files-grants.md        # grant / revoke (per-role / per-user, capability) (/session/:meetingId/files/:fileId/grants)
│   ├── files-admin.md         # admin file library + per-file access-log read (/orgs/:orgId/files)
│   ├── file-link-port.md      # the real FileLinkPort adapter contract (drop-in for 006's stub) + evidence-pack fileAccess contribution
│   └── errors.md              # typed error codes incl. 403/409/422 semantics
├── checklists/
│   └── requirements.md  # (existing) spec quality checklist
├── spec.md              # Input
└── tasks.md             # Phase 2 — created by /speckit-tasks (NOT here)
```

### Source Code (repository root) — matches the existing scaffold

```text
apps/api/src/
├── files/                                  # NEW module — a sibling of recording/ and chat/
│   ├── files.module.ts                     # NEW — imports AuthModule, RbacModule, AuditModule, ChatModule (to repoint FILE_LINK_PORT); registers controllers + services + ports + the retention sweeper; exports FilesFileLinkAdapter + the access-reader for the chat binding
│   ├── files.controller.ts                 # NEW — PUBLIC token-verified: upload-authorize, upload-finalize, list-for-meeting (/session/:meetingId/files)
│   ├── files-access.controller.ts          # NEW — PUBLIC token-verified: issue a signed preview/download URL + the signed PUT (upload target) + the signed GET (serve) the URLs point at (/files/:fileId/...)
│   ├── files-grants.controller.ts          # NEW — PUBLIC token-verified: grant / revoke per-role|per-user (/session/:meetingId/files/:fileId/grants)
│   ├── files-admin.controller.ts           # NEW — @OrgScoped staff: file library + per-file access-log read (/orgs/:orgId/files*)
│   ├── files.service.ts                    # NEW — upload-authorize (signed scoped expiring target), upload-finalize (object-store put + sha256 contentHash + scan kickoff), versioning, lifecycle; token-in-handler verify (raw client, org claim); audit + append-only FileAccessEvent
│   ├── files-access.service.ts             # NEW — default-deny access authorization (grant + scan-gate + expiry + tenant), signed-URL issuance, preview/download serve (re-verify + integrity-check + stream), per-access logging
│   ├── files-grants.service.ts             # NEW — grant (per-role|per-user, capability) + revoke (incl. post-session, in-flight-URL-stops-working via grant-revocation re-check), idempotent, audited
│   ├── files-admin.service.ts              # NEW — the @OrgScoped library + access-log read (TenantPrismaService)
│   ├── files.mappers.ts                    # NEW — the single DTO projection point for file / version / grant / access-event / library views
│   ├── files-file-link.adapter.ts          # NEW — the REAL FileLinkPort adapter (replaces 006's UnavailableFileLinkAdapter): renderable always; accessible per the file's grants + scan + expiry + tenant (default-deny at the owner)
│   ├── file-object-storage.port.ts         # NEW — FILE_OBJECT_STORAGE_PORT + FilesystemObjectStorageAdapter (encrypt-at-rest local default; S3 prod binding, not built) — mirrors recording/object-storage.port.ts
│   ├── malware-scan.port.ts                # NEW — MalwareScanPort + PassThroughMalwareScanAdapter (dev/test PASSED; the gate behavior is identical with a real scanner)
│   ├── consent-gate.port.ts                # NEW — ConsentGatePort + PermissiveConsentGateAdapter (012 seam, safe default allowed)
│   ├── file-retention-policy.port.ts       # NEW — FileRetentionPolicyPort + DefaultFileRetentionPolicyAdapter + pure computeFileRetentionDueAt/isFileRetentionDue (014 seam; mirrors recording-retention-policy.port.ts)
│   ├── file-plan-limits.port.ts            # NEW — FilePlanLimitsPort + DefaultFilePlanLimitsAdapter (015 seam: allow-list + max-size with safe default)
│   ├── files-retention.sweeper.ts          # NEW — @Cron server-authoritative idempotent delete sweep honoring legal hold (mirrors recording-retention.sweeper.ts) (V1)
│   └── dto/
│       └── files.dto.ts                    # NEW — upload-authorize/finalize, list, grant/revoke, access-issue, library, access-log DTOs (+ wire enums)
├── chat/
│   └── chat.module.ts                      # EDIT (binding repoint only) — rebind FILE_LINK_PORT from UnavailableFileLinkAdapter to the files-owned FilesFileLinkAdapter (import FilesModule); chat.service.ts is UNCHANGED (still stores only the reference)
├── audit/
│   └── file-events.ts                      # NEW — typed file audit-event constructors (mirror recording-events.ts / chat-events.ts)
│   └── audit-recorder.service.ts           # EDIT — widen KNOWN_ACTIONS with FILE_ACTIONS
│   └── evidence-pack.service.ts            # EDIT (section population only) — compose the fileAccess section from this feature's FileAccessEvent rows for the session (pack shape unchanged)
├── common/error-codes.ts                   # EDIT — add file error codes (FILE_NOT_PERMITTED, FILE_SCAN_PENDING, FILE_QUARANTINED, FILE_EXPIRED, UPLOAD_AUTHORIZATION_EXPIRED, FILE_TYPE_NOT_ALLOWED, FILE_TOO_LARGE, etc.)
└── config/env.ts                           # EDIT — FILE_STORAGE_DIR, FILE_ENC_KEY, FILE_UPLOAD_URL_TTL_SEC, FILE_ACCESS_URL_TTL_SEC, FILE_MAX_SIZE_BYTES, FILE_ALLOWED_MIME_TYPES, FILE_RETENTION_DEFAULT_DAYS, FILE_RETENTION_SWEEP_ENABLED

apps/api/test/                              # NEW black-box specs (see quickstart.md for the matrix)
├── us1-files-upload.spec.ts                    ├── us5-files-retention.spec.ts
├── us2-files-access.spec.ts                    ├── us5-files-legal-hold.spec.ts
├── us3-files-grant-revoke.spec.ts              ├── us6-files-malware-gate.spec.ts
├── us4-files-versioning.spec.ts                ├── us7-files-chat-link.spec.ts
├── files-tenant-isolation.spec.ts              ├── files-evidence-pack.spec.ts
├── files-access-bypass.spec.ts                 └── files-integrity.spec.ts
└── (unit) src/files/file-link-port.spec.ts     # drop-in for 006's chat-file-link-port.spec.ts
└── (unit) src/files/file-retention-policy.port.spec.ts

packages/database/prisma/
└── schema.prisma                           # EXTEND — additive: File, FileVersion, FileAccessGrant, FileUploadAuthorization, FileAccessEvent + 6 enums; back-relations on Organization/Meeting
packages/database/prisma/migrations/
└── 20260612040000_files/migration.sql      # NEW — additive migration (sorts AFTER 20260612030000_audit_hash_chain) + the append-only trigger tail for FileAccessEvent / FileVersion.contentHash
packages/database/prisma/migrations-extra/
└── append_only.sql                         # EXTEND (note) — record the FileAccessEvent / FileVersion immutability trigger (delivered in the files migration tail, the 009 precedent)

packages/database/src/
├── tenant.ts                               # EXTEND — add File, FileVersion, FileAccessGrant, FileUploadAuthorization, FileAccessEvent to TENANT_OWNED_MODELS
└── index.ts                                # EXTEND — re-export the new models + enums

packages/shared/src/
├── audit.ts                                # EXTEND — add FILE_ACTIONS catalog + union member (the unchanged AuditPort interface)
├── rbac.ts                                 # EXTEND — add 'file:read' permission (the admin library/access-log read — Owner/Admin/Auditor, non-mutating; AUDITOR read-only invariant preserved)
└── index.ts                                # EXTEND — re-export FILE_ACTIONS / FileAction (+ the new permission rides the existing PERMISSIONS export)

packages/api-client/src/schema.ts           # REGENERATE + commit (openapi-typescript)

apps/web/src/
├── pages/session/
│   ├── files-panel.tsx                     # NEW — the in-room file panel: upload (pre/in-meeting), file list with role-gated visibility (non-color cue + a11y), preview, version history
│   └── files.test.tsx                      # NEW — RTL + MSW: upload, default-deny list, preview vs download capability, version history, a11y, i18n
├── hooks/
│   └── use-files.ts                        # NEW — TanStack Query: upload-authorize/finalize, list, the signed preview/download capability calls
└── locales/{en,hi}.ts                      # EXTEND — session.files.* i18n keys (upload, type/size-rejection, access/denied, version, expiry; niche-aware via 011 later)

apps/admin/src/
└── pages/files/                            # NEW — file library + per-file access-log + grant/revoke (admin/host); auditor read-only
    ├── index.tsx                           # NEW
    └── files.test.tsx                      # NEW — RTL + MSW: library, access log, grant/revoke, tenant isolation, auditor read-only
```

**Structure Decision**: Web application in the existing pnpm monorepo. Files is a
**new `apps/api/src/files/` module**, a **sibling** of the 008 `RecordingModule` and
the 006 `ChatModule`. It imports `AuthModule`/`RbacModule`/`AuditModule` for the
recorder port, the `TokenService`, and the `@OrgScoped` + `TenantPrismaService` admin
read; it imports `ChatModule` (or `ChatModule` imports `FilesModule`) so the
`FILE_LINK_PORT` binding can be repointed from 006's stub to the files-owned
`FilesFileLinkAdapter` — **chat.service.ts is unchanged** (it still stores only the
reference and calls `resolveAccess`). The two-tier control surface mirrors 008:
public participant/host surfaces are `@Public()` with the 002 `guest_session`/
`meeting_host` token verified **in-handler** (the 004 pattern), and the admin
file-library/access-log read is `@OrgScoped` + `@RequirePermission('file:read')`. The
frontend mirrors the 008 session room: the file panel + control state over TanStack
Query + `@repo/api-client`, and the signed upload-PUT / preview-download GET are
direct browser calls to capability URLs (presigned-style, not API-typed calls). The
admin file library is a new `apps/admin/src/pages/files/` page alongside the existing
`sessions`/`recordings`/`audit` pages. The object store reuses 008's filesystem
encrypt-at-rest adapter shape under the files-specific port + env (a separate
`FILE_STORAGE_DIR`/`FILE_ENC_KEY`, both gitignored / dev-default).

## Phase 0 — Outline & Research

See [research.md](./research.md). It resolves every `/speckit.clarify` focus item
(C1 allowed types/size limits + malware scanning; C2 encryption at rest/in transit +
key custody for DPDP; C3 access-grant granularity per-file/role/user + revocation
semantics for already-downloaded files; C4 expiry default + retention/014 + legal
hold; C5 preview rendering server-vs-client + privacy) plus the feature-specific
standing-decision questions (the 006 `FileLinkPort` stub→real replacement; the 009
evidence-pack `fileAccess` population through the unchanged recorder; the 008
object-store reuse; the signed upload/access URL mechanism reusing the existing token
key; the audit-vs-telemetry decision for file access — access is **always** audited;
the consent/retention/plan-limits seams) and the integration patterns (the
filesystem encrypt-at-rest adapter; the per-version sha256 integrity hash + serve-time
check; the malware-gate state machine; the idempotent retention sweep mirroring 008;
the single-use upload authorization). Each entry is Decision / Rationale /
Alternatives considered.

**Output**: research.md with all decisions, rationale, and alternatives recorded.

## Phase 1 — Design & Contracts

- **data-model.md** — `File` (FKs to `Meeting`/`Organization`, lifecycle machine
  ACTIVE→QUARANTINED|EXPIRED_DELETED, owner/name/declared-type, `currentVersionId`
  pointer, expiry/retention/legal-hold), `FileVersion` (immutable revision: own
  storage ref, own `contentHash`, own `scanStatus` PENDING→PASSED|FAILED, who/when),
  `FileAccessGrant` (per-role OR per-user, capability VIEW|DOWNLOAD, grantor,
  `revokedAt`), `FileUploadAuthorization` (signed single-use scoped expiring target —
  the finalize re-check), `FileAccessEvent` (append-only: upload/version/view/
  download/grant/revoke/quarantine/expire/delete/denied); enums `FileLifecycleState`,
  `FileScanStatus`, `FileAccessCapability`, `FileGrantSubjectType`,
  `FileAccessEventType`, `FileDeletionReason`; fields, relations, indexes, tenant
  scoping; the file lifecycle + the scan-gate + the access-decision state machines;
  the additive `TENANT_OWNED_MODELS` entries; the V2 co-edit/annotation extensibility
  note; the retention due-time + legal-hold predicate (reusing the 008 pure-function
  shape).
- **contracts/** — upload (authorize, finalize, the signed PUT), access (list,
  issue a signed preview/download URL, the signed GET serve), grants (grant/revoke
  per-role|per-user with capability), the admin library + access-log read — with
  method/path/DTO shapes and typed error codes including **403** (default-deny: not
  permitted to upload/grant/revoke / not granted to preview-download / auditor write /
  cross-tenant), **409** (invalid transition: finalize a consumed/expired
  authorization / open a quarantined or expired file), and **422** (type/size
  rejection) semantics; plus the **real `FileLinkPort` adapter** contract (the drop-in
  for 006's stub) and the **evidence-pack `fileAccess` contribution** shape.
- **quickstart.md** — env setup, migration, contract regen, gate commands, and the
  test matrix (including the negative/critical paths — default-deny visibility,
  upload-authorization-expiry, type/size rejection, malware PENDING/FAILED gate
  overriding a grant, capability VIEW-vs-DOWNLOAD, revoke incl. post-session +
  in-flight-URL-stops-working, versioning history + grant continuity, idempotent
  retention, legal-hold suppress/lift, integrity-mismatch-on-serve, chat-link
  drop-in, evidence-pack population, tenant isolation, guest + departed-member) to
  exercise the feature locally without a live S3 or a real scanner.
- **Agent context** — refresh the managed Spec Kit block in `CLAUDE.md` to point at
  this plan.

**Output**: data-model.md, contracts/*, quickstart.md, updated agent context.

## Phase 2 — Task planning approach

`/speckit-tasks` will derive a dependency-ordered `tasks.md`. Per the feature's tasks
note — **MVP = upload + download + role visibility + access logging; versioning,
expiring links, and revocation = V1; annotations/intake packets = V2; mark the
malware gate, default-deny access, revocation, and tenant isolation as critical-path
with negative tests** — the ordering is: shared/audit/error-code/rbac catalog
extensions (`FILE_ACTIONS`, `file:read`, error codes) → Prisma migration (`File`/
`FileVersion`/`FileAccessGrant`/`FileUploadAuthorization`/`FileAccessEvent` + enums +
the append-only trigger tail) + `TENANT_OWNED_MODELS` + client regen → the object
store filesystem-fallback (encrypt-at-rest) port + the `MalwareScanPort` pass-through
stub + the consent/retention/plan-limits ports with safe defaults → upload-authorize
(signed scoped expiring target) + upload-finalize (object-store put + sha256 +
scan kickoff) + type/size allow-list (**MVP, critical-path, with expiry + type/size
negative tests**) → the malware-scan gate (PENDING/PASSED/FAILED, default-deny,
FAILED-overrides-grant — **MVP, critical-path, with grant-holder-blocked-while-pending
+ fail-overrides-grant**) → default-deny access authorization (grant + scan + expiry +
tenant) + signed preview/download URL issuance + serve (re-verify + integrity-check +
stream) + per-access logging (**MVP, critical-path, with access-bypass + cross-org +
capability VIEW-vs-DOWNLOAD negatives**) → grant/revoke per-role|per-user + revocation
incl. post-session + in-flight-URL-stops-working (**MVP→V1, critical-path, with
post-session-revoke + revoked-URL-stops-working**) → the **real `FilesFileLinkAdapter`**
+ repoint the `ChatModule` binding + the drop-in contract test (**MVP, critical-path,
SC-009**) → the **evidence-pack `fileAccess` population** + the emit-through-store test
(**MVP, SC-008**) → versioning (new version preserves history + per-version hash/scan +
grant continuity — **V1, with prior-version-retrievable + no-silent-loss/widen**) →
the retention policy port + the idempotent retention sweeper honoring legal hold
(**V1, with idempotency + missed-tick + legal-hold suppress/lift**) → integrity-check-
on-serve unreadable path (**V1, SC-012**) → admin file library + access-log read
(`@OrgScoped`, auditor read-only) → frontend: file panel (upload, role-gated list with
non-color cue + a11y, preview, version history), `use-files` hooks, admin file library
+ grant/revoke → contract regen + gates. **Mark the malware gate, the default-deny
access + signed-URL, the revocation, the chat-link drop-in, and the tenant isolation
as critical-path with negative tests.**

## Progress Tracking

- [x] Phase 0 — research.md generated (all clarify-focus items resolved)
- [x] Phase 1 — data-model.md, contracts/, quickstart.md generated
- [x] Phase 1 — agent context (CLAUDE.md SpecKit block) updated
- [x] Constitution Check — PASS pre-design (no new exceptions; the 001 Article XIV audit-store exception is discharged by 009); re-checked post-design below
- [ ] Phase 2 — tasks.md (created by /speckit-tasks)
- [ ] Implementation — backend (FilesModule), web (file panel), admin (file library + grant/revoke); chat FILE_LINK_PORT repointed; evidence-pack fileAccess populated; contract regenerated; gates green

**Post-Design Constitution Re-Check: PASS.** The design introduces no new violation:
files are a **new sibling module** (no fork of an existing one — Articles V/VII);
the `FileLinkPort` and `AuditPort` contracts are **consumed unchanged**, only a
binding is repointed and a catalog widened (Article XI); persistence is **additive**
with a migration-sourced append-only trigger tail (Article XVI); access is
**default-deny at the data-access layer** with the malware gate as a security boundary
that overrides grants (Articles I/VI); every surface is **tenant-scoped** (Article
VII); blobs are **encrypt-at-rest, in-region, never committed** (Article IV); deletion
is **server-authoritative + idempotent + legal-hold-honoring** (Articles IX/X); every
access is **hash-chained** through the live 009 backbone (Article XIV); tests cover
every SC including the negative gate/access/isolation/revocation paths (Article XV).
No `any`, all boundaries validated (Article XVII). Complexity Tracking remains empty.

## Deferred-dependency closure (T076 — implementation confirmation)

All consumed seams are in place with safe defaults; all owned obligations are
discharged (proven by tests). Recorded at implementation completion:

- **ConsentGatePort (012)** — `PermissiveConsentGateAdapter` (ALLOWED safe default);
  consulted at upload-authorize and the outcome stored in `File.consentGateOutcome`; a
  `BLOCKED` verdict blocks the exchange. Hardened later by 011/012; binding repointed
  without reshape.
- **FileRetentionPolicyPort (014)** — `DefaultFileRetentionPolicyAdapter` (safe expiry
  default = `createdAt + FILE_RETENTION_DEFAULT_DAYS`; no hold). The legal-hold flag is
  honored (the sweeper consults the live policy + the row). This feature owns the
  idempotent enforcement (proven: `us5-files-retention`, `us5-files-legal-hold`).
- **FilePlanLimitsPort (015)** — `DefaultFilePlanLimitsAdapter` (org allow-list + max
  size from env; "no tighter plan limit"). Type/size enforced at authorize + the PUT
  (proven: `us1-files-upload-rejection`).
- **MalwareScanPort** — `PassThroughMalwareScanAdapter` (PASSED in dev/tests); the GATE
  behavior lives in the `FilesAccessAuthorizer` + the finalize transition, identical
  with a real scanner (proven: `us6-files-malware-gate`, driven PENDING/PASSED/FAILED).
- **FILE_OBJECT_STORAGE_PORT (prod S3)** — `FilesystemObjectStorageAdapter`
  (AES-256-GCM encrypt-at-rest, org-namespaced key, gitignored `.files/`). No blob is
  committed (proven: `us1-files-upload` asserts on-disk ciphertext != plaintext).
- **AuditRecorder (009, live)** — `FILE_ACTIONS` added to the shared catalog + the
  recorder's runtime allowlist (T015); every `file.*` event is hash-chained the moment
  it emits (proven: `files-audit-coverage`).
- **Session timeline (013)** — `FileAccessEvent` rows carry the data; no timeline view
  built here.

**Owned capabilities discharged:**
- **006 `FILE_LINK_PORT` stub → real `FilesFileLinkAdapter`** (T046/T047) — the
  `ChatModule` binding repointed; `FileLinkPort` interface + `chat.service.ts`
  unchanged (proven: `us7-files-chat-link`).
- **009 evidence-pack `fileAccess` seam → populated** (T049) — composed from
  `FileAccessEvent` rows; pack shape unchanged (proven: `files-evidence-pack`).

The migration `20260612040000_files` sorts after `20260612030000_audit_hash_chain`.

## Complexity Tracking

> No Constitution violations — this section is intentionally empty.

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| (none) | — | — |
