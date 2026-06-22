# Phase 0 Research: Files & Document Workflow (010)

Each entry is **Decision / Rationale / Alternatives considered**. The clarify-focus
items (C1–C5) come first; the feature-specific standing-decision questions and the
integration patterns (R-A … R-K) follow. All ambiguities were resolved autonomously
(overnight) from the constitution (Articles I, IV, VI, VII, VIII, IX, X, XI, XII,
XIV, XV, XVI, XVII, XIX), the product blueprint (§1 stack, §9), the standing decisions
(general + feature-specific for 010), and the **established seams in code** — 008's
`ObjectStoragePort` + `FilesystemObjectStorageAdapter`, 009's `AuditPort` /
`AuditRecorder` + `KNOWN_ACTIONS` + the evidence-pack `fileAccess: []` seam, and 006's
`FileLinkPort` + `UnavailableFileLinkAdapter` stub. The corresponding spec
clarifications are recorded in `spec.md` §Clarifications (C1–C8).

---

## C1 — Allowed file types/size limits; malware-scanning requirement

**Decision.** Uploads are constrained to an **organization-configurable allowed-type
allow-list** (MIME types) and a **maximum size**; the size ceiling is additionally
bounded by the **plan tier** via a `FilePlanLimitsPort` seam (015) with a safe
default. A violating upload is **rejected** (`422`, nothing stored/served) with a
clear, localized reason. **Malware scanning is required and gates access**: every
uploaded **version** is scanned behind a `MalwareScanPort` (a **pass-through stub**
reporting PASSED in dev/tests; a real scanner in prod). The gate is **default-deny on
the scan state**: `PENDING` ⇒ not accessible to **anyone** (including a grant-holder),
`FAILED` ⇒ **quarantined** (never served, **overriding any grant**, recorded),
`PASSED` ⇒ accessible per the grant model. Type/size are validated **at upload-finalize**
(declared at authorize, re-validated against the actual stored size) — and the
declared type is checked at authorize so a disallowed authorization is refused early.

**Rationale.** Feature-specific standing decision (verbatim: "Malware scan via a
MalwareScanPort (stub: pass-through in dev)") + Article I (security by default —
scanning is standard, not opt-in) with cross-cutting **default-deny** (a not-yet-clean
file is not openable). The allow-list/size limit + plan-tier seam follow the blueprint
clarify item and the 015 standing decision (plan limits behind a port with a safe
default). Keeping the gate behavior identical regardless of the scanner backend
(Article XV requires the PENDING/FAIL/PASS paths to be tested) means the safety
guarantee does not depend on the scanner being live tonight.

**Alternatives considered.** *Scan asynchronously and allow access optimistically
until a fail* — rejected: violates default-deny on a security boundary (a malicious
file could be served before the scan completes). *Per-file (not per-version) scan* —
rejected: a clean v1 must not bless a malicious v2 (FR-018); each version is
independently scanned. *Hard-coded type/size* — rejected: the blueprint requires
org-configurable limits + a plan-tier ceiling.

## C2 — Encryption (at rest/in transit) and key custody for DPDP

**Decision.** File blobs are **encrypted at rest** behind a `FILE_OBJECT_STORAGE_PORT`
bound to a `FilesystemObjectStorageAdapter` that is a **structural copy of 008's**
`recording/object-storage.port.ts` `FilesystemObjectStorageAdapter`: it writes
`[12-byte IV][16-byte GCM tag][AES-256-GCM ciphertext]` under a **gitignored**
`FILE_STORAGE_DIR`, at an **org-namespaced key** (`org/<orgId>/file/<fileId>/v<seq>`),
with **idempotent `delete`** (a missing key is a no-op) and a path-traversal guard.
The production binding behind the same port is the in-region (AWS Mumbai)
S3-compatible adapter (encrypt-at-rest, same key namespace) — **not built tonight**.
In transit, upload and access are via **signed, scoped, expiring URLs** (the
transport is encrypted by the platform). Key custody follows the platform's at-rest
key management (the same shape as 008's `RECORDING_ENC_KEY` → a separate
`FILE_ENC_KEY`) and resides **in-region**. **No file blob is ever committed to the
repository.**

**Rationale.** Feature-specific standing decision (verbatim: "Secure upload via
signed, expiring, scoped URLs into an ObjectStoragePort (reuse the pattern from 008 …).
Encrypted at rest. … never commit file blobs; store under a gitignored dir") +
Articles IV/IX (DPDP residency, data minimization). Reusing 008's proven adapter shape
inherits its residency/encryption/idempotent-delete guarantees and avoids a parallel
storage mechanism.

**Alternatives considered.** *Reuse 008's exact `OBJECT_STORAGE_PORT` token + dir* —
rejected: files and recordings are different data classes with different retention and
different keys; a separate port + env (`FILE_STORAGE_DIR`/`FILE_ENC_KEY`) keeps them
isolated and independently configurable while reusing the **adapter code shape**.
*Store blobs in Postgres (bytea)* — rejected: the constitution + standing decision put
content behind the object-storage seam, never in the DB. *Unencrypted dev store* —
rejected: a constitutional violation (encrypt-at-rest is non-optional) and a
divergence from 008.

## C3 — Access-grant granularity (per-file / per-role / per-participant) + revocation of already-downloaded files

**Decision.** Access is **default-deny** and granted at **per-role** and
**per-individual-user** granularity, each grant carrying a **capability**
(`VIEW` vs. `DOWNLOAD`). A non-granted user cannot **list / preview / download**
(cannot even discover the file). **Revocation** is allowed **any time, including
after the session ends**, is **idempotent**, and is effective for **not-yet-completed**
accesses: a **signed access URL already issued stops working** because the serve path
**re-checks the live grant** (the URL carries the grant id; a revoked/expired grant
fails the re-check). A file **already fully downloaded to a device before revocation
cannot be recalled** — this limit is **stated explicitly**; revocation governs
**future** access **through the system**.

**Rationale.** Feature-specific standing decision (verbatim: "Role-gated visibility:
default-deny; RBAC + explicit per-file/per-user grants; revocation") + the blueprint
acceptance criteria ("visible only to roles/users granted access"; "An Admin can
revoke file access after a session ends") + Article VI (least privilege, default-deny).
Making the serve path re-check the live grant (rather than trusting a self-contained
URL) is what makes revocation strong for in-flight access — the meaningful guarantee
the system *can* keep. The "already-downloaded cannot be recalled" bound is an honest
physical fact stated to the user (testable, not implied away).

**Alternatives considered.** *Self-contained signed URL with no server-side re-check* —
rejected: a revoked user could complete a download with a still-unexpired URL
(violates FR-012). *Per-file ACL only (no per-role)* — rejected: the spec needs "all
hosts on this meeting may see this file" (per-role) AND "this specific client" (per-
user). *Single grant = full access* — rejected: VIEW-without-DOWNLOAD is an explicit
capability requirement (FR-010).

## C4 — Expiry default + interaction with retention policy (014) and legal hold

**Decision.** A file becomes **inaccessible and its encrypted blob(s) deleted** when it
passes its **expiry** (a safe default — `createdAt + FILE_RETENTION_DEFAULT_DAYS`, or
an explicit per-file `expiresAt`) or its **retention** boundary, on a
**server-authoritative**, **idempotent** schedule (deleted **exactly once**; a re-run
is a no-op) — the **same `@nestjs/schedule` + `FOR UPDATE SKIP LOCKED` sweeper shape**
as 008's `RecordingRetentionSweeper`. The retention **value** and **legal-hold** state
are **owned by 014** and consumed here via a `FileRetentionPolicyPort` with a **safe
default** (nothing is force-deleted before retention/hold permits). **Legal hold
overrides retention**: a held file is **not deleted** past retention until the hold is
**lifted**, then becomes deletable on the next run; expiry/deletion is recorded.

**Rationale.** Feature-specific standing decision (verbatim: "Server-authoritative
expiry/retention deletion (Article X), honor legal hold") + Articles IX/X (every data
class has a configurable retention + a defined deletion path; all time-based firing is
server-side, idempotent, bucketed). Build-order rule: 014 owns retention-value config
+ legal-hold administration, so this feature honors the seam with a safe default and
**records** retention actions (parallel to 008 seaming retention to 014). The
idempotent exactly-once deletion mirrors 008's storage-seam `delete` contract.

**Alternatives considered.** *Client-driven deletion* — rejected: Article X (clients
never own deletion truth). *Hard-delete on expiry ignoring legal hold* — rejected: a
DPDP violation (a held file destroyed is a violation); the hold wins while active.
*A new scheduler mechanism* — rejected: reuse the proven 006/008 sweeper pattern
(`@nestjs/schedule` + `FOR UPDATE SKIP LOCKED`, BullMQ deferred per standing decision).

## C5 — Preview rendering (server-side vs. client) and its privacy implications

**Decision.** **Preview is gated and audited exactly like a download.** A user with
access may preview an approved file **without downloading**, but the preview is subject
to the **same access control, malware-scan gate, and per-access audit** (a preview the
viewer may not access is **denied**; a served preview is **recorded as an access**).
The concrete **rendering mechanism** is a plan choice: tonight, preview is served by
the **same signed-GET serve path** as download but with capability `VIEW` (the response
is `Content-Disposition: inline` and `Cache-Control: no-store`; the bytes are decrypted
in-region and streamed) — i.e. **server-decrypted, client-rendered from the in-region
response**, never persisted to disk on the client. Preview never exposes content to a
non-grantee and never leaves the region.

**Rationale.** Blueprint clarify item (preview rendering + privacy) + Articles VI/XIV
(default-deny access; every access audited). Treating preview as a first-class
**audited access** (not a lighter-weight peek) closes the obvious leak (an un-audited
preview that bypasses the scan or the grant) while leaving the rendering technique to
the plan. Reusing the serve path (capability VIEW vs DOWNLOAD differing only in the
`Content-Disposition` header + the audit action) avoids a second code path and a second
auth point.

**Alternatives considered.** *Server-rendered thumbnail/PDF raster* — designed-for but
not required tonight (it is a rendering technique, not a behavior); the behavioral
requirement (gate + audit) holds regardless. *Un-audited inline preview* — rejected:
a preview that bypasses the audit is an un-audited back door (FR-015). *Client decrypts
the raw blob* — rejected: the client never receives the ciphertext or the key; the
server decrypts in-region and streams plaintext over the signed transport.

---

## R-A — Boundary: this feature OWNS files; it replaces 006's `FileLinkPort` stub

**Decision.** This feature provides the **real `FileLinkPort` adapter**
(`FilesFileLinkAdapter`) implementing the **unchanged** `FileLinkPort` interface
(`resolveAccess(fileRef, viewerKey): Promise<{renderable, accessible}>`). It resolves
`renderable = true` always (a reference always renders) and
`accessible = (the viewer holds a non-revoked grant on the file AND the file's current
version is scan-PASSED AND the file is not expired/quarantined/deleted AND the viewer
is in the file's organization)` — **default-deny at the file owner**. The
`ChatModule` provider binding for `FILE_LINK_PORT` is **repointed** from
`UnavailableFileLinkAdapter` to `FilesFileLinkAdapter` (importing `FilesModule`);
`chat.service.ts` is **unchanged** (it still stores only `fileRef` and calls
`resolveAccess` — confirmed in `chat.service.ts:495 resolveFileLink`). The `fileRef`
shape chat already stores (an opaque file id reference) is the contract; the adapter
parses it to a `File` id and the `viewerKey` to an account/guest identity.

**Rationale.** Orchestrator build-order obligation (verbatim) + the seam exists in code
exactly as required (`file-link.port.ts` documents "When 010 lands it REPLACES the
binding"). Consuming the interface unchanged preserves Article XI (the contract is
frozen; only the binding moves) and means the 006 drop-in contract test
(`chat-file-link-port.spec.ts`) is the acceptance bar for the replacement.

**Alternatives considered.** *Change the `FileLinkPort` interface to pass more context*
— rejected: the interface is frozen; the adapter resolves `fileRef`+`viewerKey` to the
full file/grant state itself. *Have chat own the access decision* — rejected: chat
must never decide access (default-deny at the **file** owner); chat stores only the
reference.

## R-B — `viewerKey` ↔ identity resolution for the chat-link adapter

**Decision.** Chat passes `principal.resolvedIdentityKey` as the `viewerKey`
(confirmed in `chat.service.ts`), an opaque identity key derived from the account or
guest identity. The `FilesFileLinkAdapter` resolves this key to an `(accountId |
guestIdentityId, organizationId)` and evaluates the file's grants for that subject
(per-user grant on the subject, OR a per-role grant the subject's role on the file's
meeting satisfies). A cross-tenant `viewerKey` (an identity not in the file's org)
resolves to `accessible:false`.

**Rationale.** The adapter must make the **same** access decision the file-access
serve path makes, so it reuses the access-authorization logic (a shared
`FilesAccessAuthorizer` consulted by both the serve path and the link adapter) —
one source of truth for "may this subject open this file" (default-deny, scan gate,
expiry, tenant). This keeps SC-009 (the link tracks the file's state: revoke/expire/
quarantine/cross-tenant ⇒ not accessible) trivially true.

**Alternatives considered.** *Duplicate the access logic in the adapter* — rejected:
two code paths drift; a shared authorizer guarantees the link and the serve path agree.

## R-C — Evidence-pack `fileAccess` population (009's present-but-empty seam → populated)

**Decision.** This feature emits `file.*` through the **unchanged** `AuditRecorder`
(now the live 009 hash-chained store), and populates 009's `EvidencePackService`
`fileAccess` section (currently `fileAccess: []`, line 83) by composing it from this
feature's **`FileAccessEvent`** rows for the session's meeting. The composition reads
the `FileAccessEvent` rows for the pack's `sessionRef`/meeting (tenant-scoped,
redaction-aware — the support profile sees metadata only, never content — content is
never in the row anyway), shaped as a `fileAccess` array parallel to the `recording`
section. The pack **shape is unchanged** — the field already exists; only its
population is added.

**Rationale.** Orchestrator obligation + 009's plan records the seam ("010 emits
`file.*` audit actions (added to the taxonomy) → the pack's `fileAccess` section
populates with no pack reshape"). The `FileAccessEvent` rows carry exactly the
per-access facts (who/which-file-version/when/action) the pack needs, are append-only,
and are denormalized by meeting for the per-session view.

**Alternatives considered.** *Compose `fileAccess` from the `AuditEvent` rows
(the `file.*` audit events)* — viable (they are hash-chained), but the `FileAccessEvent`
table is the denormalized, per-meeting-indexed source designed for the timeline/pack
(parallel to how 008's pack reads `RecordingAccessEvent`, not the raw audit rows). The
plan uses the `FileAccessEvent` source for shape-parity with 008; the audit rows remain
the integrity record. *Reshape the pack* — rejected: the seam is "no pack reshape".

## R-D — Object storage seam: separate port + adapter vs. reuse 008's token

**Decision.** A **separate** `FILE_OBJECT_STORAGE_PORT` token bound to a
`FilesystemObjectStorageAdapter` that is a **structural copy** of 008's adapter (same
encrypt-at-rest layout, same idempotent delete, same path guard), under a separate
`FILE_STORAGE_DIR` + `FILE_ENC_KEY`. Org-namespaced key:
`org/<organizationId>/file/<fileId>/v<segmentSequence>`.

**Rationale.** Files and recordings are distinct data classes (distinct retention,
distinct keys, distinct dirs); a separate port keeps them isolated while reusing the
**proven adapter code shape** (encrypt-at-rest, idempotent delete). This is the
build-order-correct interpretation of "reuse the pattern from 008" — reuse the
**pattern/shape**, not the same physical store.

**Alternatives considered.** *Share 008's `OBJECT_STORAGE_PORT`* — rejected (see C2):
couples two data classes and their keys/dirs. *A new bespoke store* — rejected:
needless divergence from the established adapter.

## R-E — Signed upload + access URLs: mechanism

**Decision.** Both the **upload-target** URL and the **preview/download** URL are
**capability URLs** carrying an **HS256 JWT minted with the existing `TokenService`/
`jose` key** (the 002/004/008 pattern — NOT a new crypto scheme). The **upload** token
claims: `fileId` (or a pending-file id), `uploadAuthorizationId` (the single-use
record), `organizationId`, `cap: 'upload'`, `exp` (`FILE_UPLOAD_URL_TTL_SEC`). The
**access** token claims: `fileId`, `versionId`, `grantId`, `cap: 'VIEW'|'DOWNLOAD'`,
`organizationId`, `exp` (`FILE_ACCESS_URL_TTL_SEC`). The signed PUT/GET endpoints
**re-verify the token server-side on every call** and **re-check the live state**
(upload: the authorization is still single-use-unconsumed + unexpired; access: the
grant is still non-revoked + the file is scan-PASSED + not expired/quarantined). The
raw token lives only in the issued URL; only a **token hash** is stored on the
authorization/grant record (the 002 join-link rule, the 008 `RecordingAccessGrant`
shape).

**Rationale.** Standing decision (signed, expiring, scoped URLs) + Article XII (the
serve re-check makes revocation effective for in-flight access, FR-012) + reuse of the
existing token key (no new crypto, Article XVII). Single-use upload (consume the
authorization at finalize) makes upload idempotent + non-reusable (FR-002).

**Alternatives considered.** *A real presigned S3 URL* — that is the prod binding's
job; tonight the filesystem store is fronted by the API's signed GET/PUT (a
capability URL the API verifies), exactly as 008 fronts the filesystem media with a
signed GET. *A long-lived bearer* — rejected: the upload/access credential must be
scoped + expiring + single-use, not a general write key.

## R-F — Per-version integrity hash + serve-time check

**Decision.** Each `FileVersion` carries a `contentHash` = `sha256(plaintext bytes)`
computed at finalize (Node `crypto.createHash('sha256')`, the 008 `contentHash`
shape). On **serve** (preview/download), the decrypted bytes are re-hashed and compared
to the stored `contentHash`; a **mismatch** (storage-layer corruption/tamper, or the
GCM auth-tag failure the filesystem adapter already surfaces as `null`) is treated as
**unreadable** — the file is **not served as if intact**; a `409`/`422`
`FILE_UNREADABLE` is returned and the condition is **recorded** (`file.integrity_mismatch`).

**Rationale.** FR-018/SC-012 (a version whose stored bytes fail the integrity check is
treated as unreadable, surfaced/recorded). The filesystem adapter's `get` already
returns `null` on a GCM tag failure (`object-storage.port.ts:104`) — the serve path
treats `null`/mismatch identically as unreadable.

**Alternatives considered.** *Skip the serve-time check (trust at-rest)* — rejected:
the spec requires detecting a storage-layer mismatch on serve. *Serve corrupt bytes
with a warning* — rejected: never deliver tampered/corrupt bytes.

## R-G — Malware-scan gate state machine + where it is enforced

**Decision.** A `FileVersion.scanStatus` is `PENDING` at finalize, transitions to
`PASSED` or `FAILED` via the `MalwareScanPort` (the stub returns PASSED synchronously;
a real scanner is async and updates the row). The **access decision** (serve, list,
chat-link, preview) consults the **current version's** `scanStatus`: `PENDING` ⇒
deny (`FILE_SCAN_PENDING`, 403/409) for **everyone incl. grant-holders**; `FAILED` ⇒
the file is set to lifecycle `QUARANTINED` and access is **always denied**
(`FILE_QUARANTINED`), **overriding any grant**; `PASSED` ⇒ access per the grant model.
The gate is enforced in the shared `FilesAccessAuthorizer` (consulted by serve + list +
link), not in the UI.

**Rationale.** FR-006/FR-007/FR-008 + Article I (security boundary). Enforcing the gate
in the shared authorizer (one place) means the chat-link, the list, the preview, and
the download all honor it identically (SC-003), and a FAILED scan overriding a grant is
a single rule.

**Alternatives considered.** *Gate only the download* — rejected: list/preview/chat-link
must all honor it (a pending file is invisible-for-opening). *A grant beats a failed
scan* — rejected: the security boundary wins (FR-008, the edge case "Malware scan fails
after a grant was already issued").

## R-H — Versioning: history preservation + grant continuity

**Decision.** A `File` holds a `currentVersionId` pointer; uploading a new version
creates an **immutable** `FileVersion` (own blob key, own `contentHash`, own
`scanStatus`) and advances `currentVersionId` — **prior versions are never overwritten
or deleted** (history is complete; retrievable by authorized actors per the access
model). **Grants attach to the `File`, not a version**, so a grant **continues to
apply** across versions (no silent loss); a version change never **widens** access (the
grant set is unchanged). The serve path serves the **current** version by default;
an authorized actor may request a specific prior `versionId` (still gated by the grant
+ that version's own scan + the file's lifecycle).

**Rationale.** FR-017/FR-018/FR-019 + the V2 extensibility note (versions/metadata
modeled so co-edit/annotations attach later without reshape). Grant-on-file (not
grant-on-version) is what makes grant continuity automatic.

**Alternatives considered.** *Grant per version* — rejected: a new version would
silently lose the grant (FR-019). *Overwrite the blob on new version* — rejected:
history must be preserved (FR-017).

## R-I — Audit vs. telemetry for file access; the `file.*` catalog

**Decision.** **File access is ALWAYS audited** (unlike the 004–007 per-viewer
telemetry split) — preview and download both have evidentiary value (FR-024). The
`FILE_ACTIONS` catalog (added to `packages/shared/src/audit.ts` and the recorder's
`KNOWN_ACTIONS`) is: `file.uploaded`, `file.version_added`, `file.viewed`,
`file.downloaded`, `file.access_granted`, `file.access_revoked`, `file.quarantined`,
`file.expired`, `file.deleted`, `file.access_denied`, `file.integrity_mismatch`,
`file.upload_rejected` (type/size). A **list** (file index read) is **not** an audit
action (a self-listing of permitted files is not trust-relevant — the 004/006/008
read convention); admin library/access-log **reads** are not audited. The payload
carries facts/ids/version/capability only — **never** file content or a signed-URL/
storage credential (FR-027).

**Rationale.** FR-024..FR-027 + the 008 audit-vs-telemetry precedent (access always
audited; reads not). Defining the catalog in the single shared place (`audit.ts`) so
the recorder's runtime allowlist picks it up and the taxonomy check passes — exactly
how 008's `RECORDING_ACTIONS` is wired.

**Alternatives considered.** *Treat preview as telemetry (not audit)* — rejected: a
served preview is an access with evidentiary value (FR-015, "preview is not an
un-audited back door"). *Audit the list read* — rejected: a self-listing is not
trust-relevant (the read convention).

## R-J — Idempotent retention sweep (mirrors 008)

**Decision.** The `FilesRetentionSweeper` mirrors `RecordingRetentionSweeper` exactly:
a `@Cron(EVERY_MINUTE)` gated by `FILE_RETENTION_SWEEP_ENABLED`, claiming due files
(lifecycle `ACTIVE` AND (`retentionDueAt` <= now OR `expiresAt` <= now) AND
`legalHold=false`) with `FOR UPDATE SKIP LOCKED` in bounded batches; for each: delete
**every version's** blob via the idempotent `ObjectStoragePort.delete`, then a
**guarded** `updateMany` flipping `ACTIVE → EXPIRED_DELETED` + clearing storage keys
+ setting `deletedAt`/`deletionReason` (the **exactly-once** primitive — a re-run finds
the row no longer ACTIVE-due and skips), then record `file.expired`/`file.deleted`
(SYSTEM) + an append-only `FileAccessEvent`. A due+held file is **logged** as
suppressed (the hold delays, never cancels). The integrity hashes/access records
survive (facts only). Exposes `sweepDueFiles()` for direct test invocation (no `@Cron`
wait).

**Rationale.** Article X + the proven 006/008 sweeper. Tests invoke it directly
(the app.module disables `ScheduleModule` under `NODE_ENV=test`, confirmed line 111).

**Alternatives considered.** *A bespoke scheduler* — rejected: reuse the proven shape.
*BullMQ* — deferred per standing decision (until scale requires).

## R-K — Upload finalize idempotency + the single-use authorization

**Decision.** Upload is a **two-phase** flow: (1) **authorize** creates a
`FileUploadAuthorization` (single-use, scoped to org+meeting, expiring) + a pending
`File`/`FileVersion` row and returns the signed PUT URL; (2) the client PUTs the bytes
to the signed target (the API stores ciphertext + computes `contentHash`); (3)
**finalize** consumes the authorization (a guarded `updateMany` flipping
`consumed=false → true`) and marks the version `PENDING`-scan + the file `ACTIVE`. A
**re-finalize** of an already-consumed authorization is an **idempotent no-op**
returning the already-created version (`409` only on a genuinely invalid/expired
authorization). An expired authorization is **refused** (`UPLOAD_AUTHORIZATION_EXPIRED`,
409) and any partial blob never becomes an accessible file (the file stays pending/is
swept).

**Rationale.** Article XII (idempotency) + FR-002 (single-use, expiring, refused when
expired) + the edge case "Upload authorization expires before the upload completes".
The guarded consume is the exactly-once primitive (the 008 CAS shape).

**Alternatives considered.** *One-shot upload (no authorize phase)* — rejected: the
spec requires a signed, scoped, single-use, expiring **authorization** distinct from a
general write. *Trust the client to finalize once* — rejected: the guarded consume
makes finalize idempotent server-side.

---

## Open items / forward seams (carried into plan §Deferred dependencies)

- **012 consent** — `ConsentGatePort` permissive default now; real gate + 011
  composition later.
- **014 retention value + legal hold** — `FileRetentionPolicyPort` safe default now;
  value/hold from 014 later.
- **015 plan-tier quota** — `FilePlanLimitsPort` safe default now; per-plan ceiling
  later.
- **Malware scanner** — `MalwareScanPort` pass-through stub now; real scanner later.
- **Production S3 store** — `FILE_OBJECT_STORAGE_PORT` filesystem-fallback now; S3
  (AWS Mumbai) later.
- **013 session-timeline** — `FileAccessEvent` rows are the outbound source; no
  timeline view here.

All resolved; **no `NEEDS CLARIFICATION` remains**.
