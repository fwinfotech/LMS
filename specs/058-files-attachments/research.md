# Research: Files & Attachments (Object Storage)

**Feature**: 058-files-attachments | **Phase**: 0

## S3 presign: PUT vs POST policy

Decision: **presigned PUT** (single object, single key) for v1. A presigned PUT URL is bound to one
`Bucket` + `Key` + `ContentType` and an `expiresIn`; the client issues one `HTTP PUT` with the bytes.
A presigned POST policy supports multi-field form uploads and richer conditions but is heavier and not
needed for the single-PUT-within-the-cap scope. Content-length-range and content-type are enforced at
presign (declared) and again at finalize via `HeadObjectCommand` (actual). Multipart/resumable upload
for very large files is explicitly deferred.

## TTL / limit defaults

- Upload-URL TTL: **15 minutes** — long enough for a slow connection, short enough to bound replay.
- Download-URL TTL: **5 minutes** — a download is initiated immediately on click.
- Per-file size cap: **25 MB** — a sensible attachment ceiling; configurable per env (FR-018).
- All are env-overridable; malformed values fail closed at boot.

## Reaper scheduling

A presign that is never finalized leaves a `pending` attachment. A durable sweep (the
`nodes_pending_attachments_idx` partial index) selects `pending` attachments older than the upload TTL,
soft-deletes the node + detaches its edge, and deletes any partial object (idempotent). The interval is
`max(60s, uploadTtl/2)`, unref'd, and cleared on close. No in-memory queue holds lifecycle state
(constitution: durable state is durable).

## MinIO ↔ S3 parity

The `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` clients target AWS S3 in cloud and MinIO for
self-host/local/dev. MinIO requires `forcePathStyle: true` and an explicit `endpoint`; otherwise the API
surface (`PutObjectCommand`, `GetObjectCommand`, `HeadObjectCommand`, `DeleteObjectCommand`, presign) is
identical. The adapter is the ONLY place the SDK is imported (Art. VII/X).

## Content-type allow-list

Common document / image / data types are allowed; executables and scripts are excluded as the v1 abuse
control alongside the size cap. The `pending → ready` finalize gate is the intended future insertion
point for antivirus/content scanning (out of scope for v1).
