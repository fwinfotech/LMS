# Contract: Declare a subject's age band

Idempotent upsert of one consent subject's declared age band per `(org, subjectKey)`. The band is the under-18 enforcement input; `isMinor` is derived server-side. Emits `consent.minor_flagged` (PII-free — ageBand/isMinor, NEVER the DOB) through the 009 recorder.

## `POST /orgs/:orgId/consent-subject-age`

Admin path (`@OrgScoped`, `@RequirePermission('consent:manage')`; Owner/Admin, MFA-gated). Returns **200** (an upsert, not a create).

**Path params**: `orgId` (uuid).

**Request body** (`DeclareSubjectAgeDto`):
```jsonc
{
  "subjectType": "GUEST",                 // 'ACCOUNT' | 'GUEST' — the data principal
  "subjectAccountId": "…",                // required when subjectType=ACCOUNT (uuid)
  "subjectGuestId": "…",                  // required when subjectType=GUEST (uuid)
  "ageBand": "AGE_13_17",                 // 'UNDER_13' | 'AGE_13_17' (minor) | 'ADULT' | 'UNKNOWN'
  "dateOfBirth": "2012-05-01T00:00:00.000Z", // OPTIONAL minimized evidence — never the input, never audited
  "correlationId": "c-…"                  // optional; falls back to x-correlation-id
}
```

**Response 200** (`SubjectAgeProfileDto`):
```jsonc
{
  "id": "…",
  "subjectKey": "guest:…",                // 'acct:<id>' | 'guest:<id>'
  "ageBand": "AGE_13_17",
  "isMinor": true,                         // derived: UNDER_13 | AGE_13_17 ⇒ true (server-set)
  "updatedAt": "2026-06-21T10:30:00.000Z"
}
```
No DOB is surfaced (minimized).

## Behavior

1. Resolve the subject discriminator → `subjectKey` (`acct:<id>` / `guest:<id>`). A missing id for the chosen `subjectType` → **422** `VALIDATION_FAILED`.
2. Derive `isMinor = ageBand ∈ {UNDER_13, AGE_13_17}` (server-side; never client-supplied).
3. `upsert` keyed by `@@unique([organizationId, subjectKey])` — a second call overwrites the band/flag and bumps `updatedAt` (idempotent re-declaration; no duplicate rows).
4. Emit `consent.minor_flagged` (target `SubjectAgeProfile`; `newValue` = `subjectKey`/`ageBand`/`isMinor` — NEVER the DOB).
5. `subject_age_profile` is intentionally MUTABLE (no append-only trigger).

## Errors

- **422** `VALIDATION_FAILED` — `subjectAccountId` missing for `ACCOUNT`, or `subjectGuestId` missing for `GUEST`, or an out-of-enum `ageBand`.
- **403** `PERMISSION_DENIED` — non-`consent:manage` actor (Auditor included); recorded `access.denied`.
- **404** `NOT_FOUND` — foreign `:orgId` (tenant-isolated; the tenant client scopes the write).
