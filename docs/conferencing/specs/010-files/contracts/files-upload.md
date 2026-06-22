# Files — Upload (authorize, finalize, signed PUT target)

All PUBLIC token-in-handler (`@Public()`). The caller's 002 `meeting_host`/
`guest_session` token is sent in the body (`sessionToken`) for the POST authorize/
finalize (the 008 pattern). The signed PUT carries the **upload capability token** in
`?token=` and is re-verified server-side on every call. Controllers:
`FilesController` (authorize, finalize), `FilesAccessController` (the signed PUT).

`<orgFile>` projection (the file as returned to a permitted caller):

```jsonc
{
  "id": "uuid",                       // opaque file identity (FR-005)
  "meetingId": "uuid",
  "displayName": "intake-form.pdf",
  "declaredType": "application/pdf",
  "lifecycleState": "PENDING_UPLOAD | ACTIVE | QUARANTINED | EXPIRED_DELETED",
  "currentVersion": {
    "id": "uuid",
    "versionSequence": 1,
    "sizeBytes": 24576,               // null until stored
    "scanStatus": "PENDING | PASSED | FAILED",
    "createdAt": "2026-06-12T10:00:00.000Z"
  },
  "expiresAt": "2026-07-12T10:00:00.000Z | null",
  "createdAt": "2026-06-12T10:00:00.000Z"
}
```

---

## POST `/session/:meetingId/files/authorize`

Issue a **signed, scoped, single-use, expiring** upload authorization for a NEW file
(version 1) on the meeting. Host/assistant/admin only (default-deny — a non-authorized
role is refused + recorded). The declared type is checked against the org allow-list
(+ the plan-tier seam) and the declared size against the max-size ceiling **at
authorize** so a disallowed upload is refused early; both are re-validated at finalize.

**Request** (`AuthorizeUploadDto`):

```jsonc
{
  "sessionToken": "<meeting_host | guest_session JWT>",
  "displayName": "intake-form.pdf",
  "declaredType": "application/pdf",   // must be in the org allow-list (FR-004)
  "declaredSize": 24576                 // bytes; must be <= the size ceiling (FR-004)
}
```

**Response 200** (`UploadAuthorizationDto`):

```jsonc
{
  "fileId": "uuid",                     // the pending File created
  "versionSequence": 1,
  "uploadUrl": "/files/{fileId}/upload?token=<signed upload token>", // single-use, expiring (FR-002)
  "expiresAt": "2026-06-12T10:05:00.000Z" // issuedAt + FILE_UPLOAD_URL_TTL_SEC
}
```

- **403** `FILE_NOT_PERMITTED` — caller role may not upload to this meeting
  (default-deny; recorded `file.access_denied`).
- **422** `FILE_TYPE_NOT_ALLOWED` — `declaredType` not in the allow-list (FR-004;
  recorded `file.upload_rejected`, nothing stored).
- **422** `FILE_TOO_LARGE` — `declaredSize` exceeds the org/plan ceiling (FR-004;
  recorded `file.upload_rejected`).
- **404** — meeting not found / not in the caller's org (tenant isolation).

No audit on authorize success (the upload is audited at finalize as `file.uploaded`).

## POST `/session/:meetingId/files/:fileId/versions/authorize`

Issue an upload authorization for a **new version** of an existing file (FR-017).
Same request/response shape as above except `versionSequence` is the next sequence and
the `fileId` is the existing file. Host/assistant/admin only. The grant set is
unchanged (grants attach to the file — FR-019).

## PUT `/files/:fileId/upload?token=<signed upload token>`

The **signed upload target** the authorize URL points at — a direct browser PUT of the
raw bytes (`application/octet-stream`). Re-verifies the upload token server-side
(claims: fileId, uploadAuthorizationId, org, cap=upload, exp; single-use jti) and that
the authorization is **unconsumed + unexpired**. Stores the bytes **encrypted at rest**
(AES-256-GCM via the filesystem adapter, org-namespaced key) and computes the version's
`contentHash` (sha256 of the plaintext). Does **not** yet make the file accessible
(scan is PENDING; the file is PENDING_UPLOAD until finalize).

**Response 200** (`UploadResultDto`): `{ "fileId", "versionId", "sizeBytes", "contentHash" }`.

- **403** `UPLOAD_TOKEN_INVALID` — bad/forged/cross-org token.
- **409** `UPLOAD_AUTHORIZATION_EXPIRED` — the authorization expired before the PUT
  (FR-002; a stale write credential never lingers; the partial blob never becomes an
  accessible file).
- **409** `UPLOAD_AUTHORIZATION_CONSUMED` — already uploaded once (single-use).
- **422** `FILE_TOO_LARGE` — the actual stored size exceeds the ceiling (re-validated).

## POST `/session/:meetingId/files/:fileId/finalize`

Finalize the upload: **idempotently** consume the authorization (guarded
`updateMany` `consumed:false→true`), mark the version `scanStatus=PENDING` and kick off
the `MalwareScanPort`, and set the file `ACTIVE` once the scan resolves `PASSED` (or
`QUARANTINED` on `FAILED`). A re-finalize of an already-consumed authorization is a
safe no-op returning the already-created version (Article XII).

**Request** (`FinalizeUploadDto`): `{ "sessionToken", "uploadAuthorizationId": "uuid" }`.

**Response 200** (`<orgFile>`).

- **403** `FILE_NOT_PERMITTED` — caller may not finalize this file.
- **409** `UPLOAD_AUTHORIZATION_EXPIRED` — the authorization expired before finalize.
- **404** — file/authorization not found in the caller's org.

**Audit** — on success: `file.uploaded` (version 1) or `file.version_added` (new
version), actor = the uploader, target = the file/version, `correlationId` from the
request; + a `FileAccessEvent` (`UPLOADED`/`VERSION_ADDED`). If the scan resolves
`FAILED`: `file.quarantined` (SYSTEM/actor) + a `QUARANTINED` event.
