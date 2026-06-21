# Contracts — Files & Document Workflow (010)

OpenAPI-first (Article XI): every JSON endpoint below is a `@nestjs/swagger`-decorated
NestJS controller; the contract is emitted to `apps/api/openapi.json` and
`@repo/api-client` is regenerated + committed. Frontends consume the generated client
**only** (Article XIX). The **signed upload-PUT** and the **signed preview/download
GET** are direct browser calls to **capability URLs** (presigned-style, like 008's
recording media URL) — they are NOT API-typed calls and need no client.

Two control tiers (the 004/006/008 split):

- **PUBLIC token-in-handler** (`@Public()`) — upload-authorize, upload-finalize,
  list-for-meeting, grant, revoke, the signed PUT/GET. The caller's 002
  `meeting_host`/`guest_session` token is verified **in-handler** and every query is
  scoped by the token's `org` claim via the raw `PrismaClient`. The signed PUT/GET
  additionally re-verify the **capability** token (upload/access) server-side on every
  call.
- **`@OrgScoped` staff** (`@RequirePermission('file:read')`) — the admin file library
  + per-file access-log read. Owner/Admin/Auditor; the auditor is read-only (no
  grant/revoke route exists for the auditor; `file:read` is non-mutating).

| File | Surface |
|---|---|
| [files-upload.md](./files-upload.md) | upload-authorize, upload-finalize, the signed PUT target |
| [files-access.md](./files-access.md) | list-for-meeting, issue a signed preview/download URL, the signed GET serve |
| [files-grants.md](./files-grants.md) | grant / revoke (per-role / per-user, capability) |
| [files-admin.md](./files-admin.md) | admin file library + per-file access-log read |
| [file-link-port.md](./file-link-port.md) | the real `FileLinkPort` adapter (drop-in for 006's stub) + the evidence-pack `fileAccess` contribution |
| [errors.md](./errors.md) | typed error codes incl. 403 / 409 / 422 semantics |

**Audit linkage.** Every trust-relevant action emits through the **unchanged**
`AuditPort`/`AuditRecorder` (the live 009 hash-chained store) under the new
`FILE_ACTIONS` catalog (`file.uploaded`, `file.version_added`, `file.viewed`,
`file.downloaded`, `file.access_granted`, `file.access_revoked`, `file.quarantined`,
`file.expired`, `file.deleted`, `file.access_denied`, `file.integrity_mismatch`,
`file.upload_rejected`) + an append-only `FileAccessEvent` row. A **list** and the
admin **reads** are NOT audited (the 004/006/008 read convention). Payloads carry
facts only — never file content or a signed-URL/storage credential (FR-027).

**Default-deny.** Every access decision (list/preview/download/grant/revoke/chat-link)
is made server-side at the data-access layer by the shared `FilesAccessAuthorizer`
(file ACTIVE + version scan PASSED + not expired + same org + a non-revoked grant ≥
capability). Anything ambiguous ⇒ deny + audit. The malware gate (PENDING/FAILED) and
expiry/quarantine **override any grant**.
