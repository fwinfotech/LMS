# Phase 1 Data Model: Files & Document Workflow (010)

**Additive Prisma changes only** (Article XVI). Five new models + six new enums; no
existing model is rewritten — only **back-relations** are added to `Organization` and
`Meeting`. The file **blob bytes** live in the object store
(`FilesystemObjectStorageAdapter` in dev/tests, S3 in prod) **never** in Postgres; the
DB holds metadata + storage references + the grant/access records. All five models are
**tenant-scoped** (`organizationId`) and added to `TENANT_OWNED_MODELS`. Mirrors the
008 `Recording*` shape exactly (see `schema.prisma` lines 1416–1635).

Migration: `pnpm --filter @repo/database migrate:dev -- --name files`. The generated
folder MUST sort **after** the latest existing migration `20260612030000_audit_hash_chain`
(file it `20260612040000_files` or later); verify with a fresh-DB `migrate deploy` of
all migrations. The append-only trigger for `FileAccessEvent` + the immutable
`FileVersion.contentHash`/`storageKey-once-set` enforcement is appended to the
generated `migration.sql` tail (the identity/lobby/009 precedent) and noted in
`prisma/migrations-extra/append_only.sql`.

---

## Enums

```prisma
/// The file's lifecycle state (FR-009/FR-020). A file is ACTIVE once a version
/// passes scan; QUARANTINED if a version's scan fails (never served, overriding any
/// grant, FR-008); EXPIRED_DELETED once the server-authoritative sweep removes its
/// blobs (FR-020). PENDING_UPLOAD covers the authorize→finalize window (default-deny;
/// not yet openable).
enum FileLifecycleState {
  PENDING_UPLOAD      // authorize issued, not yet finalized — not openable
  ACTIVE              // current version scan-PASSED — openable per grants
  QUARANTINED         // a version's scan FAILED — never served (FR-008)
  EXPIRED_DELETED     // retention/expiry swept — blobs removed, not openable (FR-020)
}

/// The malware-scan gate state of ONE version (FR-006/FR-007/FR-008). Default-deny on
/// the scan state: PENDING = not accessible to anyone; FAILED = quarantined; PASSED =
/// accessible per grants. Each version is scanned independently (FR-018).
enum FileScanStatus {
  PENDING             // not accessible to ANYONE incl. grant-holders (FR-007)
  PASSED              // accessible per the grant model (FR-002 of US6)
  FAILED              // quarantined — never served, overrides any grant (FR-008)
}

/// The capability a grant / signed access URL confers (FR-010/FR-012). VIEW allows
/// preview; DOWNLOAD additionally allows download. Single-file-scoped.
enum FileAccessCapability {
  VIEW                // preview/stream only
  DOWNLOAD            // download (implies the bytes leave the system)
}

/// Whether a grant targets a ROLE (all holders of a role on the file's meeting) or a
/// specific USER/guest (FR-010).
enum FileGrantSubjectType {
  ROLE                // e.g. "all HOSTs on this meeting" (FR-010)
  USER                // a specific account or guest identity (FR-010)
}

/// The append-only file-access event type (FR-024/FR-025). The full file.* trail.
/// OPEN enum: a V2 annotation/co-edit event type attaches additively WITHOUT
/// reshaping the model (Assumptions — V2 designed-for).
enum FileAccessEventType {
  UPLOADED            // a file (version 1) was uploaded (FR-025)
  VERSION_ADDED       // a new version was uploaded (history preserved, FR-017)
  VIEWED              // a preview/view was served (audited like a download, FR-015)
  DOWNLOADED          // a download was served (FR-024)
  ACCESS_GRANTED      // a per-role/per-user grant was created (FR-010/FR-025)
  ACCESS_REVOKED      // a grant was revoked (incl. post-session, FR-011/FR-025)
  QUARANTINED         // a version's scan failed → quarantine (FR-008/FR-025)
  EXPIRED             // a file passed expiry/retention (FR-020/FR-023)
  DELETED             // the encrypted blob(s) were removed (FR-020/FR-023)
  ACCESS_DENIED       // a non-permitted/expired/quarantined/cross access blocked (default-deny, FR-014)
  INTEGRITY_MISMATCH  // a served version's bytes failed the integrity check (FR-018)
  UPLOAD_REJECTED     // a type/size-violating upload was refused (FR-004)
}

/// Why a file's blob was deleted (FR-020/FR-023). Carried on the delete event + file.
enum FileDeletionReason {
  RETENTION_EXPIRY    // passed retention boundary (value via the 014 seam)
  FILE_EXPIRY         // passed the file's own expiresAt (safe default)
}
```

`AuditActorType` (the 001 enum: `ACCOUNT | GUEST | SYSTEM`) is reused for actor/owner/
grantee/grantor attribution — exactly as `Recording` reuses it.

---

## Model: `File`

A meeting-linked, organization-scoped document. The unit grants attach to and the
audit / chat-link / evidence-pack surfaces reference. Identified by an **opaque id**
(never by display name, FR-005). One-to-many with `FileVersion` (history preserved).

```prisma
model File {
  id             String @id @default(uuid())   // opaque identity (FR-005)
  organizationId String                         // tenant boundary (FR-031)
  meetingId      String                         // the 002 meeting this file is linked to (FR-001)

  // Ownership / attribution (FR-005/FR-030) — the uploading host/assistant/admin.
  ownerActorType AuditActorType                 // ACCOUNT | GUEST (uploader)
  ownerAccountId String?
  ownerGuestId   String?

  displayName  String                           // the file's display name (may carry PII → redacted in logs)
  declaredType String                           // declared MIME type (allow-list checked, FR-004)

  lifecycleState   FileLifecycleState @default(PENDING_UPLOAD) // (FR-009/FR-020)
  currentVersionId String?                       // pointer to the current FileVersion (FR-017); null until first finalize

  // Lifecycle: expiry & legal hold (value via the 014 FileRetentionPolicyPort).
  expiresAt              DateTime?               // the file's own expiry (safe default = createdAt + window, FR-020)
  retentionPolicyApplied String?                // a label/id of the retention policy applied (FR-022/FR-023)
  retentionDueAt         DateTime?               // delete-after time; the sweeper buckets by this (Article X)
  legalHold              Boolean   @default(false) // when true, retention/expiry deletion is suppressed (FR-022)
  deletedAt              DateTime?               // blob-deletion time (retention/expiry); null = blobs present
  deletionReason         FileDeletionReason?     // RETENTION_EXPIRY | FILE_EXPIRY

  // Consent-before-file (012 seam) — PII-free snapshot of the gate outcome, if any.
  consentGateOutcome String?                     // 'ALLOWED' | 'BLOCKED' (null = no gate consulted, permissive default)

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String                           // the upload correlation id (Article XIII)

  organization Organization        @relation(fields: [organizationId], references: [id])
  meeting      Meeting             @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  versions     FileVersion[]
  grants       FileAccessGrant[]
  authorizations FileUploadAuthorization[]
  accessEvents FileAccessEvent[]

  @@index([organizationId, meetingId, createdAt(sort: Desc)]) // the meeting file list + admin library (FR-009/US1/US6)
  @@index([organizationId, lifecycleState])                    // active/quarantined filtering
  @@index([lifecycleState, retentionDueAt])                    // the retention sweeper's due-row claim (Article X)
  @@index([lifecycleState, expiresAt])                         // expiry-driven sweep (Article X)
}
```

**Notes.** `currentVersionId` is a soft pointer (not an FK, to avoid a circular
required FK with `FileVersion.fileId`) — the same soft-pointer choice 004 used for
`MediaSession.activeRecordingId`. The `displayName` is **never** the identity (FR-005);
two files with the same name never collide (each has its own opaque `id`). A per-user
grant that references a departed member stops conferring access because the access
authorizer re-resolves the subject's **active** membership at access time (FR-030).

## Model: `FileVersion`

One **immutable** revision of a `File`. Its own stored blob (encrypt-at-rest,
org-namespaced key), its own integrity hash, its own malware-scan result. Prior
versions are **preserved**; the current version is served by default (FR-017/FR-018).

```prisma
model FileVersion {
  id             String @id @default(uuid())
  organizationId String                         // tenant boundary (FR-031)
  fileId         String                         // the parent File

  versionSequence Int                           // 1-based revision index (FR-017)

  // Created-by attribution (FR-017/FR-024).
  createdByActorType AuditActorType             // ACCOUNT | GUEST
  createdByAccountId String?
  createdByGuestId   String?

  // Declared metadata at upload (re-validated against the stored size, FR-004).
  declaredType String                           // MIME type for this version
  sizeBytes    Int?                             // stored size, set at finalize; null until stored

  // Storage reference. The blob lives in the object store; the DB holds the
  // org-namespaced key + backend. CLEARED on retention deletion (FR-020/FR-022).
  storageBackend String?                        // 'filesystem' | 's3'
  storageKey     String?                        // org/<orgId>/file/<fileId>/v<seq>; null until stored / after deletion

  // Tamper-evidence. SHA-256 of the PLAINTEXT bytes, computed at finalize. IMMUTABLE
  // once set (append-only by service convention; DB-hardened by the trigger tail).
  contentHash         String?                   // sha256 hex; null until stored; never re-written
  integrityVerifiedAt DateTime?                 // last successful re-hash match on serve (FR-018)
  integrityMismatch   Boolean   @default(false) // true once a re-hash mismatch is detected (FR-018)

  // Malware-scan gate (FR-006/FR-007/FR-008) — the access decision consults this.
  scanStatus    FileScanStatus @default(PENDING) // PENDING | PASSED | FAILED
  scanCompletedAt DateTime?                       // when the scan resolved
  scanBackend   String?                          // 'stub' | the prod scanner id (label only)

  createdAt     DateTime @default(now())
  correlationId String                           // the version correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  file         File         @relation(fields: [fileId], references: [id], onDelete: Cascade)

  @@unique([fileId, versionSequence])            // one row per file version (FR-017)
  @@index([organizationId, fileId, versionSequence(sort: Desc)]) // version history view (FR-017/US4)
  @@index([scanStatus])                          // pending-scan housekeeping (FR-007)
}
```

## Model: `FileAccessGrant`

An authorization for a **role** OR a **specific user/guest** to access a `File`,
carrying a **capability** (VIEW vs DOWNLOAD). **Default-deny** (absence = no access);
**revocable** (incl. post-session; revocation stops future + in-flight access because
the serve path re-checks `revokedAt`). Does not outlive the grantee's membership/tenant
scope (re-resolved at access time). Grant attaches to the **File**, not a version, so
it persists across versions (FR-019).

```prisma
model FileAccessGrant {
  id             String @id @default(uuid())
  organizationId String                         // tenant boundary (FR-031)
  fileId         String                         // the file this grant authorizes

  subjectType FileGrantSubjectType              // ROLE | USER (FR-010)
  // For subjectType=ROLE: the granted role (OWNER|ADMIN|HOST|ASSISTANT|PARTICIPANT|AUDITOR).
  subjectRole String?
  // For subjectType=USER: the granted account or guest identity (exactly one set).
  subjectAccountId String?
  subjectGuestId   String?

  capability FileAccessCapability               // VIEW | DOWNLOAD (FR-010)

  // Grantor attribution (FR-025).
  grantedByActorType AuditActorType             // ACCOUNT | GUEST (host/admin)
  grantedByAccountId String?
  grantedByGuestId   String?

  grantedAt DateTime  @default(now())
  revokedAt DateTime?                           // set on revoke (incl. post-session, FR-011/FR-012); null = active
  revokedByAccountId String?

  createdAt     DateTime @default(now())
  correlationId String                           // the grant correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  file         File         @relation(fields: [fileId], references: [id], onDelete: Cascade)

  // One active grant per (file, subject, capability) — re-granting is idempotent.
  @@unique([fileId, subjectType, subjectRole, subjectAccountId, subjectGuestId, capability])
  @@index([organizationId, fileId])             // a file's grants (access decision + US6 access log)
  @@index([organizationId, subjectAccountId])   // a user's grants (per-user resolution)
}
```

**Access-decision rule (default-deny — the shared `FilesAccessAuthorizer`).** A subject
may access a file at capability C iff: the file is `ACTIVE` (not PENDING_UPLOAD /
QUARANTINED / EXPIRED_DELETED) AND the current (or requested) version's `scanStatus` is
`PASSED` AND the file is not past `expiresAt`/`retentionDueAt` AND the subject is in the
file's organization AND there exists a **non-revoked** grant on the file that (a) is a
`USER` grant for the subject, OR (b) is a `ROLE` grant whose role the subject holds on
the file's meeting — with `capability >= C` (DOWNLOAD ⊇ VIEW). Anything ambiguous ⇒
**deny + audit** (`file.access_denied`).

## Model: `FileUploadAuthorization`

A **signed, scoped, single-use, expiring** upload target — the durable basis the
signed PUT and the finalize re-check (FR-002). The raw signed token lives only in the
issued URL; only its **hash** is stored (the 002 join-link / 008 grant rule).

```prisma
model FileUploadAuthorization {
  id             String @id @default(uuid())
  organizationId String                         // tenant boundary (FR-031)
  meetingId      String                         // the meeting the upload is scoped to (FR-002)
  fileId         String                         // the pending File this upload targets (new file or new version)
  versionSequence Int                           // the version this authorization will finalize (FR-017)

  // Requested-by attribution (FR-030).
  requestedByActorType AuditActorType           // ACCOUNT | GUEST (host/assistant/admin)
  requestedByAccountId String?
  requestedByGuestId   String?

  declaredType String                           // the declared MIME type (allow-list checked, FR-004)
  declaredSize Int?                             // the declared size (plan/size limit checked, FR-004)

  tokenHash String   @unique                    // SHA-256 of the signed upload token (FR-002)
  issuedAt  DateTime @default(now())
  expiresAt DateTime                            // issuedAt + FILE_UPLOAD_URL_TTL_SEC (FR-002)
  consumed  Boolean  @default(false)            // single-use: finalize consumes it (guarded CAS, FR-002/Article XII)
  consumedAt DateTime?

  createdAt     DateTime @default(now())
  correlationId String                           // the authorize correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  file         File         @relation(fields: [fileId], references: [id], onDelete: Cascade)

  @@index([organizationId, meetingId, issuedAt(sort: Desc)]) // a meeting's issued authorizations
  @@index([expiresAt])                          // expiry housekeeping
}
```

## Model: `FileAccessEvent`

The **append-only** record of a single file interaction — the full `file.*` trail.
Records **facts**, never file content (FR-027). Denormalized by `meetingId` for the
per-session timeline (013) and the evidence-pack `fileAccess` population (009 seam).
Append-only (no update/delete code path; DB-hardened by the trigger tail).

```prisma
model FileAccessEvent {
  id             String @id @default(uuid())
  organizationId String                         // tenant boundary (FR-031)
  fileId         String                         // the file this event concerns
  fileVersionId  String?                        // the specific version (null for grant/revoke/file-level)
  meetingId      String                         // denormalized for the session timeline + pack (013/009)

  eventType FileAccessEventType                 // the trust-relevant action (FR-024/FR-025)

  // Actor (FR-024/FR-030) — the resolved identity that acted, or SYSTEM.
  actorType      AuditActorType                 // ACCOUNT | GUEST | SYSTEM
  actorAccountId String?
  actorGuestId   String?
  actorRole      String?                        // resolved role at the action (for the access-log view, US6)

  capability FileAccessCapability?              // VIEW|DOWNLOAD for view/download; null otherwise
  reason     String?                            // denial/rejection/deletion reason (PII-free)
  versionSequence Int?                          // the version number accessed (US4 — "which version", FR-024)

  createdAt     DateTime @default(now())
  correlationId String                           // flows to logs + the AuditRecorder event (same id, Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  file         File         @relation(fields: [fileId], references: [id], onDelete: Cascade)

  @@index([organizationId, fileId, createdAt])   // the per-file access log (US6/FR-014)
  @@index([organizationId, meetingId, createdAt]) // the per-session timeline + evidence-pack fileAccess (013/009)
}
```

---

## Tenant scoping (`packages/database/src/tenant.ts`)

Add to `TENANT_OWNED_MODELS` (so the tenant client auto-scopes the admin reads):

```ts
// Feature 010 — files & document workflow (Article VII).
'File',
'FileVersion',
'FileAccessGrant',
'FileUploadAuthorization',
'FileAccessEvent',
```

The **public** token-in-handler surfaces (upload/list/preview/download/grant/revoke)
use the **raw** `PrismaClient` and scope every query by the token's `org` claim
**in-handler** (the 004/006/008 split) — they never receive a `TenantPrismaService`.
The **admin** library/access-log read uses `@OrgScoped` + `TenantPrismaService`
(auto-scoped). Both paths enforce the org boundary; neither can reach another org's
files (FR-031/SC-010).

## Back-relations (additive on existing models)

```prisma
// On Organization:
files                    File[]
fileVersions             FileVersion[]
fileAccessGrants         FileAccessGrant[]
fileUploadAuthorizations FileUploadAuthorization[]
fileAccessEvents         FileAccessEvent[]

// On Meeting:
files File[]
```

## State machines

**File lifecycle** (server-authoritative):

```text
PENDING_UPLOAD ──(finalize + current version scan PASSED)──▶ ACTIVE
PENDING_UPLOAD ──(authorization expires / never finalized)─▶ (swept; never ACTIVE)
ACTIVE ──(a version's scan FAILED)──────────────────────────▶ QUARANTINED   (never served, overrides grants; FR-008)
ACTIVE ──(retention/expiry sweep, not legalHold)────────────▶ EXPIRED_DELETED (blobs removed; FR-020)
QUARANTINED ─ terminal for serving (recorded; not auto-deleted unless retention applies)
EXPIRED_DELETED ─ terminal (idempotent; a re-run is a no-op; FR-021)
legalHold=true suppresses ACTIVE→EXPIRED_DELETED until the hold is lifted (FR-022)
```

**Version scan gate** (per version): `PENDING → PASSED | FAILED` (independent per
version, FR-018; a clean prior version does not bless a new one).

**Access decision** (per request, the shared authorizer): `ALLOW` only when file
ACTIVE + version PASSED + not expired + same org + a non-revoked grant ≥ capability;
otherwise `DENY` (PENDING/QUARANTINED/EXPIRED/no-grant/revoked/cross-tenant) **+ audit**.

## Append-only enforcement (migration tail — the 009 precedent)

The generated `migration.sql` tail (and a note in
`prisma/migrations-extra/append_only.sql`) adds `BEFORE UPDATE OR DELETE` triggers that
`RAISE EXCEPTION` on `FileAccessEvent` (the access trail is immutable evidence) and a
guard so a `FileVersion.contentHash`/`storageKey` cannot be **re-written** once set
(the integrity proof is immutable; only the retention sweep may NULL `storageKey` on
deletion — handled by allowing the specific ACTIVE→deleted transition, mirroring 008's
`Recording` integrity-field immutability). This is the same trigger template 009
authored for `AuditEvent`/`consent_record`/the 008 recording tables.

## V2 extensibility (designed-for, not built)

- **Co-editing / collaboration**: a future `FileEditSession`/`FileEdit` attaches to a
  `FileVersion` without reshaping `File`/`FileVersion` (versions are already the unit).
- **Structured intake authoring**: an intake *template/instance* references a `File`
  by id; the file model is unchanged.
- **Annotations/overlays**: a future `FileAnnotation` attaches to a `FileVersion`
  (parallel to 005's annotation V2) without reshaping the file model.

These are noted so the version/metadata model accommodates them later (Assumptions /
spec Out-of-Scope), per FR-017's "modeled so these can be added without reshaping".
