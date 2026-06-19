# Quickstart: Consent & Compliance

**Feature ID:** `009-consent-compliance`

Demonstrate the slice end-to-end: record consent, see the gate deny→allow, withdraw for an immediate
deny, then export and erase. Fulfilment runs **inline in the API** (no separate worker needed).

## Prerequisites
- Postgres running with the `@repo/database` schema migrated, including the append-only triggers:
  `pnpm --filter @repo/database db:migrate && pnpm --filter @repo/database db:extra`.
- API running: `pnpm --filter @lumen/api dev` (default `http://localhost:3000`).
- A registered, verified, logged-in subject from feature 008 — capture the access token as `$TOKEN`
  (all routes below send `Authorization: Bearer $TOKEN`).

## 1. Inspect the purpose catalogue (auto-seeded)
`GET /v1/consent-purposes` → `account_essentials` (not gated) plus gated `marketing`, `analytics`,
`third_party_sharing`, `contact_details`.

## 2. See the gate DENY before consent
Call any `@RequiresConsent('marketing')` route (e.g. a marketing-gated flow from 021/030) →
**403 `consent_required`** naming `marketing`.

## 3. Grant consent
`POST /v1/consents` with `{ "purpose": "marketing", "granted": true }` → **201** `{ "recorded": true }`.
`GET /v1/consents/me` shows `marketing` granted, plus a history entry (basis, wordingVersion, recordedAt).

## 4. See the gate ALLOW
Re-call the same gated route → it now **proceeds**.

## 5. Withdraw → immediate DENY
`POST /v1/consents/marketing/withdraw` → **200** `{ "withdrawn": true }`. The prior grant stays in
`/v1/consents/me` history; the gated route is **403** again on the very next attempt. (Re-withdrawing →
**409** nothing-to-withdraw.)

## 6. Export your data
`POST /v1/data-rights/exports` → **202** `{ id, status, ... }`. `GET /v1/data-rights/exports/{id}` →
`status: "completed"` with a complete `result` snapshot (account + consent slices via the
`SubjectDataRegistry`). Identifying evidence in the consent ledger is hashed, not raw.

## 7. Erase your data
`POST /v1/data-rights/erasures` → **202**. `GET /v1/data-rights/erasures/{id}` → `status: "completed"`.
After erasure:
- the crypto-shred key is destroyed and cleartext PII pseudonymized; completed export snapshots are
  scrubbed;
- the consent + audit history remains intact (append-only);
- any consent check for the subject now returns not-consented (gate denies), and a new consent/export
  attempt returns **409 subject-erased**.

## Verify
- Append-only: a direct `UPDATE`/`DELETE` on `consent_record` is rejected by the DB trigger.
- Tests: `pnpm --filter @lumen/api test consent` (11 unit + 9 integration); invariants:
  `pnpm test:invariants:gate` (append-only, deny-when-absent, erasure-preserves-audit).
