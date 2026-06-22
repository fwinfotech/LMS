# Specification Quality Checklist: Admin Console — Org Settings, Retention & Diagnostics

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

- *No implementation details*: FRs and SCs describe observable behavior only and push technology to "the plan." The mechanism nouns that do appear — the five retention **port** names (`RetentionPolicyPort`, `RecordingRetentionPolicyPort`, `FileRetentionPolicyPort`, `AttendanceRetentionPort`, `AuditRetentionPort`), the `legalHold`/`retainUntil`/`retain` seam fields, the `AuditPort`, and the `org:settings:update`/`audit:read`-style permission/role names — denote **which capability this feature owns/fills and which seam stays unchanged** per the orchestrator's build-order rule (this feature replaces the safe-default bindings of seams that already exist in the codebase). They are recorded as owned/consumed **seams**, the established convention in the 008/009/013 specs, not as a language/framework/API-shape choice. No FR or SC names a programming language, web framework, database product, or HTTP route shape. Concrete tech (React/Vite admin app, Prisma, NestJS module, Pino, MSW) appears **only** in the Assumptions' contract-first/observability notes as deferred-to-plan seam mechanics, never inside an FR or SC as a requirement on *how* to code.
- *User value & business needs*: The Overview frames every guarantee in customer terms ("set my practice's safe defaults once, see everything happening across my organization, prove we are configured correctly, and let support help me without ever seeing my clients' private content"); each user story states "Why this priority" in operational/compliance-value terms (e.g., the data-minimization spine, the legal counterpart to retention, the separation-of-duties guarantee).
- *Non-technical stakeholders*: Prose is management/compliance-oriented; the Given/When/Then scenarios are behavioral (a new meeting inherits the org default, a template overrides it, support sees the timeline but not the bodies, a hold suppresses deletion, a check flips to needs-attention) and comprehensible without engineering knowledge.
- *All mandatory sections completed*: User Scenarios & Testing, Requirements (Functional + Key Entities), Success Criteria, plus Clarifications and Assumptions are present and filled. A search confirms **no** template placeholders (`[FEATURE NAME]`, `[DATE]`, `$ARGUMENTS`, `[Entity 1]`, `[###`) and **no** TODO/TBD remain.

**Requirement Completeness**

- *No [NEEDS CLARIFICATION] markers*: A search of the spec finds none. All four `/speckit.clarify`-focus items are resolved — org-wide-default vs per-meeting precedence (C1), the support redaction boundary vs admin/auditor (C2), the health-score/compliance-readiness definitions/inputs/semantics (C3), and per-data-class retention granularity (C4) — with C5–C8 additionally resolving the composition-vs-rebuild + billing/branding seams, the audit-of-every-change/no-parallel-store boundary, the org-vs-platform scope + auditor-read-only rule, and the heatmaps-vs-analytics (018) line.
- *Requirements testable & unambiguous*: Each of FR-001…FR-032 states a single MUST with an observable outcome — set org defaults; inherit at resolution; deterministic per-meeting>template>org precedence; safe-by-default with recorded less-safe changes; vertical panels; non-retroactivity; own the per-class retention value; fill the existing seams without an interface change; shortest-defensible default (audit=retain); bounds-validate-and-reject; not own the sweeps; place/lift legal hold; expose `legalHold` via the existing seam; hold-wins-while-active; audit-log hold-aware; content-redacted read-only diagnostics; data-access-layer redaction + default-deny; baseline scrub; support-as-profile-not-role; composed dashboard; server-computed health score; server-computed checklist with pass/needs-attention; default-deny-on-compliant + audit-break reflected; remediation navigation; compose-not-rebuild; org-scope composed sections; billing/branding seams; audit every config change with no unaudited path; default-deny authorization + auditor-read-only; tenant isolation on every surface; deterministic concurrent edits; WCAG/i18n — each phrased to pass/fail a test.
- *Success criteria measurable*: SC-001…SC-015 use 100%/zero/"verified by <named test>" framing (e.g., "in 100% of cases a new meeting inherits the org default, a template overrides it, a per-meeting override wins over both," "100% of out-of-bounds retention values are rejected," "zero cross-organization exposure across every console surface," "every config-write attempt by a read-only Auditor is blocked and recorded"); none depends on an internal implementation metric (no latency/TPS/cache/score-weighting figures — the score's exact weighting is explicitly left to the plan while the inputs/semantics are fixed and testable).
- *Success criteria technology-agnostic*: SCs describe management/compliance-observable outcomes (defaults inherited with correct precedence; the owning feature's enforcement consumes the configured value through the unchanged seam; a hold suppresses deletion; support sees metadata not content; the dashboard reads only; the checklist is server-computed and default-deny; the console composes not duplicates; every change audited; auditor read-only; zero cross-org exposure; vertical-aware; accessible/i18n). The unavoidable seam nouns restate the build-order ownership contract (which seam this feature fills), not a tool choice.
- *All acceptance scenarios defined*: All seven user stories have Given/When/Then scenarios (5–6 each) plus an Independent Test.
- *Edge cases identified*: A dedicated Edge Cases list covers org-default non-retroactivity, the three-layer precedence conflict, out-of-bounds retention rejection, shortening-without-in-band-deletion (sweep is the authority), legal-hold-vs-retention precedence, legal-hold on the audit log, support viewing private content (redacted), support write/cross-tenant attempts, auditor config-change attempts anywhere, cross-organization attempts on every surface, billing/branding-before-015/017 seams, incomplete-signal checklist (default-deny on "compliant"), a detected audit-chain break surfacing in readiness, the no-unaudited-config-path guarantee, and concurrent admin edits.
- *Scope clearly bounded*: Scope and Out of Scope enumerate inclusions and exclusions (managed-feature mechanics stay with 001/002-003/008/009/010/011/012/013; the deletion sweeps stay with 006/008/010/013; billing 015 + branding 017 seamed; analytics/trends/heatmaps-as-trends 018; operational-logging internals; no seventh support role; no net-new authoring builders; no platform super-admin) with the owning feature named for each, and the composition-vs-ownership boundary made explicit.
- *Dependencies & assumptions identified*: The Assumptions section lists every consumed/owned seam (the owned org-settings + per-class retention value + legal-hold state; the five existing retention ports filled without an interface change; the per-meeting>template>org precedence over 002/011; support-as-009-profile; the 009 `AuditPort` as the single audit store; the health/checklist composing the 009 verification result + 012 consent + 001 MFA signals; shortest-defensible/audit-retain defaults; sweeps owned by the data-class features; org-vs-platform scope + auditor-read-only + cross-tenant-blocked; the existing admin app already containing the composed sections; analytics-is-018; vertical-aware-over-shared-model; residency; a11y/i18n; contract-first/generated-client) and a consolidated "Deferred dependencies (for the plan)" paragraph (billing 015, branding 017, audit-log retention automation) for plan.md.

**Feature Readiness**

- *FRs have clear acceptance criteria*: Each FR group maps to a user story whose Given/When/Then scenarios exercise it (FR-001…FR-006 org defaults/precedence ↔ US1; FR-007…FR-011 retention value ↔ US4; FR-012…FR-015 legal hold ↔ US5; FR-016…FR-019 diagnostics ↔ US3; FR-020…FR-024 dashboard/health/checklist ↔ US2/US6; FR-025…FR-027 composition/seams ↔ US7/US2; FR-028…FR-031 audit/tenancy/authorization/concurrency across stories; FR-032 a11y/i18n across surfaces), and to one or more SCs.
- *User scenarios cover primary flows*: Org-wide defaults + precedence (US1), the aggregated dashboard (US2), content-redacted support diagnostics (US3), per-data-class retention filling the seams (US4), legal-hold administration (US5), the server-computed health score + compliance checklist (US6), and the compose-not-rebuild + seam-billing/branding console (US7) — the full MVP→V1 surface; billing 015 + branding 017 + audit-log retention automation explicitly deferred/seamed.
- *Meets measurable outcomes*: Every story's outcome is restated as at least one SC (US1↔SC-001/002/003; US2↔SC-008; US3↔SC-007; US4↔SC-004/005; US5↔SC-006; US6↔SC-009; US7↔SC-010; plus SC-011 audit-completeness, SC-012 authorization/auditor-read-only, SC-013 tenancy, SC-014 vertical-aware, SC-015 a11y/i18n).
- *No implementation leak*: Re-checked FRs/SCs/Key Entities — behavior only; mechanism nouns confined to the build-order ownership contract (which seam this feature fills / which store it emits through) and to the contract-first/observability seam notes in Clarifications/Assumptions, consistent with the 008/009/013 precedent.
