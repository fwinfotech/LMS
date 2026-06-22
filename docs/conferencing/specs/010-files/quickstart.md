# Quickstart: Files & Document Workflow (010)

How to exercise feature 010 locally and verify it end-to-end **without a live S3 store
or a real malware scanner** (both behind ports with dev/test defaults). This is a
validation/run guide; implementation bodies live in `tasks.md` + the implementation
phase. References: [data-model.md](./data-model.md), [contracts/](./contracts/).

## Prerequisites

- Dev Postgres up (Docker `videomeet-pg` on `localhost:5434`):
  `docker start videomeet-pg` if needed; verify with `Test-NetConnection localhost 5434`.
- `$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"`
  for any DB-hitting command.
- Node 24 LTS + pnpm 11; deps installed (`pnpm install`).

## Setup

```powershell
# 1) Apply the additive migration (File / FileVersion / FileAccessGrant /
#    FileUploadAuthorization / FileAccessEvent + 6 enums + the append-only trigger
#    tail). The folder MUST sort after 20260612030000_audit_hash_chain.
pnpm --filter @repo/database migrate:dev -- --name files

# 2) Verify a clean fresh-DB apply of ALL migrations in dependency order:
#    (drop+recreate the dev DB, then) pnpm --filter @repo/database migrate:deploy

# 3) Regenerate + commit the API client after the OpenAPI surface lands:
pnpm --filter @repo/api-client generate
```

**Env (dev/test defaults — never commit blobs):**

```text
FILE_STORAGE_DIR=.files                 # gitignored blob dir (filesystem-fallback, encrypt-at-rest)
FILE_ENC_KEY=<base64 32 bytes>          # AES-256-GCM key (dev default; in-region KMS in prod)
FILE_UPLOAD_URL_TTL_SEC=300             # single-use upload authorization window
FILE_ACCESS_URL_TTL_SEC=300             # signed preview/download URL window
FILE_MAX_SIZE_BYTES=26214400            # 25 MiB safe default (plan-tier ceiling via the 015 seam)
FILE_ALLOWED_MIME_TYPES=application/pdf,image/png,image/jpeg,...   # org allow-list (safe default)
FILE_RETENTION_DEFAULT_DAYS=30          # safe expiry default (value via the 014 seam)
FILE_RETENTION_SWEEP_ENABLED=false      # tests invoke sweepDueFiles() directly
```

Confirm `.files/` (and any `FILE_STORAGE_DIR`) is **gitignored** — no file blob is ever
committed (SC-014). The blob layout on disk is `[IV][GCM tag][ciphertext]` (the bytes
are never the plaintext — assert this in the encrypt-at-rest test).

## Exercise the flow (happy path)

1. As an authorized host on a meeting, **authorize** an upload
   (`POST /session/:meetingId/files/authorize`, `declaredType` in the allow-list,
   `declaredSize` ≤ ceiling) → get a single-use, expiring signed `uploadUrl`.
2. **PUT** the bytes to `uploadUrl` (`/files/:fileId/upload?token=…`) → stored encrypted
   at rest; `contentHash` computed.
3. **Finalize** (`POST /session/:meetingId/files/:fileId/finalize`) → the scan runs
   (stub PASSES) → the file becomes `ACTIVE`. Confirm the file is **not visible** to a
   participant with no grant.
4. **Grant** a participant `VIEW` (`POST …/files/:fileId/grants`, `subjectType:USER`)
   → as that participant, **list** the meeting files (it now appears), **issue** a VIEW
   URL (`POST /files/:fileId/access`), **GET** the content (inline) → served + recorded.
5. **Revoke** the grant (`DELETE …/grants/:grantId`) → the participant can no longer
   list/preview, and a **previously-issued** access URL now returns `403
   FILE_NOT_PERMITTED` (the in-flight URL stops working).
6. **New version**: authorize + PUT + finalize a v2 → v1 remains retrievable by an
   authorized actor; v2 is served by default; the grant still applies.
7. As staff, read the **admin library** (`GET /orgs/:orgId/files`) and the **access
   log** (`GET /orgs/:orgId/files/:fileId/access-log`).
8. **Chat link**: a host posts a chat message with `fileRef` = the file id; resolve it
   as a granted viewer (`accessible:true`) and a non-granted viewer (`accessible:false`).
9. **Evidence pack**: export the session's evidence pack (009) → the `fileAccess`
   section is now **populated** (was empty), pack shape unchanged.
10. **Retention**: set a file's `retentionDueAt`/`expiresAt` in the past, run
    `sweepDueFiles()` → the file becomes inaccessible + its blobs are removed
    (idempotent on re-run); a `legalHold` file is **not** deleted past retention until
    the hold is lifted.

## Quality gates (all green before merge)

```powershell
pnpm -r typecheck
pnpm -r lint
pnpm -r build
# TEST gate runs package suites SEQUENTIALLY (jsdom admin/web + api/DB concurrently thrash the machine):
$env:DATABASE_URL = "postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r --workspace-concurrency=1 test
```

If an `apps/admin`/`apps/web` UI test fails under load (timeout/waitFor), **re-run that
one package in isolation** (`pnpm --filter @repo/admin test`) before treating it as a
defect — load flakiness, not a code failure. A DB **connection** failure
(ECONNREFUSED) is an environment issue (`docker start videomeet-pg`), not a code defect.

## Test matrix (Article XV — acceptance criteria → tests)

Backend black-box specs (`apps/api/test/`), the object store bound to the
filesystem-fallback adapter at a temp dir, the `MalwareScanPort` driven to
PENDING/PASSED/FAILED, the consent/retention/plan-limits ports at their safe defaults
(or a flipping stub). The retention sweeper invoked directly (`sweepDueFiles()`).

| Spec | Covers (SC / US / FR) |
|---|---|
| `us1-files-upload.spec.ts` | Signed scoped single-use expiring authorization; encrypt-at-rest (on-disk bytes ≠ plaintext); meeting-linked + org-scoped; **default-deny visibility** (non-granted cannot list/preview/download); upload audited; tenant isolation case — SC-001, US1, FR-001..FR-005 |
| `us2-files-access.spec.ts` | Granted user previews/downloads per capability (**VIEW allows preview, denies download**); non-granted cannot list/preview/download/discover; **every preview + download produces a hash-chained audit record** (who/file/version/when); cross-org sees nothing — SC-004, US2, FR-009/FR-014/FR-015/FR-016/FR-024 |
| `us3-files-grant-revoke.spec.ts` | Per-role + per-user grants take effect; **revoke incl. post-session**; an **already-issued signed URL stops working** on revoke; grant/revoke recorded; departed-member grant stops conferring — SC-005/SC-011, US3, FR-010..FR-013/FR-030 |
| `us4-files-versioning.spec.ts` | New version **preserves prior versions** (retrievable by authorized actors); current served by default; change recorded; **per-version hash + scan**; **grant continuity** (no silent loss/widen) — SC-006, US4, FR-017..FR-019 |
| `us5-files-retention.spec.ts` | A file past expiry/retention is made **inaccessible + blobs removed** by the server-side sweep; **idempotent** (re-run = no-op); expiry/deletion recorded — SC-007, US5, FR-020/FR-021/FR-023 |
| `us5-files-legal-hold.spec.ts` | A **legal-hold** file is **not deleted** past retention; becomes deletable once the hold is **lifted**; the hold is honored from the 014 seam's safe default — SC-007, US5, FR-022 |
| `us6-files-malware-gate.spec.ts` | **PENDING** = not openable by **anyone incl. a grant-holder**; **PASSED** = openable per grants; **FAILED** = quarantined (never served, **overrides any grant**) + recorded; **per-version** scan; identical gate under stub vs real — SC-003, US6, FR-006..FR-008 |
| `us7-files-chat-link.spec.ts` | The **real `FileLinkPort` adapter**: for the same ref, granted → `{renderable:true,accessible:true}` (and can open), non-granted → `{true,false}`, revoked/expired/quarantined/cross-tenant → `accessible:false`; chat unchanged — SC-009, US7, FR-028/FR-029 |
| `files-evidence-pack.spec.ts` | `file.*` events emit through the **unchanged** recorder (hash-chained); the evidence-pack **`fileAccess` section populates** (was empty); pack **shape unchanged** — SC-008, FR-026 |
| `files-integrity.spec.ts` | A served version whose stored bytes **fail the integrity check** is treated as **unreadable** (surfaced/recorded), not served as corrupt — SC-012, FR-018 |
| `files-tenant-isolation.spec.ts` | **Zero cross-org exposure** across upload-into/list/preview/download/grant/revoke/audit/chat-link-resolve — SC-010, FR-031 |
| `files-access-bypass.spec.ts` | A crafted request / forged token / expired authorization cannot obtain a file or listing the grants do not permit (default-deny at the data-access layer) — FR-014, edge cases |
| (unit) `src/files/file-link-port.spec.ts` | Drop-in for 006's `chat-file-link-port.spec.ts` — pins the real adapter contract (renderable always; accessible per grant; default-deny at owner) — SC-009 |
| (unit) `src/files/file-retention-policy.port.spec.ts` | The pure `computeFileRetentionDueAt`/`isFileRetentionDue` predicates (mirrors the 008 retention-policy port test) — FR-020 |

Frontend (Vitest + @testing-library/react, MSW from the OpenAPI contract):
`apps/web/src/pages/session/files.test.tsx` (upload pre/in-meeting, **default-deny**
list with **non-color** access/denied/scan/version cues + keyboard nav, preview vs
download capability, version history, **en+hi i18n**) and
`apps/admin/src/pages/files/files.test.tsx` (library, access log, grant/revoke,
**tenant isolation**, **auditor read-only**) — SC-013.
