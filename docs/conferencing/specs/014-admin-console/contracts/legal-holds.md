# Contract: Legal-hold administration (US5; FR-012…FR-015)

Conventions: [README.md](./README.md). 014 **owns the legal-hold STATE and its
administration** — placing/lifting a hold that **suppresses retention deletion** for
the held data within a data class. The per-data-class **sweeps honor** the hold via
the existing seam: chat/recording/file through their per-row `legalHold` column
(flipped here), attendance through its never-due default, the audit log through
append-only + "retain". A hold **wins over retention while active** (FR-014).

---

## GET /orgs/:orgId/admin/legal-holds

Permission `retention:read` (Owner, Admin, Auditor). Lists the org's holds (active
and lifted), filterable.

**Query** (optional): `dataClass`, `status` (`ACTIVE`|`LIFTED`), `scopeType`,
`scopeId`, `limit`/`cursor` (newest-first).

**200**
```json
{
  "items": [
    {
      "id": "…",
      "dataClass": "RECORDING",
      "scopeType": "SESSION",
      "scopeId": "<mediaSessionId>",
      "status": "ACTIVE",
      "reason": "Dispute #4821 — preserve",
      "placedByAccountId": "…",
      "placedAt": "2026-06-13T09:00:00.000Z",
      "liftedByAccountId": null,
      "liftedAt": null
    }
  ],
  "nextCursor": null
}
```
- Tenant-scoped (another org's holds never appear, SC-013).

**Errors**: `403 PERMISSION_DENIED`, `404 NOT_FOUND` (foreign org).

---

## POST /orgs/:orgId/admin/legal-holds

Permission `legalhold:manage` (Owner/Admin; **mutating + privileged → MFA-gated**).
Places a hold. Idempotent: re-placing an already-ACTIVE hold for the same
`(dataClass, scopeType, scopeId)` returns the existing row (no duplicate).

**Request body**
```json
{
  "dataClass": "RECORDING",
  "scopeType": "SESSION",
  "scopeId": "<mediaSessionId>",
  "reason": "Dispute #4821 — preserve"
}
```
- `scopeType = SESSION` → `scopeId` is a meeting/`mediaSessionId` of the acting org
  (validated through the tenant client; foreign/unknown → **404**); covers that
  session's held data for the class.
- `scopeType = FILE` → `scopeId` is a fileId of the acting org.
- `reason` optional, PII-light.

**201** the created hold (same shape as the list item, `status: "ACTIVE"`).

**Effect** (FR-013): for `CHAT`/`RECORDING`/`FILE` the in-scope rows' existing
`legalHold` column is flipped to `true` **in the same transaction** (the sweeper
already excludes `legalHold=true`). For `ATTENDANCE` the never-due default already
preserves the data; for `AUDIT_LOG` the append-only + retain default already does.

**Audit** (FR-028): `admin.legal_hold.placed` (`newValue: { dataClass, scopeType,
scopeId }`, `targetType: "LegalHold"`, `targetId: <holdId>`), in-tx.

**Precedence proof** (SC-006): a recording whose retention has **elapsed** but is
under an ACTIVE hold is **not deleted** by the next sweep (the hold wins).

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED` (incl. **Auditor**),
`403 MFA_ENROLLMENT_REQUIRED`, `404 NOT_FOUND` (foreign/unknown scope or org).

---

## POST /orgs/:orgId/admin/legal-holds/:id/lift

Permission `legalhold:manage` (Owner/Admin; **mutating + privileged → MFA-gated**).
Lifts an ACTIVE hold.

**Request body** (optional): `{ "reason": "Dispute resolved" }`.

**200** the updated hold (`status: "LIFTED"`, `liftedAt`/`liftedByAccountId` set).

**Effect** (FR-014): set `status=LIFTED`; for chat/recording/file flip the in-scope
rows' `legalHold` back to `false` **only if no other ACTIVE hold covers the row**;
the data becomes deletable on the next sweep if retention has elapsed (a test proves
deletion resumes after lift, SC-006).

**Audit** (FR-028): `admin.legal_hold.lifted` (`oldValue: { status: "ACTIVE" }`,
`newValue: { status: "LIFTED" }`, `targetId: <holdId>`), in-tx.

**Errors**: `400 VALIDATION_FAILED`, `403 PERMISSION_DENIED` (incl. **Auditor**),
`403 MFA_ENROLLMENT_REQUIRED`, `404 NOT_FOUND` (unknown id / foreign org),
`409 LEGAL_HOLD_CONFLICT` (the hold is already `LIFTED` — lifting twice is rejected,
not silently coerced, Article XII).
