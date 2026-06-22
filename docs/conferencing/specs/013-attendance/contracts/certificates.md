# Contract: Certificate issuance, listing, and revocation

Certificates are issued only to subjects whose **effective verdict is PRESENT** (including
override-present), are **idempotent per `(org, session, subject)`**, carry a **verify token**
(QR/verify link), and may be **revoked**. Issuance + revocation emit through the 009 recorder
(target `MediaSession` → timeline). The raw verify token is returned **once** at issuance;
thereafter only the verify link/QR are exposed.

## `POST /orgs/:orgId/sessions/:mediaSessionId/certificates:issue`

`@OrgScoped`, `@RequirePermission('attendance:manage')` (Owner/Admin; Host own-scope). Runs
idempotent issuance for **all** effective-PRESENT subjects of the session (the finalize path can
also trigger this — see attendance-finalize.md).

**Request body** (`IssueCertificatesDto`):
```jsonc
{ "correlationId": "c-..." }   // optional
```

**Response 200** (`CertificateIssuanceResultDto`):
```jsonc
{
  "mediaSessionId": "…",
  "issued": 9,            // certificates that exist after this run for qualifying subjects
  "created": 2,           // newly created on THIS run (0 on a pure re-run — idempotent)
  "skippedNotPresent": 3, // subjects not effective-PRESENT (no certificate)
  "items": [
    {
      "certificateId": "…",
      "subject": { "type": "ACCOUNT|GUEST", "accountId": "…", "guestId": null, "displayName": "Asha" },
      "criteriaMet": { "minMinutes": 30, "creditedMinutes": 47, "effectiveMinutes": 59 },
      "issuedAt": "…",
      "status": "ISSUED",
      "verifyUrl": "/verify/certificates/<rawToken>",   // present ONLY for items created on this run
      "qrSvg": "<svg …>"                                 // dependency-free QR of verifyUrl; present only for newly created
    }
  ]
}
```

### Idempotency (Article XII / FR-023 / SC-008)
- Keyed by the unique `(organizationId, mediaSessionId, subjectKey)`. A re-run for an
  already-certified subject returns the **existing** certificate identity, mints **no** new token
  (`verifyUrl`/`qrSvg` omitted for pre-existing items), and `created` reflects only this run.
- A later qualifying change (override→PRESENT) makes that subject eligible on the next issuance
  **without** duplicating certificates for already-certified subjects.

## `GET /orgs/:orgId/certificates` — list (read)

`@RequirePermission('attendance:read')` (Owner/Admin/Auditor; Host own-scope). Filters:
`?meetingId=&mediaSessionId=&status=ISSUED|REVOKED&cursor=&limit=`. Returns the certificate
items (no raw token — the verify link is derived from the stored hash only via the public verify
flow; the list shows id/status/criteria/issuedAt + a `verifyUrl` placeholder is NOT included
because the raw token is not re-derivable — re-issuing is idempotent and does not re-mint).

## `POST /orgs/:orgId/certificates/:certificateId/revoke`

`@RequirePermission('attendance:manage')` (Owner/Admin; Host own-scope).

**Request body** (`RevokeCertificateDto`): `{ "reason": "issued in error", "correlationId": "…" }`
(reason optional).

**Response 200** (`CertificateDto`): the certificate with `status: "REVOKED"`, `revokedAt`,
`revokedByAccountId`, `revokeReason`. **Idempotent**: revoking an already-revoked certificate
returns the same body (no second event).

### Behavior
- Flip `status → REVOKED` (the issuance facts persist — issued-then-revoked is retained,
  FR-026/SC-010). After this, the public verify returns `NOT_VALID_REVOKED`.
- Emit `attendance.certificate_revoked` (target `MediaSession`; attributed; PII-free).

## Errors

- **404** `NOT_FOUND` — unknown/foreign session or certificate (cross-tenant indistinguishable).
- **403** `PERMISSION_DENIED` — non-permitted actor or a host acting outside own sessions;
  recorded (`attendance.action_denied`). Auditor (read-only) denied on issue/revoke.
- **409** is not used for the revoke (an already-revoked revoke is an idempotent no-op, not an
  error); issuance never 409s (it converges).
