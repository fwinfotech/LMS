# Contract: Recording access & library (`/recordings`, `/orgs/:orgId/recordings`) — feature 008

The **access** surface (US3, US4, US6): issue a signed expiring role-scoped URL, the
signed media-serving GET the URL points at, the integrity-verify action, and the
**admin** recording-library + per-recording access-log read. Lives in
`apps/api/src/recording/recording-access.controller.ts` (public access + serve) and
`recording-admin.controller.ts` (`@OrgScoped` admin read). All access is **default-deny,
enforced at the control plane**, and **every issuance + use + denial is recorded**.

`{accessUrl}` = `RecordingAccessUrlDto`, `{libraryItem}` = `RecordingLibraryItemDto`,
`{accessEvent}` = `RecordingAccessEventDto` (shapes at the bottom). Errors: see
[errors.md](./errors.md).

---

## POST `/recordings/:recordingId/access` — issue a signed access URL (default-deny)

Authorizes the caller against the recording's **audience** (the recording host, admins,
explicitly granted roles — default-deny) and, if permitted, mints a **signed, expiring,
single-recording-scoped** access URL (HS256, existing `TokenService` key; capability
view|download) and records the **issuance**. A non-permitted caller is refused — **no URL
issued, no media served** — and the denial is recorded.

- **Auth**: `Authorization: Bearer <session token>` (in-handler; the caller's resolved
  role + the recording's audience decide permission). A non-permitted caller → `403
  RECORDING_ACCESS_DENIED` (recorded `recording.access_denied`). **Auditors** may read the
  library/access-log (below) but are NOT granted view/download unless their role
  explicitly permits restricted content (FR-014/US6-AS4).
- **Deleted media**: if the recording is `DELETED_BY_RETENTION`, a permitted caller gets
  `409 RECORDING_DELETED_BY_RETENTION` (a clear "deleted by retention" state, still
  logged); a non-permitted caller still gets `403` (FR-022/SC-009).
- **Body**: `{ sessionToken: string, capability: 'VIEW' | 'DOWNLOAD' }`.
- **200** `{accessUrl}` — `{ url, capability, expiresAt }`. `url` is the GET below with the
  signed token; it is **time-limited** (`RECORDING_ACCESS_URL_TTL_SEC`) and scoped to this
  one recording. The issuance is recorded.
- **403** `RECORDING_ACCESS_DENIED` (default-deny) | `INVALID_TOKEN`.
- **409** `RECORDING_DELETED_BY_RETENTION` | `RECORDING_NOT_FINALIZED` (no finalized media
  to access — recording still active / failed / never produced).
- **404** `NOT_FOUND` (recording in another org / not visible).
- **Audit**: `recording.access_url_issued` (caller → recording, `newValue:{ capability }`).
  On refusal: `recording.access_denied` (caller → recording, `newValue:{ reason }`).

---

## GET `/recordings/:recordingId/media?token=<signed>` — serve the media (signed URL target)

The capability URL the issued access URL points at. **Re-verifies the signed token
server-side on every fetch** (recording id + capability + org + expiry) so a
forged/expired/cross-recording/cross-org token is refused **even if presented directly**
(C7). On success it streams the **decrypted** media from the `ObjectStoragePort` and
records the **use** (view|download). This is a direct browser GET (a presigned-style URL),
not an API-typed call (Article XIX note in README).

- **Auth**: the **signed access token** in `?token=` (NOT the session token). The serve
  re-verifies: signature (existing key), `recordingId` matches the path, `organizationId`
  claim, `capability`, and `exp` not elapsed.
- **Expiry / forgery / scope**: an expired token → `403 ACCESS_URL_EXPIRED` (recorded
  `recording.access_denied` reason `expired`); a forged/invalid token → `403 INVALID_TOKEN`
  (recorded reason `forged`); a token whose `recordingId` ≠ the path or whose org ≠ the
  recording's org → `403 RECORDING_ACCESS_DENIED` (it grants only its single recording,
  never cross-recording/cross-org — FR-012/SC-004).
- **Deleted media**: `409 RECORDING_DELETED_BY_RETENTION` (the media is gone; still
  logged) — FR-022.
- **Integrity**: if `integrityMismatch` is set on the recording, the serve refuses with
  `409 RECORDING_INTEGRITY_FAILED` (does not silently serve a recording whose integrity
  cannot be confirmed — Edge Cases) and records it.
- **200** `application/octet-stream` (download) / the media content-type (view) — the
  decrypted media stream. The use is recorded.
- **403** `ACCESS_URL_EXPIRED` | `INVALID_TOKEN` | `RECORDING_ACCESS_DENIED`.
- **409** `RECORDING_DELETED_BY_RETENTION` | `RECORDING_INTEGRITY_FAILED`.
- **404** `NOT_FOUND`.
- **Audit**: `recording.viewed` (capability VIEW) or `recording.downloaded` (capability
  DOWNLOAD) — caller → recording. On refusal: `recording.access_denied` (reason in
  `newValue`).

---

## POST `/recordings/:recordingId/verify` — verify integrity (admin)

Re-hashes the stored media and compares to the recorded `contentHash`; records the
result. A match sets `integrityVerifiedAt`; a mismatch sets `integrityMismatch`, records
`recording.integrity_mismatch`, and surfaces the discrepancy (US4/SC-005).

- **Auth**: `@OrgScoped` + `@RequirePermission('recording:read')` (admin/auditor per
  permitted visibility). A non-permitted caller → `403 PERMISSION_DENIED`.
- **200** `{ integrityOk: boolean, verifiedAt: string }`.
- **409** `RECORDING_DELETED_BY_RETENTION` (no media to re-hash) | `RECORDING_NOT_FINALIZED`.
- **404** `NOT_FOUND`.
- **Audit**: `recording.integrity_verified` (match) | `recording.integrity_mismatch`
  (mismatch) — actor → recording.

---

## GET `/orgs/:orgId/recordings` — the admin recording library (@OrgScoped)

Lists the **organization's** recordings (each with lifecycle facts + status), scoped to
the org. Admin full visibility; **read-only auditor** per permitted visibility (sees that
recordings exist + their lifecycle/custody, cannot write, cannot view restricted content
unless explicitly permitted — FR-014/US6).

- **Auth**: `@OrgScoped` + `@RequirePermission('recording:read')` (`TenantPrismaService`
  auto-scopes the org). A cross-org `orgId` / a non-permitted caller → `403
  PERMISSION_DENIED` / rows simply absent (tenant isolation).
- **Query**: `?meetingId=<uuid>&status=<RecordingStatus>&cursor=<id>&limit=<n>` (all
  optional; the 002/006 pagination shape).
- **200** `{ items: {libraryItem}[], nextCursor: string | null }` — org-scoped; a
  `DELETED_BY_RETENTION` recording shows as deleted-by-retention with its lifecycle/custody
  intact (FR-022/US6-AS6).
- **403** `PERMISSION_DENIED`.
- **Audit**: none for a list read (the 009/audit-read convention — reads are not audit
  actions here; write/issue/use are).

---

## GET `/orgs/:orgId/recordings/:recordingId/access-log` — the per-recording access log (@OrgScoped)

The full history of access for one recording — every **issuance** and every **use**
(who / action view|download / when) plus its lifecycle/custody events — scoped to the org
(US6-AS2/FR-014).

- **Auth**: `@OrgScoped` + `@RequirePermission('recording:read')`. Auditor read-only per
  permitted visibility.
- **200** `{ recording: {libraryItem}, access: {accessEvent}[], custody: RecordingCustodyEventDto[] }`
  — the access events + the lifecycle/custody trail in order.
- **403** `PERMISSION_DENIED`.
- **404** `NOT_FOUND` (recording in another org).
- **Audit**: none for the read.

---

## DTO shapes

```ts
// Issued access URL.
interface RecordingAccessUrlDto {
  url: string;                                  // GET /recordings/:id/media?token=... (single-recording, time-limited)
  capability: 'VIEW' | 'DOWNLOAD';
  expiresAt: string;                            // ISO-8601 (FR-012)
}
class IssueAccessDto {                          // class-validator
  sessionToken!: string;                        // @IsString @IsNotEmpty
  capability!: 'VIEW' | 'DOWNLOAD';             // @IsEnum
}

// Admin library item (lifecycle facts + status; PII-free beyond claimed display name).
interface RecordingLibraryItemDto {
  id: string;
  meetingId: string;
  mediaSessionId: string;
  status: 'PENDING' | 'ACTIVE' | 'FINALIZED' | 'FAILED' | 'DELETED_BY_RETENTION';
  startedByDisplayName: string;
  stoppedByDisplayName: string | null;          // null/'system' for an automatic stop
  startedAt: string;
  stoppedAt: string | null;
  stopReason: string | null;
  segmentSequence: number;
  durationMs: number | null;
  contentHash: string | null;                   // survives media deletion (FR-022)
  integrityVerifiedAt: string | null;
  integrityMismatch: boolean;
  retentionPolicyApplied: string | null;
  retentionDueAt: string | null;
  legalHold: boolean;
  deletedAt: string | null;
}

// Access-log entry (issuance + use + denial).
interface RecordingAccessEventDto {
  id: string;
  eventType: 'URL_ISSUED' | 'VIEWED' | 'DOWNLOADED' | 'ACCESS_DENIED';
  actorDisplayName: string;                     // claimed name of the accessing identity
  actorRole: string | null;
  capability: 'VIEW' | 'DOWNLOAD' | null;
  reason: string | null;                        // denial reason for ACCESS_DENIED
  at: string;                                   // ISO-8601
}

// Custody-log entry (lifecycle/chain-of-custody — for the access-log view).
interface RecordingCustodyEventDto {
  id: string;
  eventType: string;                            // RecordingLifecycleEventType
  actorDisplayName: string | null;              // 'system' for SYSTEM
  contentHash: string | null;                   // on FINALIZED
  reason: string | null;
  at: string;
}
```

> `@ApiProperty({ type })` is explicit on every field (decorator-metadata gotcha). The
> media-serving GET returns a binary stream (documented as `application/octet-stream` /
> the media content-type in the OpenAPI `responses`), not a JSON DTO — the only non-JSON
> response in this feature.
