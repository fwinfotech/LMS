# Contract: Bulk legal-hold across a matter (US4)

`MatterLegalHoldsController` — `@ApiTags('matters')`, base
`/orgs/:orgId/matters/:id/legal-hold`. Place a legal hold across EVERY linked SESSION/FILE scope
of a matter by REUSING the 014 `LegalHoldsService.place` (no new mechanism, no new model). Each
per-scope place flips the in-scope `legalHold` columns the data-class sweeps read and emits the
existing `admin.legal_hold.placed`; on top, this endpoint emits ONE
`matter.legal_hold_bulk_placed` summary. Idempotent.

## `POST /orgs/:orgId/matters/:id/legal-hold` — bulk-place

`@RequirePermission('matter:manage')` (Owner/Admin; privileged → MFA), `@HttpCode(200)`.

**Request body** (`BulkPlaceLegalHoldDto`):
```jsonc
{ "reason": "litigation hold" }   // optional ≤ 500 — a PII-light reason recorded on each hold
```

**Response 200** (`BulkLegalHoldResultDto`):
```jsonc
{
  "scopeCount": 3,   // the number of in-scope link targets considered
  "placedCount": 3   // the number of holds placed/confirmed (idempotent)
}
```

### Scope derivation (from the matter's links)
`MatterLegalHoldService.deriveScopes` walks the matter's links into a de-duplicated set, every id
resolved through the tenant client (foreign rows invisible):

| Link type | Resolves to | Hold(s) placed |
|---|---|---|
| `MEDIA_SESSION` | the session id | a `SESSION` hold under BOTH `RECORDING` + `CHAT` |
| `RECORDING` | the recording's `mediaSessionId` | a `SESSION` hold under BOTH `RECORDING` + `CHAT` |
| `SEALED_SESSION` | the sealed session's `mediaSessionId` | a `SESSION` hold under BOTH `RECORDING` + `CHAT` |
| `MEETING` | the meeting's `mediaSessionId`(s) | a `SESSION` hold under BOTH `RECORDING` + `CHAT` per session |
| `FILE` | the file id | a `FILE` hold under `FILE` |

So one session contributes 2 scopes (RECORDING + CHAT); one file contributes 1. Example: 1
session + 1 file = `scopeCount: 3`.

### Behavior
- Each scope is placed via the 014 `LegalHoldsService.place` — idempotent (a re-place returns
  the existing ACTIVE hold), so a re-run of the whole bulk action is a no-op (same counts).
- Each per-scope place emits `admin.legal_hold.placed` (014's audit); on top, this endpoint emits
  ONE `matter.legal_hold_bulk_placed` (placed/scope counts, PII-free).
- A foreign/unknown matter → **404 NOT_FOUND**.

## Errors

- **404 NOT_FOUND** — unknown/foreign matter.
- **403 PERMISSION_DENIED** — non-permitted actor (Auditor denied).
- **403 MFA_ENROLLMENT_REQUIRED** — an Owner/Admin without MFA (`matter:manage` is privileged).
- **400 VALIDATION_FAILED** — an over-long `reason`.
