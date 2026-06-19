# Contracts: Minor & Guardian Consent — REST routes

**Feature ID:** `036-minor-guardian-consent`

All routes are versioned under `/v1`, require a valid access token (`JwtAuthGuard`), and derive the
organization + acting account from the authenticated `Principal` (008). OpenAPI tags: `minors`,
`guardians`. New/changed routes go into the OpenAPI 3.1 doc and `@repo/api-client` is regenerated
(Art. XI). Date of birth is captured through the **existing** profile route (010) rather than a new one.

## Capture / change date of birth (extends the 010 profile route)

```
PATCH /v1/me/profile
```

The existing self-service profile patch gains an optional `dateOfBirth` field. Writing it is gated by the
new `date_of_birth` consent purpose exactly as `phone` is gated by `contact_details` today
(`ProfileService`). DOB is sent at registration via the same path the profile uses (008 collects it then
persists through the profile).

- **Auth:** authenticated member; writes only their own profile.
- **Request body (additive):** `{ "dateOfBirth": "2012-04-15" | null, … }` (ISO calendar date).
- **Success:** `200 OK` with the profile view (DOB included only for the owner / entitled readers).
- **Errors:**
  - `403 Forbidden` — `consent_required` for `date_of_birth` when DOB is supplied without that consent
    (`ConsentRequiredError`, same shape the gate emits for `contact_details`).
  - `422 Unprocessable Entity` — `validation_failed` (malformed date, future date, or implausibly old).

## Read my derived minor status

```
GET /v1/me/minor-status
```

- **Auth:** authenticated member (own status).
- **Success:** `200 OK` `{ "isMinor": true, "thresholdYears": 18, "hasRecordedDob": true }`.
- **Errors:** `401 Unauthorized`. *(Returns `hasRecordedDob:false`, `isMinor:false` when no DOB on record.)*

## Request a guardian link (guardian → ward)

```
POST /v1/guardians/links
Idempotency-Key: <uuid>
```

A guardian requests to link a minor's account to theirs. Creates a `pending` `GuardianLink` and issues a
`GuardianVerificationChallenge` to the guardian's verified contact (FR-003, FR-009).

- **Auth:** authenticated guardian.
- **Request body:** `{ "minorAccountId": "…", "relationship": "parent" }`.
- **Success:** `201 Created` `{ "linkId": "…", "status": "pending", "challengeIssued": true }`.
- **Errors:**
  - `409 Conflict` — `invalid_state` an `active` link already exists for this (guardian, ward).
  - `422 Unprocessable Entity` — `validation_failed` unknown relationship / self-link / target not a minor.
  - `404 Not Found` — the minor account is not in the caller's organization (tenant isolation; not leaked).

## Confirm the verified-contact challenge (activates the link)

```
POST /v1/guardians/links/{linkId}/confirm
Idempotency-Key: <uuid>
```

Confirms control of the guardian's verified contact, marking the link `active` and recording
`verifiedAt`/`verifiedVia` (FR-009).

- **Request body:** `{ "token": "<one-time challenge token>" }`.
- **Success:** `200 OK` `{ "linkId": "…", "status": "active", "verifiedVia": "verified_contact" }`.
- **Errors:**
  - `403 Forbidden` — `guardian_verification_failed` (token wrong/expired/already used).
  - `409 Conflict` — `invalid_state` the link is already active or revoked.
  - `404 Not Found` — no such link for this guardian in this org.

## List my wards and their consent state

```
GET /v1/guardians/wards
```

- **Auth:** authenticated guardian; returns only minors with an `active` link to the caller (SC-005).
- **Success:** `200 OK` paginated `GuardianWardView[]` — each `{ minorAccountId, displayName, linkStatus,
  verifiedAt, consents: ConsentStatus[] }`. Standard pagination/filter/sort (Art. X).
- **Errors:** `401 Unauthorized`.

## Record a guardian consent decision for a ward

```
POST /v1/guardians/wards/{minorAccountId}/consents
Idempotency-Key: <uuid>
```

Records a guardian grant or withdrawal for the ward's named purpose as a new append-only `consent_record`
entry (subject = the minor; guardian + assurance in evidence). Requires a fresh, confirmed
verified-contact challenge for that purpose (FR-004, FR-007, FR-009).

- **Auth:** authenticated guardian with an `active` link to `minorAccountId`.
- **Request body:** `{ "purpose": "analytics", "granted": true, "challengeToken": "…" }`.
- **Success:** `201 Created` `{ "purpose": "analytics", "granted": true, "recordedAt": "…",
  "assuranceLevel": "verified_contact" }`.
- **Errors:**
  - `403 Forbidden` — `guardian_verification_failed` (no/expired challenge for this purpose), or
    `not_your_ward` (no active link), or `minor_banned_category` (the purpose is in the unconditional
    behavioural-ban set — refused even by the guardian, FR-006).
  - `409 Conflict` — `invalid_state` withdrawing a purpose that is not currently granted
    (`NothingToWithdrawError`, reused from 009).
  - `422 Unprocessable Entity` — `validation_failed` (unknown purpose).

## Revoke a guardian link

```
POST /v1/guardians/links/{linkId}/revoke
Idempotency-Key: <uuid>
```

Revokes the relationship. Immediately, the resolver stops honoring that guardian's consents for the ward
(the next gated attempt is refused — FR-007). The guardian consent entries remain in history.

- **Success:** `200 OK` `{ "linkId": "…", "status": "revoked" }`.
- **Errors:** `404 Not Found` (no such link for this guardian), `409 Conflict` (already revoked).

## Internal contracts (not HTTP routes)

These are the in-process ports/decorators other features consume; no new HTTP surface.

- **`MinorStatusService.isMinor(tenantId, dateOfBirth, now)` / `assertNotMinor(principal)`** — the derived
  minor status (D2) and the adults-only guard backing `@AdultsOnly()` (FR-002/FR-008). Consumed by any
  adults-only feature.
- **`GuardianConsentResolver.resolve(tenantId, minorAccountId, purpose, now) →
  'allowed' | 'banned' | 'guardian_consent_missing'`** — the minor-aware overlay the 009 `ConsentGateGuard`
  consults for a minor subject (D6). For an adult subject the gate's existing `isGranted` path is unchanged.
- **`MinorGuardianDataProvider` / `MinorGuardianDataEraser`** — registered into 009's `SubjectDataRegistry`
  at module init (like `ConsentModule.onModuleInit`) so DOB + links + guardian consents ride the existing
  export/erasure fan-out (D9, FR-010).
- **Config (006 `POLICY_CATALOG`):** `minorAgeThreshold` (numeric, default `18`, validator `>= 18`),
  `guardianAssuranceLevel` (`verified_contact` floor, raise-only), `minorBannedCategoriesExtra`
  (comma-list, may add to the floor only). Read via the existing `PolicyRepository`.
- **Audit actions:** `minor.dob_recorded|dob_changed`, `guardian.linked|link_revoked`,
  `guardian.consent_granted|consent_withdrawn` (no underlying PII).

## Typed-error catalog

| Code | HTTP | When |
|---|---|---|
| `consent_required` | 403 | DOB written without `date_of_birth` consent (reused from 009) |
| `guardian_verification_failed` | 403 | challenge wrong/expired/used, or assurance below floor |
| `not_your_ward` | 403 | guardian acts on a minor not actively linked to them |
| `minor_banned_category` | 403 | a banned-category purpose attempted for a minor (unconditional) |
| `invalid_state` | 409 | re-link active link / withdraw a non-granted purpose / re-confirm |
| `validation_failed` | 422 | malformed date, unknown relationship/purpose, self-link |
| `not_found` | 404 | link/account absent or out-of-tenant (not leaked) |

`Idempotency-Key` is required on every non-idempotent POST (link request/confirm/revoke, ward consent)
per Art. X. Correlation IDs and machine-readable codes are emitted by the platform error filter.

## Deferred (not in this release)
- A guardian-facing web/mobile UI (built later with the consent UI, 030/031).
- A stronger `identity_check` assurance tier (DigiLocker/gov-ID) above the verified-contact floor.
- A `MinorPromotedToAdult` outbox event + re-consent notification on birthday crossing.
- A content age-rating catalog driving per-feature adults-only thresholds beyond the binary gate.
