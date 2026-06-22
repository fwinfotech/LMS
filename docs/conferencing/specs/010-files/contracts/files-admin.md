# Files — Admin (file library + per-file access-log read)

`@OrgScoped` + `@RequirePermission('file:read')` — the 008 recording-admin shape
(Owner/Admin + Read-only Auditor). The guard binds the request-scoped
`TenantPrismaService` and enforces the permission: an auditor WRITE elsewhere is
blocked by the guard (and there is **no** admin grant/revoke route — grant/revoke live
on the public host surface); here the reads are allowed per permitted visibility.
**Reads are NOT audited** (the 009/audit-read convention). A cross-org file is
`404 NOT_FOUND` (tenant isolation). Controller: `FilesAdminController`; service:
`FilesAdminService`. `file:read` is **non-mutating** (added to `PERMISSIONS`, granted
to OWNER/ADMIN/AUDITOR; NOT in `MUTATING_PERMISSIONS` — the AUDITOR read-only invariant
holds).

---

## GET `/orgs/:orgId/files`

List the org's files (lifecycle facts + status) for the admin/compliance library.
Filterable by `meetingId`, `lifecycleState`; cursor-paginated.

**Query**: `meetingId?`, `status?` (lifecycle state), `cursor?`, `limit?`.

**Response 200** (`FileLibraryPageDto`):

```jsonc
{
  "items": [
    {
      "id": "uuid", "meetingId": "uuid", "displayName": "intake-form.pdf",
      "declaredType": "application/pdf",
      "lifecycleState": "ACTIVE | PENDING_UPLOAD | QUARANTINED | EXPIRED_DELETED",
      "owner": { "type": "ACCOUNT|GUEST", "accountId": "uuid|null", "guestId": "uuid|null" },
      "currentVersionSequence": 2,
      "versionCount": 2,
      "expiresAt": "...|null", "legalHold": false,
      "deletedAt": "...|null", "deletionReason": "RETENTION_EXPIRY|FILE_EXPIRY|null",
      "createdAt": "..."
    }
  ],
  "nextCursor": "opaque|null"
}
```

## GET `/orgs/:orgId/files/:fileId/access-log`

Read a file's **access log** (the append-only `file.*` trail: upload, version, view,
download, grant, revoke, quarantine, expiry, deletion, denied) + the version history.
The per-file evidence view (US6/FR-014).

**Response 200** (`FileAccessLogDto`):

```jsonc
{
  "file": { /* the library projection above */ },
  "versions": [
    { "id": "uuid", "versionSequence": 1, "sizeBytes": 24576, "scanStatus": "PASSED",
      "contentHash": "sha256-hex|null", "integrityMismatch": false,
      "createdBy": { "type": "ACCOUNT", "accountId": "uuid" }, "createdAt": "..." }
  ],
  "events": [
    { "eventType": "UPLOADED | VERSION_ADDED | VIEWED | DOWNLOADED | ACCESS_GRANTED | ACCESS_REVOKED | QUARANTINED | EXPIRED | DELETED | ACCESS_DENIED | INTEGRITY_MISMATCH",
      "actor": { "type": "ACCOUNT|GUEST|SYSTEM", "accountId": "uuid|null", "guestId": "uuid|null" },
      "capability": "VIEW|DOWNLOAD|null", "versionSequence": 2, "reason": "string|null",
      "createdAt": "..." }
  ]
}
```

- **404** — file not found in the org (tenant isolation).
- **403** — caller lacks `file:read` (default-deny; the guard's standard
  `access.denied`).

The access-log content (who/which-file-version/when/action) is the same data that
populates the **evidence-pack `fileAccess` section** (009 seam) — see
[file-link-port.md](./file-link-port.md).
