# Files — Grants (grant / revoke, per-role / per-user, capability)

PUBLIC token-in-handler. Grant + revoke are host/admin actions (default-deny — a
non-authorized role is refused + recorded). Controller: `FilesGrantsController`;
service: `FilesGrantsService`. Both operations are **idempotent** (Article XII).

`<grant>` projection:

```jsonc
{
  "id": "uuid",
  "fileId": "uuid",
  "subjectType": "ROLE | USER",
  "subjectRole": "HOST | ADMIN | ASSISTANT | PARTICIPANT | AUDITOR | OWNER | null",
  "subjectAccountId": "uuid | null",
  "subjectGuestId": "uuid | null",
  "capability": "VIEW | DOWNLOAD",
  "grantedAt": "2026-06-12T10:00:00.000Z",
  "revokedAt": "2026-06-12T11:00:00.000Z | null"
}
```

---

## POST `/session/:meetingId/files/:fileId/grants`

Grant access to a **role** (all holders of the role on this meeting) or a **specific
user/guest**, at a capability (VIEW or DOWNLOAD). Host/admin only. Idempotent — an
identical grant returns the existing one (no duplicate). Default-deny is the absence of
a grant; this creates one.

**Request** (`CreateFileGrantDto` — exactly one subject form):

```jsonc
// per-role:
{ "sessionToken": "<session JWT>", "subjectType": "ROLE", "subjectRole": "HOST", "capability": "VIEW" }
// per-user (account):
{ "sessionToken": "<session JWT>", "subjectType": "USER", "subjectAccountId": "uuid", "capability": "DOWNLOAD" }
// per-user (guest):
{ "sessionToken": "<session JWT>", "subjectType": "USER", "subjectGuestId": "uuid", "capability": "VIEW" }
```

**Response 201** (`<grant>`).

- **403** `FILE_NOT_PERMITTED` — caller may not grant on this file (default-deny;
  recorded `file.access_denied`).
- **422** `INVALID_GRANT_SUBJECT` — neither/both of role and user supplied, or an
  unknown role.
- **404** — file not found in the caller's org (tenant isolation).

**Audit** — `file.access_granted` (actor = grantor, target = file, `newValue` =
{subjectType, subjectRole|subjectAccountId|subjectGuestId, capability}) + a
`FileAccessEvent` (`ACCESS_GRANTED`). The grant set is unchanged by version changes
(grants attach to the file — FR-019).

## DELETE `/session/:meetingId/files/:fileId/grants/:grantId`

**Revoke** a grant — allowed **at any time, including after the meeting has ended**
(FR-011). Idempotent (re-revoking a revoked grant is a no-op). Revocation is effective
for **not-yet-completed** accesses: the serve path re-checks `revokedAt`, so an
already-issued signed access URL **stops working** (FR-012). A file already fully
downloaded before revocation **cannot be recalled** (FR-013 — stated, not implied away).

**Request** (`RevokeFileGrantDto`): `{ "sessionToken": "<session JWT>" }`.

**Response 200** (`<grant>` with `revokedAt` set).

- **403** `FILE_NOT_PERMITTED` — caller may not revoke (default-deny; recorded).
- **404** — file/grant not found in the caller's org.

**Audit** — `file.access_revoked` (actor = revoker, target = file, `newValue` =
{grantId, subject, capability}) + a `FileAccessEvent` (`ACCESS_REVOKED`).

## GET `/session/:meetingId/files/:fileId/grants?token=<session JWT>`

List the file's grants (for the host/admin grant-management UI). Host/admin only; not
audited (a read). Returns `{ "items": [ <grant> ] }`.

- **403** `FILE_NOT_PERMITTED` — caller may not manage this file's grants.
