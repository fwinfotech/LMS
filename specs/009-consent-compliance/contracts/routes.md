# API Contracts: Consent & Compliance

**Feature ID:** `009-consent-compliance`
**Source:** `apps/api/src/modules/consent/presentation/{consent.controller.ts, data-rights.controller.ts}`

All routes are under `/v1`, require `JwtAuthGuard`, and operate on the authenticated principal's own
records, scoped to the principal's tenant (Art. IV/V). Errors use machine-readable codes + correlation
IDs (Art. X). OpenAPI 3.1; `@repo/api-client` regenerated.

## Consent

### `GET /v1/consent-purposes`
List the tenant's active consent purpose catalogue (idempotently seeded on first read). Returns
`[{ key, name, description, defaultBasis, wordingVersion, gated }]`.

### `GET /v1/consents/me`
The principal's current consent status + full history. Returns
`{ status: [{ purpose, name, granted, since, expiresAt }], history: [{ purpose, granted, basis,
wordingVersion, recordedAt }] }` (history newest-first; all timestamps ISO-8601).

### `POST /v1/consents` → 201
Record a grant or withdrawal as a new immutable ledger entry. Body `{ purpose, granted, evidence?,
basis? }`. Rate-limited 30/60s. Returns `{ recorded: true }`.
- **422** validation — malformed body.
- **404** unknown purpose (`UnknownPurposeError`).
- **409** `granted=false` for a purpose not currently granted (`NothingToWithdrawError`); subject already
  erased (`SubjectErasedError`).

### `POST /v1/consents/{purpose}/withdraw` → 200
Withdraw consent for `purpose` (records a withdrawal entry; the prior grant stays in history).
Rate-limited 30/60s. Returns `{ withdrawn: true }`.
- **409** purpose not currently granted; subject already erased.
- **404** unknown purpose.

## Data-subject rights

### `POST /v1/data-rights/exports` → 202
Request a machine-readable copy of all the principal's personal data. In-flight requests are coalesced
(returns the existing one). Rate-limited 5/60s. Returns `{ id, status, requestedAt, completedAt, result? }`
(fulfilled inline today; status reflects pending/processing/completed/failed).
- **409** subject already erased (`SubjectErasedError`).

### `GET /v1/data-rights/exports/{id}`
Fetch an export request (ownership-scoped). Returns the export view incl. `result` when completed.
- **404** not found or not owned by the principal.

### `POST /v1/data-rights/erasures` → 202
Request erasure of the principal's personal data (once-per-subject; a non-completed prior request is
resumed, race-safe). Rate-limited 5/60s. Returns `{ id, status, requestedAt, completedAt }`.

### `GET /v1/data-rights/erasures/{id}`
Fetch an erasure request (ownership-scoped). Returns the erasure view.
- **404** not found or not owned by the principal.

## Consent gate (cross-feature)
`@RequiresConsent('purpose')` + `ConsentGateGuard` gate any other feature's protected route.
- **403** `consent_required` (`ConsentRequiredError`) — naming the missing purpose — when the principal
  lacks a valid (present, non-withdrawn, non-expired) grant, or has been erased. Otherwise the request
  proceeds (FR-005/006).
