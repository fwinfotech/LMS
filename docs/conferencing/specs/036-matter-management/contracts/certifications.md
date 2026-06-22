# Contract: §65B recording certification (US3)

`CertificationsController` — `@ApiTags('matters')`, base
`/orgs/:orgId/matters/:id/certifications`. Certify a FINALIZED recording as a "true & accurate
electronic record" (§65B): snapshot the recording's `contentHash` at certify time, write an
APPEND-ONLY + immutable `RecordingCertification`, emit `certification.recording_certified` — all
in one transaction. ONE standing certification per recording (re-certify → 409).

## `GET /orgs/:orgId/matters/:id/certifications` — list (read)

`@RequirePermission('matter:read')`.

**Response 200** (`RecordingCertificationListDto`):
`{ "items": [ /* RecordingCertificationDto */ ] }`, newest-first. A foreign/unknown matter →
**404**.

## `POST /orgs/:orgId/matters/:id/certifications` — certify a recording (§65B)

`@RequirePermission('matter:manage')` (Owner/Admin; privileged → MFA).

**Request body** (`CertifyRecordingDto`):
```jsonc
{
  "recordingId": "uuid",            // the FINALIZED recording to certify (required, non-empty)
  "statementRef": "sec65b.standard" // optional ≤ 200 — an i18n key / short §65B label (NEVER content)
}
```

**Response 201** (`RecordingCertificationDto`):
```jsonc
{
  "id": "uuid",
  "recordingId": "uuid",
  "contentHash": "…sha256 hex…",   // snapshot; equals Recording.contentHash at certify time (SC-003)
  "statementRef": "sec65b.standard" | null,
  "createdAt": "…Z"
}
```

### The certify gate (FR-005)
The recording is loaded through the tenant client (foreign/unknown → **404 NOT_FOUND** first),
then must satisfy ALL of:
- `status === 'FINALIZED'`, and
- `contentHash !== null`, and
- `integrityMismatch === false`.

Otherwise → **409 RECORDING_NOT_CERTIFIABLE**. A CLOSED matter → **409 MATTER_CLOSED**.

### One-per-recording (FR-006)
`recordingId` is `@unique`. A re-certify → **409 RECORDING_ALREADY_CERTIFIED** (pre-checked; the
`@@unique` is the race guard). The certification is append-only — a direct DB UPDATE/DELETE is
refused by the trigger (SC-002). It survives later media deletion (the `contentHash` is the
record). Emits `certification.recording_certified` (ids + contentHash, PII-free) in the same tx.

## Errors

- **404 NOT_FOUND** — unknown/foreign matter or recording.
- **409 MATTER_CLOSED** — certifying on a CLOSED matter.
- **409 RECORDING_NOT_CERTIFIABLE** — recording not FINALIZED with an intact `contentHash`
  (un-finalized / hash-less / integrity-mismatched).
- **409 RECORDING_ALREADY_CERTIFIED** — the recording already has a standing certification.
- **403 PERMISSION_DENIED** — non-permitted actor (Auditor denied).
- **403 MFA_ENROLLMENT_REQUIRED** — an Owner/Admin without MFA (`matter:manage` is privileged).
- **400 VALIDATION_FAILED** — a missing `recordingId` or an over-long `statementRef`.
