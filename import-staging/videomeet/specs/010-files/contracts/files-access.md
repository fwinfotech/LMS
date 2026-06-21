# Files — Access (list, issue signed URL, signed GET serve)

PUBLIC token-in-handler. List + issue are JSON (the session token in body/bearer); the
signed GET carries the **access capability token** in `?token=` and re-verifies it +
the **live grant** server-side on every call (so revocation stops an in-flight URL,
FR-012). Controllers: `FilesController` (list), `FilesAccessController` (issue, serve).

---

## GET `/session/:meetingId/files?token=<session JWT>`

List the files on the meeting **the caller may see** (default-deny: only files for
which the caller holds a non-revoked grant, whose current version is scan-`PASSED`, and
which are not expired/quarantined). A non-granted caller sees an **empty list** for a
file they have no grant on — they cannot discover it (FR-009). Cursor-paginated.

**Response 200** (`FileListPageDto`):

```jsonc
{
  "items": [ /* <orgFile> with the caller's effective capability */
    {
      "id": "uuid", "displayName": "intake-form.pdf", "declaredType": "application/pdf",
      "lifecycleState": "ACTIVE",
      "currentVersion": { "id": "uuid", "versionSequence": 2, "sizeBytes": 30000, "scanStatus": "PASSED", "createdAt": "..." },
      "effectiveCapability": "VIEW | DOWNLOAD",   // the caller's max capability (for the UI; never authorizes)
      "expiresAt": "...|null", "createdAt": "..."
    }
  ],
  "nextCursor": "opaque|null"
}
```

Not audited (a self-listing of permitted files is not trust-relevant — the 004/006/008
read convention). Tenant-scoped by the token's org claim.

## POST `/files/:fileId/access`

Issue a **signed, expiring, single-file-scoped** preview/download URL — **default-deny**
(only if the caller holds a non-revoked grant ≥ the requested capability AND the file is
ACTIVE + version scan-PASSED + not expired/quarantined + same org). The capability is
bounded by the grant (a VIEW-only grant cannot issue a DOWNLOAD URL).

**Request** (`IssueFileAccessDto`):

```jsonc
{
  "sessionToken": "<session JWT>",
  "capability": "VIEW | DOWNLOAD",
  "versionId": "uuid (optional — defaults to the current version; a prior version requires authorization)"
}
```

**Response 200** (`FileAccessUrlDto`):

```jsonc
{
  "fileId": "uuid", "versionId": "uuid", "capability": "VIEW",
  "accessUrl": "/files/{fileId}/content?token=<signed access token>",
  "expiresAt": "2026-06-12T10:10:00.000Z"   // issuedAt + FILE_ACCESS_URL_TTL_SEC
}
```

- **403** `FILE_NOT_PERMITTED` — no grant ≥ capability (default-deny; recorded
  `file.access_denied`).
- **403** `FILE_SCAN_PENDING` — the version's scan is PENDING — not openable by
  **anyone** incl. grant-holders (FR-007; recorded `file.access_denied`).
- **403** `FILE_QUARANTINED` — the file is quarantined — never served, **overrides any
  grant** (FR-008; recorded `file.access_denied`).
- **409** `FILE_EXPIRED` — the file passed expiry/retention and was deleted (FR-020).
- **404** — file/version not found in the caller's org (tenant isolation).

**Audit** — issuing the URL is recorded only as the eventual use (`file.viewed`/
`file.downloaded` on the GET); an **issue that is denied** records `file.access_denied`.

## GET `/files/:fileId/content?token=<signed access token>`

The **signed serve** the access URL points at — a direct browser GET. Re-verifies the
access token (claims: fileId, versionId, grantId, cap, org, exp) **and re-checks the
live state**: the grant is still **non-revoked**, the file is still ACTIVE, the version
is still scan-`PASSED`, not expired. Decrypts the blob **in-region**, **re-hashes** and
compares to `contentHash` (a mismatch ⇒ unreadable, FR-018), and streams the bytes.
`VIEW` → `Content-Disposition: inline`; `DOWNLOAD` → `attachment`. `Cache-Control: no-store`.

**Response 200**: the binary body (`application/octet-stream` or the declared type).

- **403** `FILE_ACCESS_TOKEN_INVALID` — bad/forged/cross-org/expired token.
- **403** `FILE_NOT_PERMITTED` — the grant was **revoked** since issuance (the in-flight
  URL **stops working**, FR-012; recorded `file.access_denied`).
- **403** `FILE_SCAN_PENDING` / `FILE_QUARANTINED` — the version is no longer
  serveable.
- **409** `FILE_EXPIRED` — the file was deleted by retention/expiry since issuance.
- **422** `FILE_UNREADABLE` — the stored bytes failed the integrity check (storage-layer
  corruption/tamper) — treated as unreadable, **not** served as corrupt bytes (FR-018;
  recorded `file.integrity_mismatch`).

**Audit** — on a served `VIEW`: `file.viewed`; on a served `DOWNLOAD`:
`file.downloaded` — actor = the caller (member or guest, FR-024/FR-030), target = the
file, `versionSequence` in the payload (so the record shows **which version**, US4-AS5);
+ a `FileAccessEvent` (`VIEWED`/`DOWNLOADED`). Every preview is audited **exactly like**
a download (FR-015 — preview is not an un-audited back door).
