# Contract: Public certificate verification

A holder or any third party (including **unauthenticated**) verifies a certificate via its
token / QR / verify link. Returns **valid** or **not valid (unknown / revoked)** plus **only the
non-sensitive verifiable details** (data-minimization, Article IV / FR-025). Never leaks another
org's data, never exposes content, never requires an account.

## `GET /verify/certificates/:token`

**Auth: none** (`@Public()`). The endpoint resolves the certificate by `sha256(:token)` =
`verifyTokenHash` (the raw token is never stored; the server re-hashes and looks up — the 008
access-token rule). This is a **read**; it is NOT audited (a verification read is not a
trust-relevant state change — the 004/006/008 convention) and emits nothing.

**Path**: `token` (opaque, high-entropy, base64url; from the QR/link issued once at creation).

**Response 200** (`CertificateVerificationDto`) — three shapes by validity:

Valid:
```jsonc
{
  "valid": true,
  "status": "VALID",
  "subjectDisplayName": "Asha",          // the name AS ISSUED
  "session": { "meetingTitle": "Yoga — June cohort", "sessionDate": "2026-06-13" },
  "criteriaMet": { "minMinutes": 30, "creditedMinutes": 47 },
  "issuedAt": "2026-06-13T10:30:00.000Z"
}
```

Unknown / forged token:
```jsonc
{ "valid": false, "status": "NOT_VALID_UNKNOWN" }
```

Revoked:
```jsonc
{
  "valid": false,
  "status": "NOT_VALID_REVOKED",
  "subjectDisplayName": "Asha",
  "session": { "meetingTitle": "…", "sessionDate": "…" },
  "issuedAt": "…",
  "revokedAt": "…"
}
```

## Behavior & guarantees

- **Always 200** (a verification result, not an error) so a forged token cannot be probed via
  status codes; `valid: false` + `NOT_VALID_UNKNOWN` is the answer for any unknown token. (A
  malformed token that cannot be a base64url string → **400** `VALIDATION_ERROR`.)
- **Data-minimization** (FR-025/SC-009): the payload contains only the subject name as issued,
  a non-PII session label + date, the criteria met, the issue date, and validity — never the
  org id, never other certificates, never content, never the token hash.
- **Tenant isolation by construction**: the lookup is by token hash alone; no org context is
  accepted or leaked. One org's verify can never enumerate another's.
- **Revoked**: returns `NOT_VALID_REVOKED` while the issuance record persists (the trail shows
  issued-then-revoked).

## Frontend

`apps/web` renders a public `/verify/certificates/:token` page from this payload: a clear
**valid / not valid** status as an explicit text label + icon (never color-only; WCAG 2.2 AA),
the non-sensitive details, all strings via en + hi i18n keys. No account/login is required.
