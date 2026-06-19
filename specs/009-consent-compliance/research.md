# Research: Consent & Compliance

**Feature ID:** `009-consent-compliance`

Key decisions and the alternatives rejected. Grounded in the build (`modules/consent`) and the locked
decisions in the build-progress memory.

## D1 — Append-only ledger enforced at the database
Consent records are immutable; current consent is derived from the latest entry. A change of mind adds a
new row (grant or withdrawal). UPDATE/DELETE on `consent_record` is blocked by the `lumen_block_mutation`
DB trigger (from feature 002), independent of app code.
- **Alternatives rejected:** mutable "current consent" row (loses history, violates FR-002/SC-001);
  app-only enforcement (a bug or direct SQL could rewrite history — the trigger is the real guarantee).

## D2 — Erasure = crypto-shred key destruction + pseudonymize/scrub
The right-to-erasure must coexist with append-only consent + audit. Erasure destroys the per-subject
`crypto_shred_key`, then runs each registered `SubjectDataEraser` (pseudonymize cleartext PII, scrub
completed export snapshots) — never deleting consent or audit records.
- **Alternatives rejected:** hard-deleting rows (breaks the append-only invariant and the audit trail);
  replace-with-placeholder only (cleartext could survive in export artifacts — the adversarial review
  caught exactly this CRITICAL and added `ExportArtifactEraser`). Field-level envelope encryption under
  the key is a deferred enhancement; tombstone + pseudonymize is the active primitive.

## D3 — Reusable gate via decorator + guard
`@RequiresConsent('purpose')` + `ConsentGateGuard` lets any feature gate a protected route, returning
403 `consent_required` (naming the missing purpose) when the latest decision isn't a valid grant.
- **Alternatives rejected:** per-feature inline consent checks (duplication, drift, easy to forget — a
  single guard is the enforcement point for the deny-when-absent invariant).

## D4 — Configurable, auto-seeded purpose catalogue
A per-tenant `consent_purpose` catalogue is idempotently seeded from `DEFAULT_PURPOSES`, so new gated
flows are added without re-deriving past consent (FR-013). Launch gated set: `marketing`, `analytics`,
`third_party_sharing`, `contact_details`; `account_essentials` is contract-basis, not gated.
- **Alternatives rejected:** hard-coded purpose list in code only (can't add per-tenant purposes,
  forces redeploys); seeding on tenant-create only (read-time idempotent seed tolerates older tenants).

## D5 — Latest-wins with per-purpose expiry
`deriveStatus` returns the most recent entry's decision with `validityDays` applied; absent/withdrawn/
expired ⇒ not consented. Opt-in purposes expire after 365 days; essentials/contact-details never expire.
- **Alternatives rejected:** ignoring expiry (stale consent stays "valid", violating FR-014); a separate
  expiry sweep job (derivation at read time is simpler and always correct).

## D6 — Sanitize evidence before append
Because the ledger is immutable and erasure can't rewrite it, raw PII must never land there. Identifying
keys are one-way-hashed and the blob is bounded (≤20 keys, ≤512 chars/value).
- **Alternatives rejected:** storing raw evidence (un-erasable PII — the adversarial review flagged this
  HIGH); dropping evidence entirely (loses provenance needed to prove consent).

## D7 — Idempotent, exactly-once-effective data-rights operations
Exports coalesce an in-flight request (no duplicate cleartext snapshot); erasure is once-per-subject via
`@@unique(tenant_id, subject_id)` with race-safe resume; the executor is idempotent and re-runnable so a
failed erasure is never left half-done.
- **Alternatives rejected:** generic Idempotency-Key middleware (broader than needed here); fire-and-
  forget without resume (a failed erasure would be unrecoverable — the review flagged this HIGH).

## D8 — Inline fulfilment now, worker outbox-subscriber later (deferred)
Export/erasure run inline in the API via the same fulfiller/executor a worker would call. Moving fully
off the request path (BullMQ queues `consent.export`/`consent.erasure`, SKIP LOCKED, DLQ, short-TTL
consent cache) is a documented follow-up.
- **Alternatives rejected:** building the full worker path now (infra without changing observable
  behavior for this MVP volume).

## D9 — Adversarial review before merge
Ran a 5-dimension × 2-skeptic review (57 agents) for this security/compliance slice → fixed 1 critical
(erasure left cleartext PII in completed exports), 2 high (un-retryable failed erasure; raw PII in ledger
evidence) + medium tenant-scoping/determinism/idempotency issues before merge.
