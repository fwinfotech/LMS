# Feature Specification: Files & Attachments (Object Storage)

**Feature Branch**: `058-files-attachments`

**Created**: 2026-06-20

**Status**: Draft

**Input**: User description: "Bucket-3 files: object-storage StoragePort + an S3/MinIO adapter, an attachments schema (attachment nodes linked to entities by edges), signed-URL upload/download routes, and web + mobile upload UI. Table-stakes for a PM tool; the roadmap CLAIMS a storage port that does NOT exist — net-new."

## User Scenarios & Testing *(mandatory)*

<!--
  Today NovaFlow has no way to attach a file to anything: no storage package, no attachments table, no
  presign route, no S3/MinIO dependency. The roadmap (and reports) CLAIM a "storage port built"; the gap
  analysis (docs/PRODUCT-GAP-ANALYSIS.md, row "Files / attachments / object storage": High / XL) marks
  this claim false and net-new. This epic delivers attachments as first-class graph citizens — an
  attachment is a NODE, its relationship to a task/doc/goal is an EDGE — with file bytes living in object
  storage behind a StoragePort (per constitution: "Ports before runtimes"), reached only through
  short-lived signed URLs. Authentication and ownership land in dependency 041 (Identity & Access); this
  epic assumes the resolved server-side Principal (account + workspace + role) and enforces RBAC and
  workspace isolation on every file operation.
-->

### User Story 1 - Attach a file to a task (upload) (Priority: P1)

A member viewing a task wants to attach supporting material — a screenshot, a PDF spec, a CSV. They pick
a file, the system records its metadata as an attachment node linked to the task, and the file bytes are
uploaded directly to object storage via a short-lived signed URL. After upload completes the attachment
appears in the task's attachment list with its name, size, and type.

**Why this priority**: Uploading and linking a file is the irreducible core of the feature — without it
there is nothing to download, list, or remove. It is the table-stakes capability the gap analysis calls
out. Delivered alone it is already a usable MVP: a user can attach evidence to work.

**Independent Test**: As an authenticated member, request an upload for a chosen task with a filename,
content type, and byte size; receive a signed upload target and an attachment id in a pending state; PUT
the bytes to the signed target; confirm the upload; then list the task's attachments and see exactly one
attachment in a ready state with the correct name, size, and type, linked to that task by an edge.

**Acceptance Scenarios**:

1. **Given** an authenticated member and an existing task they can update, **When** they request an upload with a filename, declared content type, and declared size within limits, **Then** the system creates an attachment node (status `pending`) linked to the task by an `attached_to` edge and returns a single-use, short-lived signed upload URL plus the attachment id in the `{ data, meta }` envelope.
2. **Given** a returned signed upload URL, **When** the client PUTs the file bytes to it before it expires, **Then** the object store accepts the bytes and the bytes are not routed through the API process.
3. **Given** the bytes have been uploaded, **When** the client calls the confirm/finalize endpoint for that attachment id, **Then** the attachment node transitions to `ready`, records the stored size and a content checksum, and becomes visible in listings.
4. **Given** a finalized attachment, **When** the member lists the task's attachments, **Then** the attachment is returned with name, content type, size, uploader, and creation time.
5. **Given** a guest role (read-only), **When** they attempt to request an upload, **Then** the system rejects it with a machine-readable authorization error and creates no attachment node.

---

### User Story 2 - Download / preview an attachment (Priority: P1)

A person who can see a task wants to open one of its attachments. They click the attachment; the system
issues a short-lived signed download URL scoped to that exact object, and the file opens or downloads.

**Why this priority**: An attachment that cannot be retrieved has no value. Download is co-essential with
upload and shares the same signed-URL and authorization machinery, so it belongs in the P1 MVP.

**Independent Test**: As a user who can read a task, request a download URL for one of its `ready`
attachments; receive a short-lived signed URL; fetch the bytes and confirm they match what was uploaded;
then confirm a user from a different workspace requesting the same attachment id is denied.

**Acceptance Scenarios**:

1. **Given** a `ready` attachment on a task the user can read, **When** they request a download URL, **Then** the system returns a short-lived signed download URL scoped to that single object and an expiry.
2. **Given** a returned signed download URL, **When** the client fetches it before expiry, **Then** it receives the original bytes; the response advertises the stored content type and original filename.
3. **Given** a `pending` (not yet finalized) attachment, **When** a user requests a download URL, **Then** the system refuses with a machine-readable error indicating the file is not yet available.
4. **Given** an attachment in workspace A, **When** a principal authenticated in workspace B requests a download URL for it, **Then** the system responds as if it does not exist (no cross-workspace leak of existence or content).

---

### User Story 3 - List, view, and remove attachments on any entity (Priority: P2)

A user manages the attachments on a task, doc, or goal: they see all files linked to it and can remove
one they are permitted to remove. Removing detaches the file from the entity and deletes the stored
object, while preserving the append-only audit trail of what happened.

**Why this priority**: Listing makes attachments discoverable beyond the upload moment, and removal is
needed for correction and housekeeping; both build on P1 but are not required for the first usable slice.

**Independent Test**: Attach two files to a doc; list them and confirm both appear with metadata; remove
one as a user permitted to remove it; confirm it disappears from the list, its stored object is gone, and
an audit entry records the removal; confirm a member who is not the uploader and lacks elevated role
cannot remove the other.

**Acceptance Scenarios**:

1. **Given** an entity with several attachments, **When** an authorized user lists them, **Then** all `ready` attachments linked to that entity are returned with metadata, ordered deterministically (e.g. newest first).
2. **Given** an attachment, **When** its uploader (or an admin/owner) removes it, **Then** the `attached_to` edge is removed, the attachment node is soft-deleted, the underlying object is deleted from storage, and an audit entry is written.
3. **Given** an attachment uploaded by another member, **When** a non-owner member without elevated role attempts to remove it, **Then** the system rejects with an authorization error and the attachment is unchanged.
4. **Given** the same file content attached to two different entities, **When** one attachment is removed, **Then** the other attachment and its bytes remain intact.

---

### User Story 4 - Upload from the web app (Priority: P2)

A web user drags a file onto a task (or uses a file picker), sees upload progress, and on completion sees
the attachment listed inline — without leaving the page or refreshing.

**Why this priority**: The browser is the primary surface; an end-to-end UI turns the API into a usable
feature. It depends on P1/P2 endpoints and so follows them.

**Independent Test**: In the web app, open a task, drop a file, observe a progress indicator, and confirm
the attachment appears in the task's attachment list on success; trigger a failed upload (oversized file)
and confirm an inline error banner appears and no orphaned ready attachment is shown.

**Acceptance Scenarios**:

1. **Given** a task detail view, **When** the user selects or drops a file, **Then** the UI requests an upload target, uploads directly to storage with a visible progress indicator, finalizes, and shows the new attachment in the list.
2. **Given** an upload in progress, **When** it fails (network error, oversized, rejected type), **Then** the UI shows a non-blocking error banner (never a blank screen) and the list shows no half-uploaded entry.
3. **Given** a listed attachment, **When** the user clicks it, **Then** the UI obtains a download URL and opens/downloads the file; **When** the user removes it (if permitted), **Then** it disappears from the list.

---

### User Story 5 - Upload from the mobile app (Priority: P3)

A mobile user attaches a photo from their camera/library or a document to a task and sees it appear in
the attachment list.

**Why this priority**: Mobile capture (photos in the field) is high-value but secondary to the web flow;
it reuses the same shared client logic and endpoints.

**Independent Test**: In the mobile app, pick a photo/document for a task, upload it, and confirm it
appears in the task's attachment list with the correct metadata; confirm a permitted user can open it.

**Acceptance Scenarios**:

1. **Given** a task in the mobile app, **When** the user picks an image or document, **Then** the app uploads it directly to storage and shows it in the attachment list on success.
2. **Given** a flaky connection, **When** the upload fails, **Then** the app surfaces a retryable error and leaves no orphaned ready attachment.

---

### Edge Cases

- **Declared vs. actual size/type mismatch**: the client declares one size/type at presign but uploads
  something larger or different. The system MUST reject finalization when the stored object's size/type
  violates the declared/allowed bounds and MUST NOT mark such an attachment `ready`.
- **Abandoned uploads**: a presign is issued but the bytes are never uploaded or never finalized. The
  attachment stays `pending` and MUST be reapable (expired and garbage-collected) so it never appears in
  listings or counts against quotas indefinitely.
- **Signed URL expiry / replay**: a download or upload URL is used after its TTL, or an upload URL is
  reused for a second object. Expired URLs MUST fail at the store; upload URLs MUST be single-object
  scoped so they cannot be repurposed.
- **Oversized file**: a file exceeding the per-file size limit is presented. The system MUST refuse at
  presign time (declared size) and again at finalize (actual size).
- **Disallowed content type**: a content type outside the allow-list (e.g. an executable) is presented.
  The system MUST refuse and MUST NOT issue an upload URL.
- **Duplicate finalize / idempotent confirm**: the confirm endpoint is called twice (retry). The second
  call MUST produce exactly one ready attachment (idempotent), not a duplicate or an error storm.
- **Target entity deleted mid-upload**: the task being attached to is deleted before finalize. Finalize
  MUST fail gracefully with a machine-readable error and not orphan a ready attachment on a dead entity.
- **Cross-workspace target**: a presign request names a target node in another workspace. The system MUST
  respond as if the target does not exist.
- **Storage backend unavailable**: object storage is unreachable. The API MUST return a machine-readable
  error (not a 500 for a foreseeable outage path) and MUST NOT leave a `ready` node with no bytes.
- **Removal when bytes already gone**: removing an attachment whose object is already missing MUST still
  succeed (detach + soft-delete + audit), treating the missing object as already-deleted.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST define a storage abstraction (StoragePort) for object operations — at minimum issue-signed-upload-URL, issue-signed-download-URL, head/stat object, and delete object — with at least one concrete adapter for an S3-compatible store (AWS S3 / MinIO).
- **FR-002**: The system MUST keep file bytes out of the API process: uploads and downloads MUST flow directly between the client and the object store via signed URLs; the API MUST NOT proxy file bodies.
- **FR-003**: The system MUST represent each attachment as a graph node (type `attachment`) carrying at least: original filename, content type, declared size, stored size, content checksum, storage key/locator, status (`pending` → `ready` → `removed`), uploader account id, and timestamps.
- **FR-004**: The system MUST link an attachment to its target entity (task/doc/goal/any node) via an edge (type `attached_to`), so an attachment is discoverable by traversing from the entity, with one `attached_to` edge per attachment node.
- **FR-005**: The system MUST carry `workspace_id` on every attachment node, edge, and stored-object key, and MUST never expose, download, list, or delete an attachment across workspace boundaries (Art. II).
- **FR-006**: Users MUST be able to request an upload for a target entity they are authorized to modify; the system MUST create the attachment node (`pending`) and return a single-use, single-object-scoped, short-lived signed upload URL.
- **FR-007**: The system MUST refuse to issue an upload URL when the declared size exceeds the configured per-file limit or the declared content type is not on the configured allow-list, returning a machine-readable error and creating no `ready` node.
- **FR-008**: Users MUST be able to finalize/confirm an upload; the system MUST verify the stored object exists and its actual size/type satisfy the declared/allowed bounds before transitioning the attachment to `ready` and recording stored size and checksum.
- **FR-009**: The finalize operation MUST be idempotent under retry (carry an idempotency mechanism), producing exactly one `ready` attachment for one logical upload (Art. VI).
- **FR-010**: Users MUST be able to request a short-lived signed download URL for a `ready` attachment they are authorized to read; the URL MUST be scoped to that single object and carry an expiry.
- **FR-011**: The system MUST refuse download-URL issuance for non-`ready` attachments and MUST refuse for principals who cannot read the linked entity, with a distinct machine-readable error per case.
- **FR-012**: Users MUST be able to list the attachments linked to an entity they can read; the listing MUST return `ready` attachments with metadata in a deterministic order and MUST exclude removed/pending attachments.
- **FR-013**: Users MUST be able to remove an attachment when authorized (uploader, or admin/owner per the role matrix); removal MUST detach the edge, soft-delete the attachment node, delete the underlying stored object, and write an audit entry — and MUST succeed even if the stored object is already absent.
- **FR-014**: Authorization for every file operation MUST be enforced server-side from the resolved Principal (Art. III): a lower role cannot perform a higher action, and ownership (`created_by`/uploader) governs removal; client-supplied role/claims MUST NOT decide access.
- **FR-015**: All file operations MUST emit machine-readable errors within the `{ data, meta }` / `{ error: { code } }` envelope and MUST NOT return a 500 for foreseeable bad input or expected outage paths (Art. IX).
- **FR-016**: Every consequential file action (upload finalized, download issued, attachment removed) MUST be recorded in the append-only audit log with actor, workspace, target, and timestamp (Art. V); audit history MUST never be mutated or deleted by removal.
- **FR-017**: The system MUST reap abandoned `pending` attachments (presigned but never finalized past a TTL), removing their node and any partial object, so they never surface in listings or counts.
- **FR-018**: The system MUST support configuration of: per-file size limit, allowed content types, signed-URL TTLs (upload and download), bucket/prefix, and storage backend endpoint/credentials — without code changes per environment.
- **FR-019**: The web app MUST let a user attach a file (picker or drag-and-drop) to a supported entity with visible upload progress, list existing attachments, open/download an attachment, and remove one when permitted — surfacing failures as an inline banner/boundary, never a blank screen.
- **FR-020**: The mobile app MUST let a user attach an image (camera/library) or document to a supported entity, see it in the attachment list on success, and open a permitted attachment.
- **FR-021**: Client upload/download/list logic MUST live in a shared package reused by web and mobile (Art. X), with platform shells as thin presentation only.
- **FR-022**: The system MUST validate all request inputs (filename, content type, declared size, target id, attachment id) at the boundary and reject malformed input with precise machine-readable errors.

### Key Entities *(graph model)*

- **Attachment (node, type `attachment`)**: A file's metadata as a first-class graph node. Properties:
  `filename` (original name), `contentType`, `declaredSize`, `storedSize`, `checksum`, `storageKey`
  (opaque object locator, workspace-prefixed), `status` (`pending` | `ready` | `removed`), `uploadedBy`
  (account id / `created_by`), `createdAt`, `finalizedAt`. Carries `workspace_id`. Bytes live in object
  storage, never in the node or in Postgres.
- **attached_to (edge, type `attached_to`)**: Connects an `attachment` node (from) to the entity node it
  belongs to (to) — a task, doc, goal, or any node. The traversable link that makes attachments
  discoverable from the entity. Carries `workspace_id`.
- **Stored Object (object-storage record, not a graph node)**: The opaque byte blob behind an attachment,
  addressed by `storageKey` under a workspace-scoped bucket/prefix. Reachable only via signed URLs issued
  through the StoragePort. Its lifecycle (create on upload, delete on removal/reap) mirrors the
  attachment node's status.
- **Audit entry (existing append-only `audit_log`)**: Records upload-finalized, download-issued, and
  attachment-removed events with actor, workspace, target, and timestamp; append-only (Art. V).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A member can attach a file to a task and see it listed as `ready` in under 30 seconds for a typical (≤10 MB) file over a normal connection, end to end, with zero file bytes traversing the API process.
- **SC-002**: 100% of attempted cross-workspace file accesses (download, list, remove, finalize) are denied — no bytes, metadata, or existence signal leak across workspaces, verified by the workspace-isolation invariant.
- **SC-003**: 100% of unauthorized file operations are rejected: guests cannot upload, non-owner members without elevated role cannot remove, and no protected file action succeeds without the required role.
- **SC-004**: A finalize retried N times yields exactly one `ready` attachment and exactly one set of stored bytes — never duplicates (idempotency proven by test).
- **SC-005**: 100% of abandoned `pending` uploads older than the configured TTL are absent from listings and reaped from storage, leaving no orphaned objects.
- **SC-006**: Every upload-finalized, download-issued, and removal event produces exactly one corresponding append-only audit entry; no removal ever mutates or deletes prior audit history.
- **SC-007**: Files exceeding the size limit or outside the content-type allow-list are rejected 100% of the time at presign, and a declared/actual mismatch is rejected 100% of the time at finalize — no such file ever reaches `ready`.
- **SC-008**: A user on web and on mobile can attach, view, download, and (when permitted) remove a file; failure paths render an inline error rather than a blank screen.

## Assumptions

- **Dependency 041 (Identity & Access) provides the Principal**: this epic assumes a server-resolved
  Principal (account + workspace + role) is available on every request and that the dev-header stand-in
  is no longer the sole authority. RBAC and ownership checks in this spec are built on that Principal.
- **Ownership is recorded for attachments**: even where generic `created_by` enforcement lands with 041,
  this epic records the uploader (`uploadedBy`) on the attachment node so removal authorization is
  unambiguous (uploader or admin/owner), per the constitution's "ownership enforced, not merely modeled."
- **S3-compatible storage is the runtime target**: the StoragePort's first adapter targets an
  S3-compatible API (AWS S3 in cloud, MinIO for self-host/local/dev); other backends can be added behind
  the same port later ("ports before runtimes").
- **Direct-to-store transfer via signed URLs**: clients upload (HTTP PUT) and download directly against
  the object store using signed URLs; the API issues URLs and tracks metadata only. Multipart/resumable
  upload for very large files is out of scope for v1 (single PUT within the size limit).
- **Default limits chosen, configurable**: default per-file limit 25 MB, upload-URL TTL 15 minutes,
  download-URL TTL 5 minutes, content-type allow-list of common document/image/data types (executables
  excluded). All are configurable per environment (FR-018) and are starting defaults, not hard product
  rules.
- **One attachment node per uploaded file**: linking the same logical file to multiple entities is done
  by creating additional attachment nodes; removal of one never destroys another's bytes.
- **Supported targets are graph nodes**: any node type (task, doc, goal, etc.) can be an attachment
  target; no per-type special-casing in v1 beyond the standard read/modify authorization on the target.
- **Antivirus/content scanning is out of scope for v1** but the `pending`→`ready` finalize gate is the
  intended insertion point for a future scan step; the allow-list and size cap are the v1 abuse controls.
- **Existing tables reused**: attachments and links use the existing `nodes`, `edges`, and `audit_log`
  tables and their append-only/workspace-scoped guarantees; no new bytea storage of file content in
  Postgres.
