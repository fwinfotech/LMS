# Specification Quality Checklist: Analytics & Reporting — Derived Usage Read-Models, Vertical Reports & Audited Export

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-06-14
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

### Validation record (2026-06-14)

Validated the written spec against every checklist item; all pass. Evidence and rationale per item:

**Content Quality**

- *No implementation details*: FRs and SCs describe observable behavior only and push technology to "the plan." The mechanism nouns that do appear — the source-model names (`AttendanceRecord`/`AttendanceSegment`/`Certificate`/`AttendanceExport` of 013, `AuditEvent`/`AuditPort` of 009, `Meeting`/`MeetingOccurrence`/`JoinLink`/`LobbyArrival` of 002/003, `MediaSession`/`ParticipantMediaState` of 004, `Recording` of 008, `ConsentRecord`/`ConsentPolicy` of 012, `Subscription`/`SeatGrant`/`Invoice` of 015) — denote **which existing signal each metric is derived from** so the reconciliation requirement is testable; they identify owned/consumed **sources**, the established convention in the 008/009/013/014 specs, not a language/framework/database product or an HTTP route shape. No FR or SC names a programming language, web framework, database product, or API shape. Concrete tech (Postgres materialized views, the React/Vite admin app, TanStack Query, a charting library, MSW, `FOR UPDATE SKIP LOCKED`) appears **only** in the Assumptions' refresh-mechanism and contract-first/observability notes as deferred-to-plan seam mechanics, never inside an FR or SC as a requirement on *how* to code. "Read-model" / "materialized-view-style" denote the **derived-not-hot-table** behavior (a constitutional Article X requirement), recorded as a behavior, with the exact mechanism left to the plan.
- *User value & business needs*: The Overview frames every guarantee in customer terms ("how is my organization being used, who is active, which rooms are busy, how many clients no-show, are sessions completing, and what is the business getting for its money?"); each user story states "Why this priority" in operational/business-value terms (the admin runs the practice, the practitioner understands their own caseload, the owner sees revenue for the budget, privacy prevents re-identifying a client).
- *Non-technical stakeholders*: Prose is management/compliance-oriented; the Given/When/Then scenarios are behavioral (an admin sees room usage over a range, a practitioner sees only their own clients, a non-billing role cannot see revenue, a too-small cohort is suppressed, an export is audited) and comprehensible without engineering knowledge.
- *All mandatory sections completed*: User Scenarios & Testing, Requirements (Functional + Key Entities), Success Criteria, plus Clarifications and Assumptions are present and filled. A search confirms **no** template placeholders (`[FEATURE NAME]`, `[DATE]`, `$ARGUMENTS`, `[Entity 1]`, `[###`) and **no** TODO/TBD remain.

**Requirement Completeness**

- *No [NEEDS CLARIFICATION] markers*: A search of the spec finds none. All four `/speckit.clarify`-focus items are resolved — real-time-vs-batch + storage approach (C1), exact metric definitions for no-show/active-seat/completion (C2), role-scoped visibility per report (C3), and small-cohort suppression / no-re-identification (C4) — with C5–C7 additionally resolving the analytics-vs-014/015 ownership boundary, the export-format/audit-of-export contents, and the predictive-is-V2 scope line.
- *Requirements testable & unambiguous*: Each of FR-001…FR-024 states a single MUST with an observable outcome — derive from existing signals without capturing/reshaping; compute the precisely-defined core metric set; reconcile with source records; hold metrics only / no content at the query layer; read from derived models not hot tables; date-range filter day-bucketed in org tz; vertical report sets over a shared model; practitioner own-scope; org compliance summary as a read-only roll-up; revenue billing-derived + billing-gated; suppress small cohorts; server-side / never-serialized / default-deny suppression; non-reconstructable-by-differencing; defined threshold with one boundary behavior; export the same content-free/suppression-applied aggregates; audit every export; scope the export; server-decided idempotent refresh; bounded documented freshness; recoverable missed refresh; tenant isolation; role-scoped default-deny visibility; visibility as rules on existing roles not a new role; WCAG/i18n with chart data-table alternatives — each phrased to pass/fail a test.
- *Success criteria measurable*: SC-001…SC-012 use 100%/zero/"verified by <named test>" framing (e.g., "each core metric reconciles with the source-record value for the same scope/range," "an aggregate below the privacy threshold is suppressed and never present in the payload," "a non-billing role cannot see the revenue figures," "every export writes a corresponding audit event with no unaudited path," "zero cross-organization exposure across every analytics surface"); none depends on an internal implementation metric (no latency/TPS/cache figures — the refresh interval and the suppression threshold value are explicitly left to the plan while the inputs/semantics are fixed and testable).
- *Success criteria technology-agnostic*: SCs describe management/compliance-observable outcomes (metrics reconcile with source records; ranges recompute; vertical sets are vertical-aware over a shared model; practitioner own-scope enforced; revenue billing-gated; no content exposed; small cohorts suppressed and non-reconstructable; exports audited and scope-respecting; refresh server-authoritative/idempotent/bounded-freshness; zero cross-org exposure; auditor read-only; accessible/i18n). The unavoidable source-model nouns restate the reconciliation contract (which existing signal a metric derives from), not a tool choice.
- *All acceptance scenarios defined*: All seven user stories have Given/When/Then scenarios (5–6 each) plus an Independent Test.
- *Edge cases identified*: A dedicated Edge Cases list covers the empty/no-activity range, the timezone/DST-boundary range, metric reconciliation vs. re-derived source records, the practitioner own-scope crafted bypass, the non-billing revenue request, the cohort exactly at the suppression threshold, the suppression differencing attack, the no-content-ever-selected guarantee, the stale-read-model-during-missed-refresh freshness indicator, idempotent re-run / partial-failure, the auditor read-only/export case, cross-organization attempts on every surface, the export of a suppressed/empty report, and the vertical-change presentation-only behavior.
- *Scope clearly bounded*: Scope and Out of Scope enumerate inclusions and exclusions (event capture stays with 013/009/002/003/004/008/012/015; predictive = V2; the 014 compliance-readiness checklist/health score and the 014 admin-console current-posture dashboard stay with 014; billing mechanics stay with 015; no data warehouse / external BI pipeline; no real-time/live dashboards; no content exposure; no seventh role) with the owning feature named for each, and the derived-not-authoritative boundary made explicit.
- *Dependencies & assumptions identified*: The Assumptions section lists every consumed/owned signal (the owned read-models + metric/report definitions + suppression + audited export + refresh; the consumed source signals owned by 002/003/004/008/009/012/013/014/015; the 009 `AuditPort` as the single audit store; reconciliation; the org-tz date bucketing; the role-scoped visibility over the fixed six-role model; the vertical-set-over-shared-model with tele-therapy MVP; analytics complement-not-duplicate 014/015; the plan-owned refresh interval and suppression threshold; predictive V2; residency; a11y/i18n; contract-first/generated-client/MSW) and a consolidated "Deferred dependencies (for the plan)" paragraph (predictive V2; no new upstream seam because all consumed signals are already built lower-numbered; the export audit uses the existing 009 `AuditPort`) for plan.md.

**Feature Readiness**

- *FRs have clear acceptance criteria*: Each FR group maps to a user story whose Given/When/Then scenarios exercise it (FR-001…FR-005 derived read-models/core metrics/reconciliation/no-content/read-from-models ↔ US1/US7; FR-006…FR-007 range filter + vertical sets ↔ US1/US5; FR-008 practitioner own-scope ↔ US2; FR-009 compliance summary ↔ US1/compliance-summary scope; FR-010 revenue billing-gated ↔ US3; FR-011…FR-014 suppression ↔ US6; FR-015…FR-017 export + audit + scope ↔ US4; FR-018…FR-020 refresh/freshness/recovery ↔ US7; FR-021…FR-023 tenancy/role-scope/no-new-role across stories; FR-024 a11y/i18n across surfaces), and to one or more SCs.
- *User scenarios cover primary flows*: Org-wide usage analytics (US1), practitioner own-scope productivity (US2), revenue-per-active-seat billing-gated (US3), date-range filter + audited export (US4), vertical-specific report sets (US5), small-cohort suppression (US6), and server-authoritative idempotent refresh with bounded freshness (US7) — the full MVP→V1 surface; predictive analytics explicitly deferred to V2.
- *Meets measurable outcomes*: Every story's outcome is restated as at least one SC (US1↔SC-001/002/006/010/012; US2↔SC-004; US3↔SC-005; US4↔SC-002/008; US5↔SC-003; US6↔SC-007; US7↔SC-009; plus SC-011 role-scoped/auditor-read-only and SC-010 tenancy across stories).
- *No implementation leak*: Re-checked FRs/SCs/Key Entities — behavior only; mechanism nouns confined to the reconciliation contract (which existing signal a metric derives from / which store the export emits through) and to the refresh-mechanism + contract-first/observability seam notes in Clarifications/Assumptions, consistent with the 008/009/013/014 precedent.
