# Specification Quality Checklist: Attendance & Participation Tracking

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-06-13
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [x] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [x] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Items marked incomplete require spec updates before `/speckit-clarify` or `/speckit-plan`.

### Validation record (2026-06-13)

Validated the written spec against every checklist item; all pass. Evidence and rationale per item:

**Content Quality**

- *No implementation details*: The spec describes observable behavior only and pushes technology to "the plan." No FR or SC names a language, web framework, database, or API shape. The mechanism nouns that do appear inside FRs (CSV, PDF, QR code / verify link, hash-chained) are **output formats / verification affordances mandated by the feature-specific standing decision** ("Exports = CSV + server-rendered PDF"; "verifiable verifyToken (QR/verify link)"; "Attendance/certificate events flow through the 009 hash-chained recorder") — they are part of the *what* the customer receives, not a coding choice. Concrete source-record names (`MediaSession`/`ParticipantMediaState` 004, `LobbyArrival` 003, `BreakoutMembership` 007, `MeetingRequiredStep` 011, the feature-009 recorder/timeline) denote **which existing capability this feature derives from / emits through / fills the seam of**, per the orchestrator's build-order rule and the established 004–012 spec convention; they are recorded as owned/consumed seams, never as a directive on how to implement. Specific mechanism (idempotency keys, server-side rendering, Postgres, advisory locks) appears only inside Clarifications/Assumptions as deferred-to-plan notes.
- *User value & business needs*: The Overview frames every guarantee in customer terms (a seminar organizer proving attendance to an accreditation body, a fitness coach taking a roll, a tutor reporting monthly attendance, a therapy practice logging a no-show; "an accurate, defensible record … and a certificate nobody can forge"); each user story states "Why this priority" in value/compliance terms.
- *Non-technical stakeholders*: Prose is evidence/attendance-oriented; the Given/When/Then scenarios are behavioral (segment-sum excludes the offline gap, present only at/above the threshold, host overrides are audited, certificates verify genuine/forged/revoked, exports are audited artifacts), comprehensible without engineering knowledge.
- *All mandatory sections completed*: User Scenarios & Testing, Requirements (Functional + Key Entities), Success Criteria, plus Clarifications and Assumptions are present and filled (no template placeholders remain — verified by search).

**Requirement Completeness**

- *No [NEEDS CLARIFICATION] markers*: A search of the spec finds none. All four clarify-focus items are resolved — duration accounting across reconnects/breakouts (C1), completion-rule configurability with host override (C2), certificate template/branding + verification mechanism (C3), PDF/CSV export format + auditability (C4) — with C5–C8 covering the attendance-ownership + 011-seam boundary, the 009 audit/timeline emission, guest attendees + participant self-view, and retention + the analytics (018) boundary.
- *Requirements testable & unambiguous*: Each of FR-001…FR-035 states a single MUST with an observable outcome — derive-and-reconcile, segment-sum duration excluding gaps, reconnect-as-one-attendee, breakout time counted, segment normalization, boundary times vs credited total, late/early flags, no-show=absent, completion-rule config, server-side inclusive-threshold "present", reproducible verdict (no client claim), safe default when unset, well-defined effective length, host override with full attribution, derived-default, denial of non-host/cross-tenant override, override preserved across re-derivation, non-content explainable score, filterable report, server-produced CSV+PDF, audited export incl. valid-empty, issue-only-to-qualifiers, idempotent-no-duplicate, verifiable details+token, verify valid/not-valid/revoked with data-minimization + unauthenticated path, revocation attributed+audited+issuance-persists, 011 real-verdict satisfaction, 011-not-reshaped + gate-not-weakened + proven-by-test, emit-through-009-hash-chained, timeline placement, payload-scrub, server-authoritative idempotency convergence, tenant/role scoping, legal-hold-aware retention seam, WCAG/i18n — each phrased to pass/fail a test.
- *Success criteria measurable*: SC-001…SC-016 use 100%/zero/"verified by <named test>" framing (e.g., "credited total equals the sum of present segments … never first-join-to-last-leave in 100% of cases", "re-running issuance creates zero duplicates", "100% of override attempts by a non-host/auditor/cross-tenant/cross-session actor are denied", "concurrent finalize/issue/export converge with zero double-issuances"); none depends on an internal implementation metric (no latency/TPS/cache figures).
- *Success criteria technology-agnostic*: SCs describe user/compliance-observable outcomes (duration reconciles, present honors the threshold, no-shows distinct, override correct/attributed/audited, reports/exports faithful+scoped+audited, certificates qualifier-only+idempotent+verifiable, revocation invalidates, 011 flows through the real engine, events tamper-evident on the timeline, idempotent convergence, zero cross-org exposure, retention safe-by-default, a11y/i18n). The unavoidable format/affordance nouns (CSV, PDF, QR/verify link, hash-chained) restate the standing-decision deliverable contract, not a tool choice.
- *All acceptance scenarios defined*: All eight user stories have Given/When/Then scenarios (6 each) plus an Independent Test.
- *Edge cases identified*: A dedicated Edge Cases list covers drop-and-reconnect gap exclusion, breakout time counted, overlap/contiguity normalization, exact-threshold (inclusive), no-rule safe default, atypical effective length, override-then-re-derivation preservation, override by non-host/auditor/cross-tenant/cross-session, repeated issuance (idempotent), issuance after a qualifying change, unknown/forged token, revoked-certificate verify, guest certified, empty-range export, concurrent finalize/issue/export convergence, post-finalization source-record correction (phantom reconciliation), partial upstream records (presence-without-lobby), auditor write on every surface, and cross-tenant on every surface.
- *Scope clearly bounded*: Scope and Out of Scope enumerate inclusions and exclusions (media presence capture 004; lobby/admission 003; breakout segmentation 007; audit chain/timeline mechanics 009; template declaration/gating 011; analytics dashboards 018; consent capture 012; notification delivery 016; retention-value/legal-hold admin 014; self-serve certificate-template designer and cryptographic notarization/anchoring — V2/owned-elsewhere) with the owning feature named for each, and the attendance-ownership + 011-seam-fulfilment boundary made explicit.
- *Dependencies & assumptions identified*: The Assumptions section lists every consumed/owned seam (attendance owned + derived from 003/004/007; segment-sum-not-wall-clock; server-side evaluation with 011/org rule value; host-override-as-human-check; idempotent verifiable certificates; server-produced audited exports; emit-through-009-recorder/timeline as one audit store; 001 identity/roles/guests/tenancy; educator-is-an-existing-role; 011 seam filled without reshaping; non-content explainable score; retention seam to 014 + analytics to 018; delivery to 016; server-authoritative idempotency; residency; vertical-invariance; a11y/i18n) and a consolidated "Deferred dependencies (for the plan)" paragraph for plan.md.

**Feature Readiness**

- *FRs have clear acceptance criteria*: Each FR group maps to a user story whose Given/When/Then scenarios exercise it (FR-001…FR-008 ↔ US1; FR-009…FR-013 ↔ US2; FR-014…FR-017 ↔ US3; FR-018 ↔ US1/US4 score; FR-019…FR-021 ↔ US4; FR-022…FR-024 ↔ US5; FR-025…FR-026 ↔ US6; FR-027…FR-028 ↔ US8; FR-029…FR-031 ↔ US7; FR-032…FR-035 ↔ idempotency/tenancy/retention/a11y across stories), and to one or more SCs.
- *User scenarios cover primary flows*: Derived segment-sum attendance, server-evaluated "present", host-verified override, report + audited CSV/PDF export, idempotent verifiable certificate issuance, certificate verification + revocation, tamper-evident audit + timeline, and 011 required-step seam fulfilment — the full MVP→V1 surface; self-serve certificate designer and crypto-notarization explicitly deferred (V2).
- *Meets measurable outcomes*: Every story's outcome is restated as at least one SC (US1↔SC-001/002/003/005; US2↔SC-004; US3↔SC-006; US4↔SC-007; US5↔SC-008; US6↔SC-009/010; US7↔SC-012; US8↔SC-011; plus SC-013 idempotency, SC-014 tenancy, SC-015 retention, SC-016 a11y/i18n).
- *No implementation leak*: Re-checked FRs/SCs/Key Entities — behavior only; format/affordance nouns confined to the standing-decision deliverable contract (CSV/PDF/QR-verify-link/hash-chained), and source-record/seam names confined to ownership/derivation/seam statements (the 004–012 precedent), with all coding mechanism deferred to Clarifications/Assumptions plan notes.
