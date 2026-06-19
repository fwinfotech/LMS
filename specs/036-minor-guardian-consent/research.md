# Research: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent`

Brief record of the key decisions made building the slice, and the alternatives weighed. This slice
extends the built 009 consent capability (`ConsentService`, the append-only `ConsentLedgerPort`,
`ConsentGateGuard`/`@RequiresConsent`, `SubjectDataRegistry`, `CryptoShredPort`) and the 010 profile
(`ProfileService`, `UserProfile`) rather than building a parallel ledger or a second PII store. Several
entries note where the implementation deliberately narrowed the source prompt's scope.

## Decisions

### D1 — Date of birth stored on the existing profile, consent-gated like `contact_details`
**Chosen:** add `dateOfBirth` (a `date`, no time) to the `UserProfile` model (010) and capture it both at
registration (008) and on the self-service profile, gated by a new `date_of_birth` consent purpose exactly
the way `ProfileService` already gates `phone` behind `contact_details`. **Alternative:** a separate
`minor_profile` table holding DOB and age. **Why:** DOB is one more protected profile field belonging to
one account in one org; reusing `UserProfile` + the existing `ProfileService` consent-gate pattern (the
`CONTACT_PURPOSE` check at `profile.service.ts`) keeps one PII home per person, lets the existing
`AccountPiiAdapter`/profile eraser scrub it on erasure, and avoids a parallel store (FR-001, FR-010). The
DOB column is nullable so pre-existing accounts and adults who decline are unaffected.

### D2 — Minor status is derived on read, never stored as truth
**Chosen:** `MinorStatusService.isMinor(tenantId, dateOfBirth, now)` derives minor-or-adult by comparing
DOB to the tenant's configured threshold; nothing persists a boolean `isMinor` flag. **Alternative:** a
materialized `is_minor` column updated by a birthday job. **Why:** a stored flag goes stale the instant a
learner crosses the threshold and needs a daily recompute job to stay correct; deriving on read (the same
pattern 016 uses for `CourseProgress`) is always-consistent against "today" and the current threshold, and
the comparison is a single date subtraction (SC-001). The spec is explicit that minor status is "the
derived, not-stored-as-truth indicator". The birthday transition (FR-013) is handled by deriving lapse on
read (D7), not by a stored flag flip.

### D3 — Age threshold is a tenant policy with a hard floor of 18, read through the 006 policy catalog
**Chosen:** add `minorAgeThreshold` to the `POLICY_CATALOG` (006's
`tenants/application/policy-catalog.ts`) as a numeric policy with `default: '18'` and a custom validator
that rejects any value `< 18`; `MinorStatusService` reads it via the existing `PolicyRepository`.
**Alternative:** a bespoke per-tenant `minor_policy` row read by this module directly. **Why:** 006 already
owns tenant-configurable, catalog-bounded policy values (`OrganizationPolicySetting`,
`validatePolicy`); raising-only is just a stricter validator (`Number(value) >= 18`). Reusing the catalog
keeps one configuration surface and gives the constitution's "raise but never lower below the DPDP floor"
(Clarification Q2, FR-002) for free. The catalog's `allowed` list is replaced with a `min`-bounded numeric
spec for this key (see Complexity Tracking).

### D4 — Guardian consent is a normal ledger entry where subject = minor, with guardian + assurance in evidence
**Chosen:** record guardian consent through the *existing* `ConsentService.record(...)` /
`ConsentLedgerPort.append(...)` with `subjectId = minorAccountId` and the acting guardian + assurance level
carried in the sanitized `evidence` blob (`{ guardianId, assuranceLevel, challengeId }`). **Alternative:**
a parallel `guardian_consent_record` table. **Why:** the spec mandates reuse of 009's "permanent,
append-only consent history… rather than building a parallel one"; a guardian decision is structurally a
consent decision *about the minor*, so it belongs in the same `consent_record` ledger under the same
append-only trigger, the same `deriveStatus` latest-wins rule, and the same export/erasure path (FR-004,
FR-010). The guardian identity is acting metadata, not a new subject — keeping the minor as `subjectId`
means the existing gate (`isGranted(tenantId, minorId, purpose)`) Just Works for the minor. `evidence` is
already one-way-sanitized by `sanitizeEvidence`, so `guardianId` is hashed, not stored cleartext, in the
ledger; the cleartext guardian↔child link lives in the `GuardianLink` table.

### D5 — Verified-contact challenge is the assurance floor, modeled like the 008 `VerificationChallenge`
**Chosen:** before a guardian consent is recorded, a one-time `GuardianVerificationChallenge`
(`type = 'guardian_contact'`, hashed token, `expiresAt`, `usedAt`) is delivered to the guardian's
already-verified email/phone and must be confirmed; the consumed challenge id + the resolved
`assuranceLevel` become the consent evidence. **Alternative:** trust an authenticated guardian session
alone. **Why:** Clarification Q1 fixes the floor at a verified-contact challenge "confirming control of
that contact at the moment of consent"; a session token proves login, not present control of the verified
contact. The challenge reuses the exact 008 `VerificationChallenge` shape (hashed single-use token +
expiry + `usedAt`) the platform already trusts. `assuranceLevel` is a tenant policy
(`guardianAssuranceLevel`, floor `verified_contact`) so a tenant may add a stronger identity tier but never
go below the floor (FR-009). A consent recorded without at least `verified_contact` evidence is treated as
invalid by the gate (`GuardianConsentResolver`, D6).

### D6 — A minor-aware resolver wraps the gate; guardian-consent validity requires a valid link + floor evidence
**Chosen:** `GuardianConsentResolver.resolve(tenantId, minorId, purpose, now)` returns
`allowed | banned | guardian_consent_missing`. For a minor it (a) refuses outright if the purpose is in the
banned-category set (D8), else (b) requires a *currently valid* `GuardianLink` AND a latest non-expired
grant whose evidence carries at least the floor assurance. The `ConsentGateGuard` (009) consults this
resolver for minor subjects instead of calling `isGranted` directly. **Alternative:** bolt age logic into
009's `ConsentService.isGranted`. **Why:** keeps 009's adult path untouched and single-responsibility; the
minor overlay (link validity + banned set + assurance floor) is this feature's concern. Crucially, a
guardian grant whose link was later revoked, or recorded without floor evidence, must not unlock the flow
(SC-006) — that re-validation can't live in the immutable ledger, so the resolver re-checks the live link
and the evidence on every gate evaluation (fail-closed).

### D7 — Auto-promotion + guardian-consent lapse is derived at the threshold crossing, not a stored flip
**Chosen:** when `MinorStatusService.isMinor` returns false for an account that previously held guardian
consents, the resolver treats *all* guardian-acting entries as lapsed: they no longer satisfy the gate, so
every gated flow requires the now-adult person to affirmatively re-grant for themselves. The lapsed
guardian entries stay in the append-only history untouched and are never converted into the adult's own
grants. **Alternative:** a birthday job that writes withdrawal rows for every guardian consent on the
crossing day. **Why:** Clarification Q3 + FR-013 require lapse-on-crossing, preserved-in-history,
never-overwritten, never-carried-forward. Deriving lapse (a guardian-acting entry is honored only while the
subject is still a minor) is fail-closed by construction and needs no job, no extra rows, and no
mutation of the immutable ledger. A re-grant by the now-adult is a fresh entry with `subjectId = self` and
*no* guardian in evidence, so it is structurally distinct from the lapsed guardian entries. (The optional
birthday *notification* to prompt re-consent is a follow-up, D-open.)

### D8 — Behavioural-ban category set is a configurable, raise-only floor refused unconditionally for minors
**Chosen:** a platform `MINOR_BANNED_CATEGORIES` floor —
`behavioural_tracking`, `profiling`, `automated_decisioning`, `advertising_personalization` — plus a
tenant policy `minorBannedCategoriesExtra` that may *add* keys but never remove a floor key; the resolver
refuses any purpose mapped to a banned category for a minor regardless of consent on record.
**Alternative:** treat the ban as just "no consent purpose exists", relying on the gate's deny-when-absent.
**Why:** Clarification Q4 + FR-006 require an *unconditional* refusal — even with a guardian grant on
record, a banned-category flow must be refused (SC-003). Deny-when-absent is insufficient because a
guardian could grant the purpose; the ban must short-circuit *before* consent is consulted. Modeling the
floor as code + a raise-only tenant extension mirrors D3's raise-only threshold and the constitution's
"added to but never reduced for minors".

### D9 — Reuse the 009 `SubjectDataRegistry` for DOB / links / guardian consents in export & erasure
**Chosen:** register a `MinorGuardianDataProvider` (export) and `MinorGuardianDataEraser` (erasure) into
the existing `SubjectDataRegistry` at module init (exactly as `ConsentModule.onModuleInit` registers the
account + consent providers). DOB is scrubbed via the profile eraser; `GuardianLink` rows are
soft-deleted/pseudonymized on erasure of either party; guardian consent entries stay in the append-only
ledger (preserved like every consent record). **Alternative:** a feature-specific export endpoint. **Why:**
FR-010/SC-007 require DOB, links, and guardian consents to ride the existing data-subject-rights path and
the consent/audit history to be preserved; the registry is the constitution-blessed fan-out
(`SubjectDataProvider`/`SubjectDataEraser`) and avoids inverting the 009 dependency.

### D10 — Guardian linkage is verified before any guardian consent is honored
**Chosen:** a `GuardianLink` (tenant-scoped, `(tenantId, guardianAccountId, minorAccountId)` unique) records
the relationship with a `verifiedAt`/`status`; a link is only `active` after the linking guardian passes
the same verified-contact challenge. The resolver never honors a guardian consent for an inactive or
absent link, and a guardian may only act on minors linked to them (`listMyWards` filters by
`guardianAccountId`). **Alternative:** infer the relationship from a shared email/registration step. **Why:**
FR-003/FR-011/SC-005 demand a recorded, verified relationship with zero cross-family action; an explicit
link row is the auditable source of truth and the join the resolver re-checks live (D6). One guardian → many
wards is the unique index allowing many minor rows per guardian.

### D11 — Adults-only gating reuses the derived minor status, no new feature flags
**Chosen:** `MinorStatusService.assertNotMinor(...)` (a 403 `MinorAccessDeniedError`) is the application-layer
check an adults-only feature calls / a `@AdultsOnly()` guard applies; it derives status via D2.
**Alternative:** a separate age-rating system per feature. **Why:** FR-008 only requires that a recognised
minor cannot reach an adults-only feature; reusing the single derived status keeps one age source. A rich
content-rating catalog is out of scope for this slice (deferred).

## Open follow-ups (carried, not blocking)
- Stronger guardian-identity tiers above the verified-contact floor (e.g. DigiLocker/government-ID) as a
  configurable `guardianAssuranceLevel` value, validated at the boundary with Zod (Art. XVIII) (D5).
- A birthday-crossing *notification* to prompt the now-adult to re-grant, and to inform guardians their
  consents lapsed — outbox event `MinorPromotedToAdult` consumed by notifications (D7).
- Async (worker) delivery of the guardian-contact challenge via BullMQ instead of inline send; today it
  reuses 009's inline-fulfilment posture (D5).
- A content age-rating catalog driving per-feature adults-only thresholds beyond the single binary
  minor/adult gate (D11).
- A guardian-facing dashboard surface (web/mobile) is built later with the consent UI (030/031); no UI in
  this slice.
