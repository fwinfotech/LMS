# Quickstart: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent`

Demonstrates the slice end-to-end: record a child's date of birth (consent-gated), derive minor status,
link and verify a guardian, record guardian consent and flip a gated flow deny→allow, prove the
behavioural-ban is unconditional, withdraw/revoke for immediate deny, then export + erase and confirm
DOB/links scrub while the consent ledger and audit survive.

## Prerequisites
- A running `apps/api` against local Postgres (see the run-full-stack-locally memory; DB migrated with the
  new `guardian_link` / `guardian_verification_challenge` tables and the `user_profile.date_of_birth`
  column).
- Two registered accounts in the same org (008): a **child** account and a **guardian** account, each with
  a verified email/phone.
- 009 consent purposes seeded (auto-seeded on first use) and the `date_of_birth` purpose available.
- Tenant policies `minorAgeThreshold` (default `18`), `guardianAssuranceLevel` (`verified_contact`),
  `minorBannedCategoriesExtra` (`''`) seeded via 006's `defaultPolicies()`.

## Run the tests for this slice
```bash
# from the repo root
pnpm --filter @repo/api test -- minor-guardian
# or run the whole gate
pnpm gate
```
The integration suite (`apps/api/src/modules/minor-guardian/minor-guardian.integration.test.ts`) and the
invariant suite (`minor-guardian.invariant.test.ts`) run against `TEST_DATABASE_URL` and are skipped when
no test DB is configured. The invariant suite is part of `test:invariants:gate`.

## Demo over HTTP
Authenticate as each account via `/v1/auth/login`; set `Authorization` (and `X-Org-Id` if used) as usual.

1. **Record the child's date of birth (consent-gated).** As the child, first grant the `date_of_birth`
   consent (009 `POST /v1/consents`), then:
   ```
   PATCH /v1/me/profile        { "dateOfBirth": "2012-04-15" }
   → 200  (DOB saved)
   ```
   Without the `date_of_birth` consent this returns `403 consent_required`.

2. **See the derived minor status:**
   ```
   GET /v1/me/minor-status
   → 200 { "isMinor": true, "thresholdYears": 18, "hasRecordedDob": true }
   ```

3. **Guardian requests the link** (idempotent POST issues the verified-contact challenge):
   ```
   POST /v1/guardians/links     Idempotency-Key: <uuid>
        { "minorAccountId": "<child>", "relationship": "parent" }
   → 201 { "linkId": "L1", "status": "pending", "challengeIssued": true }
   ```

4. **Guardian confirms the one-time challenge** (token delivered to the guardian's verified contact):
   ```
   POST /v1/guardians/links/L1/confirm   Idempotency-Key: <uuid>
        { "token": "<one-time token>" }
   → 200 { "linkId": "L1", "status": "active", "verifiedVia": "verified_contact" }
   ```

5. **Guardian records consent for a gated purpose** (a fresh challenge token authorizes the purpose):
   ```
   POST /v1/guardians/wards/<child>/consents   Idempotency-Key: <uuid>
        { "purpose": "analytics", "granted": true, "challengeToken": "<token>" }
   → 201 { "purpose": "analytics", "granted": true, "assuranceLevel": "verified_contact" }
   ```
   The entry lands in the **009 consent ledger** with `subject = <child>`; the guardian + assurance are in
   the sanitized evidence.

6. **The gated flow now proceeds** for the child where it was previously refused: a `@RequiresConsent('analytics')`
   route on the child's data returns success (the `ConsentGateGuard` consulted `GuardianConsentResolver →
   allowed`).

## Negative paths
- **Banned category is unconditional (SC-003).** Even after granting, attempt a behavioural-ban purpose for
  the minor:
  ```
  POST /v1/guardians/wards/<child>/consents { "purpose": "advertising_personalization", "granted": true, … }
  → 403 minor_banned_category      # refused even by the guardian
  ```
  and any banned-category flow on the minor's data is refused regardless of any consent on record.
- **No valid guardian consent → refused.** Before step 5, the `analytics` flow on the child returns
  `403` naming the missing guardian consent (`guardian_consent_missing`), with no protected data processed
  (SC-002).
- **Withdraw / revoke → immediate deny (SC-004).** Withdraw the guardian consent, or
  `POST /v1/guardians/links/L1/revoke`; the very next attempt at the gated flow is refused with no delay
  (the resolver re-checks the live link + latest decision on every evaluation).
- **Cross-family blocked (SC-005).** A *different* guardian, with no active link to `<child>`, calling
  `POST /v1/guardians/wards/<child>/consents` gets `403 not_your_ward`; `GET /v1/guardians/wards` never
  lists a child not linked to the caller.
- **Cross-tenant isolation.** Any of the above under a different organization sees no link, no DOB, no
  guardian consent (`404`/empty), never leaking the child's existence.
- **Consent without a valid link is invalid (SC-006).** After revoking the link, the prior guardian grant
  no longer unlocks the flow even though it remains in the ledger.
- **Adults-only gating (FR-008).** An `@AdultsOnly()` route returns `403 minor_access_denied` for the
  minor.

## Promotion on the birthday crossing (FR-013)
Set the child's DOB so they are now at/over the threshold (or advance the clock in the integration test):
`GET /v1/me/minor-status` returns `isMinor:false`, and the prior guardian `analytics` consent **lapses** —
the gated flow is refused until the now-adult affirmatively re-grants for themselves
(`POST /v1/consents { "purpose": "analytics", "granted": true }`). The lapsed guardian entries stay visible
in the ledger history and are never overwritten or carried forward.

## Data-subject rights (FR-010 / SC-007)
- **Export** the child (009 `POST /v1/data-rights/exports`): the export includes the date of birth, the
  guardian links, and the guardian consents (via the `MinorGuardianDataProvider` registered in the
  `SubjectDataRegistry`).
- **Erase** the child (009 `POST /v1/data-rights/erasures`): DOB and guardian links become unreadable
  (scrubbed/pseudonymized), while 100% of the consent and audit history entries are preserved (append-only).
