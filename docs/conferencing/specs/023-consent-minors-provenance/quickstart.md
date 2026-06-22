# Quickstart: Verifiable Parental Consent + Age-Gating (023)

How to exercise feature 023 locally — DPDP s.9 verifiable parental consent + age-gating, an additive extension of the 012 `ConsentModule`. References [data-model.md](./data-model.md), [contracts/](./contracts/), and the [plan](./plan.md); does not duplicate field lists or implementation bodies. Real guardian identity-proofing is a **manual-attestation** default (the live `GuardianVerificationPort` adapter is a deferred follow-up F-A); the enforcement input is the declared `ageBand` (DOB is optional minimized evidence).

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (Postgres.app — no Docker on this machine; see the local-db-setup memory).
- From repo root: `pnpm install` (regenerates the Prisma client via `postinstall`).
- Set the DB URL for DB-hitting commands:
  `export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"`.

## 1. Apply the additive migration + the state-guard trigger

```bash
pnpm --filter @repo/database migrate:dev -- --name 023_consent_minors_provenance
```
Adds the `ConsentAgeBand` / `GuardianVerificationStatus` enums, the `SubjectAgeProfile` + `GuardianConsentVerification` models, the three nullable `consent_record` provenance columns, and the `Organization`/`ConsentPolicy`/`ConsentPolicyVersion` back-relations. Then apply the migrations-extra trigger to the test/dev DB (the `guardian_verification_immutable()` state-guard on `guardian_consent_verification`; `subject_age_profile` intentionally has NO trigger):
```bash
psql "$DATABASE_URL" -f packages/database/prisma/migrations-extra/append_only.sql
```

## 2. Regenerate the API contract + client (after the controllers exist)

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates packages/api-client/src/schema.ts
```
The new DTOs (`DeclareSubjectAgeDto`, `StartGuardianVerificationDto`, `CompleteGuardianVerificationDto`, `SubjectAgeProfileDto`, `GuardianVerificationDto`, the extended `AcceptConsentDto`, the extended `ConsentAcceptanceItemDto`) land in the one OpenAPI contract; frontends consume the regenerated `@repo/api-client` only (Article XIX).

## 3. The invariant — a minor cannot validly consent without a verified guardian (US1)

Auth: the admin steps require an Owner/Admin access token with `consent:manage` (MFA-gated). The participant steps use the 002 `guest_session`/`meeting_host` token (the `@Public()` participant surface).

1. **Baseline (adult).** A participant joins a consent-gated meeting, reads the notice, and self-accepts:
   `GET /session/:meetingId/consent/required` (Bearer = session token) → `{ items: [{ requiredVersionId, … }], allSatisfied }`, then
   `POST /session/:meetingId/consent/accept` `{ sessionToken, policyVersionId }` → `200`. With NO age profile, `allSatisfied` is `true` and a media token mints.
2. **Declare the subject a minor** (Owner/Admin):
   `POST /orgs/:orgId/consent-subject-age` `{ subjectType: "GUEST", subjectGuestId, ageBand: "AGE_13_17" }` → `200 { id, subjectKey, ageBand, isMinor: true, updatedAt }`. `isMinor` is derived server-side.
3. **Re-read required** → `allSatisfied` is now **`false`** despite the self-accept; minting a media token → **`403 CONSENT_REQUIRED`** (the join gate also records `consent.minor_consent_blocked`).
4. **Run the guardian ceremony** (Owner/Admin):
   `POST /orgs/:orgId/consent-policies/:id/guardian-verifications` `{ subjectType: "GUEST", subjectGuestId, guardianActorType: "SYSTEM", guardianRelationship: "PARENT", method: "MANUAL_ATTESTATION" }` → **`201`** `{ id, status: "PENDING", policyVersionId, version, … }` (version-pinned to the policy's currently-effective version). A still-`PENDING` ceremony keeps the block (default-deny).
5. **Complete it VERIFIED:**
   `POST /orgs/:orgId/guardian-verifications/:id/verify` `{ status: "VERIFIED" }` → **`200`** `{ status: "VERIFIED", verifiedAt }`.
6. **Re-read required** → `allSatisfied` is now **`true`**; minting a media token → **`201`** (the minor's join is allowed).

## 4. Key guard / negative cases

- **Version-pin (US1-AS3).** A VERIFIED ceremony for a DIFFERENT `policyVersionId` does NOT unblock the effective version — `allSatisfied` stays `false`, the media token stays `403`. A version bump re-requires a fresh ceremony.
- **Default-deny (US1-AS4).** A `REJECTED` (`POST …/verify` `{ status: "REJECTED" }`) or still-`PENDING` ceremony keeps the block.
- **Idempotent start → 409.** A second `POST …/guardian-verifications` for the same `(org, subject, effective-version)` → **`409 GUARDIAN_VERIFICATION_CONFLICT`** (the `@@unique` → `P2002`).
- **No revert / no delete (US3-AS3 / SC-003).** A direct SQL `UPDATE` moving a `VERIFIED` row back to `PENDING`/`REJECTED`, clearing its `verifiedAt`, or `DELETE`ing it all `RAISE EXCEPTION` (the `guardian_verification_immutable()` trigger). An application revert of a `VERIFIED` row also returns `409`.
- **Tenant isolation (US2-AS3 / SC-005).** Org B starting a ceremony against org A's policy id, or verifying org A's verification id → **`404`** (indistinguishable from nonexistent). Declaring an age in org B never touches org A's same-`subjectKey` profile.
- **Adult-unaffected (US1-AS5 / SC-002).** No profile, or an `ADULT`/`UNKNOWN` declaration → `isMinor: false` → the existing adult flow is unchanged (`allSatisfied` true, media token `201`).

## 5. Acknowledgment provenance (US4)

1. **Accept with provenance:**
   `POST /session/:meetingId/consent/accept` `{ sessionToken, policyVersionId, presentedLocale: "hi", acknowledgmentText: "<the exact label>", acknowledgmentMethod: "CHECKBOX" }` → `200`. The three fields persist onto the immutable `ConsentRecord`.
2. **Evidence surface (Owner/Admin, `consent:read`):**
   `GET /orgs/:orgId/consent-policies/:id/acceptances` → each item carries `presentedLocale` + `acknowledgmentMethod` (the raw `acknowledgmentText` is NOT surfaced here).
   `GET /orgs/:orgId/consent-policies/:id/acceptances/export?format=csv` → adds `presentedLocale`/`acknowledgmentMethod` columns; the CSV never contains the acknowledgment text.
3. **Legacy null-safe (US4-AS2).** A plain accept with no provenance shows `null` for all three on the record and in the evidence view.
4. **No PII in audit (US4-AS3).** The `consent.accepted` event NEVER carries the `acknowledgmentText` in `newValue`/`oldValue`.

## 6. Audit completeness

Confirm each minor/guardian action wrote a PII-free `consent.*` event through the 009 hash-chained recorder:
`consent.minor_flagged` (ageBand/isMinor, NEVER DOB), `consent.guardian_verification_started`, `consent.guardian_verified` (on VERIFIED), `consent.minor_consent_blocked` (at the join gate, `reason: GUARDIAN_REQUIRED`). All four are in `CONSENT_ACTIONS` and auto-register via `...CONSENT_ACTIONS` in `KNOWN_ACTIONS`.

## 7. Run the gates (all green before report)

```bash
export DATABASE_URL="postgresql://videomeet:videomeet@localhost:5434/videomeet"
pnpm -r typecheck && pnpm -r lint && pnpm -r build && pnpm -r --workspace-concurrency=1 test
```
Targeted spec files: `apps/api/test/us1-minor-guardian-gate.spec.ts`, `guardian-verification-immutability.spec.ts`, `consent-minor-tenant-isolation.spec.ts`, `consent-provenance.spec.ts`, and the extended `consent-audit-coverage.spec.ts` (+ the `consent-minor-helpers.ts` harness).
