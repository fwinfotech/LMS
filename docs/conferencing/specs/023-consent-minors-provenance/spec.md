# Feature Specification: Verifiable Parental Consent + Age-Gating (DPDP s.9)

**Feature Branch**: `023-consent-minors-provenance`
**Source**: GAP-ANALYSIS — DPDP s.9 (processing of children's data) requires verifiable parental consent + age-gating, which feature 012 consent does not yet enforce; 012 only carries unused guardian/on-behalf fields on ConsentRecord.

## Overview

Feature 012 records immutable consent decisions and gates joins/recordings/files/templates through one `ConsentEvaluator`. It already has guardian/on-behalf columns (`onBehalfBasis`, `relationship`) but **no age-gating and no verifiable-parental-consent ceremony** — a minor's self-acceptance is treated exactly like an adult's. DPDP s.9 forbids that. This feature adds:

1. **Age capture & under-18 flagging** — an org declares a consent subject's age band (and optional DOB) via a `SubjectAgeProfile`; the under-18 flag is the enforcement input.
2. **A verifiable parental-consent ceremony** — a `GuardianConsentVerification` modeling a guardian acting-party + a verification step (PENDING→VERIFIED), version-pinned to the exact policy version.
3. **The invariant NO-MINOR-CONSENT-WITHOUT-VERIFIED-GUARDIAN** — enforced in the ONE evaluator so every existing gate inherits it: a declared minor's consent is **not valid** (standing stays REQUIRED, default-deny) until a guardian ceremony for that exact version is VERIFIED.
4. **Stronger acknowledgment provenance** — the participant accept additionally captures the presented locale and the acknowledgment text/method onto the immutable `ConsentRecord`.

### Scope
- `SubjectAgeProfile` (org+subjectKey → ageBand, isMinor, optional DOB) — declared by an Owner/Admin; idempotent upsert; audited (`consent.minor_flagged`).
- `GuardianConsentVerification` — start (PENDING) + complete (VERIFIED/REJECTED) ceremony, version-pinned; the guardian is the acting party (reusing the actor!=subject pattern); audited.
- Evaluator gate: a declared minor with no VERIFIED guardian consent for the effective version ⇒ standing REQUIRED (blocks join/recording/file/template via the unchanged consumers); audited (`consent.minor_consent_blocked` at the join point).
- Provenance: additive `presentedLocale`, `acknowledgmentText`, `acknowledgmentMethod` on `ConsentRecord`, surfaced in the 012 acceptances evidence view/export.

### Out of Scope (follow-ups — recorded, not dropped)
- **Real guardian identity-proofing** — a `GuardianVerificationPort` adapter seam ships with a manual-attestation default (the LiveKit/Razorpay mock precedent); live ID-verification is a later adapter swap, no interface change. (F-A)
- **Automated age computation from a verified government ID** — DOB is captured as optional evidence; the enforcement input is the declared ageBand. (F-B)
- **Admin SPA pages** for the ceremony — the API + i18n keys ship; the React surface follows the 014/018 admin convention later. (F-C)
- **Block-until-age-known** global mode — this slice is opt-in per declared subject (no profile ⇒ treated adult) to keep 012's adult corpus green; a strict-mode org toggle is future hardening. (F-D)

## User Scenarios & Testing *(mandatory)*

### User Story 1 — A minor cannot validly consent without a verified guardian (Priority: P1)
An org declares a participant a minor (AGE_13_17). The minor opens the join prompt and accepts the notice. The join is STILL blocked. An Owner/Admin runs the guardian ceremony for the exact effective version and marks it VERIFIED. The same minor's join is now allowed.

**Acceptance**
- AS1: With a minor profile and the minor's own ACCEPT row, `getRequired.allSatisfied` is false and the join gate returns 403 CONSENT_REQUIRED (records `consent.join_denied`).
- AS2: After a VERIFIED `GuardianConsentVerification` for that version, `getRequired.allSatisfied` is true and the join succeeds.
- AS3: A guardian verification for a DIFFERENT version does NOT unblock (version-pinned); a version bump re-requires a fresh ceremony.
- AS4: A REJECTED or still-PENDING ceremony keeps the block (default-deny).
- AS5: An adult (ADULT band or no profile) is unaffected — the existing adult flow is unchanged.

### User Story 2 — An org captures age + flags minors (Priority: P1)
An Owner/Admin declares a subject's age band (optionally DOB). Re-declaring is idempotent. The flag is audited PII-free.

**Acceptance**
- AS1: `POST /orgs/:orgId/consent-subject-age` upserts the profile; a second call updates the band idempotently.
- AS2: `consent.minor_flagged` is recorded with ageBand/isMinor — never DOB or names.
- AS3: A non-permitted caller → 403; a foreign org subject → 404 (tenant-isolated).

### User Story 3 — A guardian ceremony is verifiable + tamper-evident (Priority: P1)
The ceremony records the guardian acting-party + relationship + a verification method/step. Once VERIFIED it cannot be silently reverted or deleted.

**Acceptance**
- AS1: Start creates a PENDING row (version-pinned, @@unique → 409 on a duplicate active ceremony).
- AS2: Complete transitions PENDING→VERIFIED/REJECTED and records `consent.guardian_verified`.
- AS3: A VERIFIED row cannot revert to PENDING and cannot be DELETEd (DB state-guard trigger refuses).

### User Story 4 — Stronger acknowledgment provenance (Priority: P2)
A subject's acceptance records the presented locale + acknowledgment text/method for evidence.

**Acceptance**
- AS1: The accept persists `presentedLocale`/`acknowledgmentText`/`acknowledgmentMethod` on the immutable ConsentRecord.
- AS2: The acceptances evidence view/export surfaces the locale + method; legacy rows show null (backward compatible).
- AS3: The acknowledgment text is retained for evidence but NEVER copied into an audit payload.

## Requirements *(mandatory)*
- FR-001: The system MUST let an Owner/Admin declare a consent subject's age band (and optional DOB) per (org, subjectKey), idempotently.
- FR-002: The system MUST treat a subject declared UNDER_13 or AGE_13_17 as a minor for consent enforcement.
- FR-003: A minor's consent for a policy version MUST be invalid (standing REQUIRED, default-deny) until a VERIFIED guardian ceremony exists for that exact version.
- FR-004: The guardian ceremony MUST record a guardian acting-party (distinct from the subject), a PII-free relationship, and a PII-free verification method/step; transitions PENDING→VERIFIED/REJECTED server-side.
- FR-005: A VERIFIED guardian verification MUST be append-only at the DB level (no revert, no delete).
- FR-006: The minor gate MUST be enforced in the single ConsentEvaluator so every dependent gate (join/recording/file/template) and the participant getRequired inherit it without consumer changes.
- FR-007: Every age declaration, ceremony start, ceremony verification, and minor-block MUST emit a PII-free audit event through the existing hash-chained recorder.
- FR-008: The participant accept MUST capture the presented locale + acknowledgment text/method onto the immutable ConsentRecord; provenance MUST be null-safe for legacy rows and MUST NOT leak into audit payloads.
- FR-009: All new surfaces MUST be org-scoped, default-deny, and tenant-isolated (foreign ids → 404).
- FR-010: A subject with NO age profile MUST be treated as non-minor (opt-in enforcement) for this slice.

## Success Criteria
- SC-001: A declared minor with a self-ACCEPT is blocked at every gate until a VERIFIED version-pinned guardian ceremony exists (US1).
- SC-002: The adult/no-profile corpus (all 012 tests) stays green (no regression).
- SC-003: A VERIFIED ceremony survives an UPDATE-revert and a DELETE (tamper-evident).
- SC-004: Provenance round-trips through the acceptances evidence export; no PII in audit.
- SC-005: Cross-tenant minor/guardian data is invisible (404, indistinguishable from nonexistent).

## Assumptions
- The enforcement input is the declared ageBand (DOB optional evidence); real ID-proofing is a deferred adapter (F-A).
- No-profile ⇒ adult (opt-in minor enforcement) for this slice (F-D).
- No new permission pair — reuses consent:manage / consent:read.