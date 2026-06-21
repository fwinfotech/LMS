# Specification Quality Checklist: Billing & Subscriptions — Plans, Seats, Trials, Invoices & Entitlements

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

- *No implementation details*: FRs and SCs describe observable behavior only and push technology to "the plan." The mechanism nouns that do appear — the four plan-limit **port** names (`PlanLimitsPort`, `RoomCapacityPort`, `MediaCapacityPort`, `FilePlanLimitsPort`), their `UnlimitedPlanLimitsAdapter`/`null`/"no tighter limit" defaults, the `PaymentProcessorPort`, the `AuditPort`, and the Owner/finance-capable/Auditor role names — denote **which capability this feature owns/fills and which seam stays unchanged** per the orchestrator's build-order rule (this feature replaces the safe-permissive default bindings of seams that already exist in the codebase). They are recorded as owned/consumed **seams**, the established convention in the 008/009/013/014 specs, not as a language/framework/API-shape choice. No FR or SC names a programming language, web framework, database product, or HTTP route shape. Concrete tech (React/Vite SPA, Prisma, NestJS module, Pino, MSW, the scheduler's `FOR UPDATE SKIP LOCKED`) appears **only** in the Assumptions' contract-first/observability/scheduling notes as deferred-to-plan seam mechanics, never inside an FR or SC as a requirement on *how* to code. Razorpay is named only as the standing-decision processor behind a port (an adapter choice, test/mock mode), consistent with the 004 SFU / 008 storage precedent of naming the chosen external service behind a port.
- *User value & business needs*: The Overview frames every guarantee in customer terms ("choose and change my plan and seats myself, see my invoices, never get blocked by surprise limits I didn't buy, and never be charged in a way I can't audit"); each user story states "Why this priority" in commercial/operational value terms (self-serve growth without support, enforcement of what's paid for, correct trial conversion as a revenue/trust guarantee, finance records, webhook correctness, add-on differentiation, a complete console).
- *Non-technical stakeholders*: Prose is commercial/compliance-oriented; the Given/When/Then scenarios are behavioral (an Owner changes a plan and entitlements update, a feature enforces the plan limit, a trial converts or lapses at its end, a duplicate webhook is not double-applied, an invoice is immutable) and comprehensible without engineering knowledge.
- *All mandatory sections completed*: User Scenarios & Testing, Requirements (Functional + Key Entities), Success Criteria, plus Clarifications and Assumptions are present and filled. A search confirms **no** template placeholders (`[FEATURE NAME]`, `[DATE]`, `$ARGUMENTS`, `[Entity 1]`, `[###`, `[Brief Title]`) and **no** TODO/TBD remain.

**Requirement Completeness**

- *No [NEEDS CLARIFICATION] markers*: A search of the spec finds none. All four `/speckit.clarify`-focus items are resolved — payment processor + GST/tax handling (C1), the entitlement model / feature-gate mapping (C2), the overage/usage-metering definition (C3, deferred to V2), and trial length/conversion + dunning policy (C4) — with C5–C8 additionally resolving the commercial-authorization boundary, webhook trust/idempotency, the audit-of-every-change / no-parallel-store boundary, and the plan-limit-value-vs-enforcement split.
- *Requirements testable & unambiguous*: Each of FR-001…FR-031 states a single MUST with an observable outcome — define the plan/entitlement catalog; maintain a subscription with status/period; self-serve plan change updating entitlements; trial convert-or-lapse at end; server-authoritative + bucketed + monitored transitions; idempotent transitions; downgrade clamps forward (no retroactive destruction); self-serve seats; temporary/seasonal grants expiring server-side; seat-floor rejection vs. active members; add-on enable/disable extending/reverting entitlements; own the real plan-limit values bound to the four existing ports without interface change; safe-permissive numeric default pre-billing; enforcement stays with consuming features; expose entitlement resolution; deterministic status-driven resolution (grace/past-due/lapsed, default-deny on paid); processor behind a port in test/mock; no raw card data + redacted logs; validate-before-use + idempotent webhooks; stale-event consistency; apply + audit valid webhook; list/download invoices with GST/tax; immutable invoices; invoice-read gating; populate the 014 console seam without reshape; org-scoped + permission-gated console section; audit every billing change with no unaudited path; default-deny authorization + auditor read-only; tenant isolation on every surface; notification port with no-op default; WCAG/i18n — each phrased to pass/fail a test.
- *Success criteria measurable*: SC-001…SC-015 use 100%/zero/"verified by <named test>" framing (e.g., "in 100% of cases the configured plan value flows through each existing seam with the interface unchanged," "a duplicate/replayed webhook is not double-applied," "no stored/logged record contains a card number," "zero cross-organization billing exposure," "every billing-write attempt by a read-only Auditor is blocked and recorded"); none depends on an internal implementation metric (no latency/TPS/cache figures — the exact trial length / grace duration / tax computation is explicitly left to the plan/config while the behavior is fixed and testable).
- *Success criteria technology-agnostic*: SCs describe commercial/compliance-observable outcomes (entitlements update on plan/seat change; the consuming feature's limit decision uses the org value through the unchanged seam; premium gating correct + pre-billing safe; trials convert/lapse exactly once; webhooks validated + exactly-once; no card data; invoices immutable/downloadable; add-ons extend/revert; every change audited; auditor read-only; zero cross-org exposure; console seam filled; accessible/i18n). The unavoidable seam/port/processor nouns restate the build-order ownership contract (which seam this feature fills / which store it emits through / which adapter it stands behind), not a tool choice.
- *All acceptance scenarios defined*: All seven user stories have Given/When/Then scenarios (5 each) plus an Independent Test.
- *Edge cases identified*: A dedicated Edge Cases list covers seat reduction below active members, downgrade-below-current-usage (clamp forward, no retroactive destruction), past-due entitlement resolution (grace then default-deny), no-plan-configured pre-billing default, temporary-grant expiry, trial-with-vs-without-payment, duplicate/replayed/out-of-order webhooks, malformed/untrusted payload rejection, currency/GST presentation + simplified computation, owner-only writes / host+auditor blocked, cross-organization billing attempts, the no-unaudited-path guarantee with "system" actor, no-card-data + redacted logs, and a missed transition tick as a P0 incident.
- *Scope clearly bounded*: Scope and Out of Scope enumerate inclusions and exclusions (the gated features' mechanics stay with 002/003/004/010 and they enforce; the audit backbone is 009; notification/dunning delivery is 016 (seamed via a no-op notification port); revenue analytics is 018; live payment processing deferred (test/mock only); usage-metering/overage/reseller is V2; a full multi-jurisdiction tax engine out; identity/roles/membership/tenancy from 001; the console shell/org-defaults/retention from 014) with the owning feature named for each, and the ownership-vs-fill boundary made explicit.
- *Dependencies & assumptions identified*: The Assumptions section lists every consumed/owned seam (the owned commercial state + plan-limit values + entitlement resolution; the four existing plan-limit ports filled without an interface change; Razorpay-behind-a-port test/mock + no card data; validated/idempotent webhooks; server-authoritative/idempotent/monitored transitions; finance authority as an existing 001 role; the 009 `AuditPort` as the single audit store; enforcement stays with the consuming features; seat-vs-membership relation; entitlement-as-single-gate with default-deny + safe-permissive numeric default; metering-is-V2; GST simplification; org-vs-platform scope + auditor-read-only + cross-tenant-blocked; the 014 console seam filled-not-reshaped; vertical plans over a shared model; residency; a11y/i18n; contract-first/generated-client) and a consolidated "Deferred dependencies (for the plan)" paragraph (notification delivery 016 via a no-op port, analytics 018, V2 metering) for plan.md.

**Feature Readiness**

- *FRs have clear acceptance criteria*: Each FR group maps to a user story whose Given/When/Then scenarios exercise it (FR-001…FR-007 plans/subscription/trials/period ↔ US1/US3; FR-008…FR-011 seats/add-ons ↔ US1/US6; FR-012…FR-016 plan-limit values + entitlement resolution ↔ US2; FR-017…FR-021 processor/webhooks ↔ US5; FR-022…FR-024 invoices ↔ US4; FR-025…FR-026 console seam ↔ US7; FR-027…FR-030 audit/authorization/tenancy/notification-seam across stories; FR-031 a11y/i18n across surfaces), and to one or more SCs.
- *User scenarios cover primary flows*: Self-serve plan + seats (US1), plan-limit enforcement via entitlements filling the seams (US2), trial convert/lapse (US3), invoice list/download (US4), validated + idempotent webhooks (US5), add-ons + quoting (US6), and the populated console billing section (US7) — the full MVP→V1 surface; usage-metering/overage/reseller (V2), notification delivery (016), and revenue analytics (018) explicitly deferred/seamed.
- *Meets measurable outcomes*: Every story's outcome is restated as at least one SC (US1↔SC-001; US2↔SC-002/003; US3↔SC-004/005; US4↔SC-008; US5↔SC-006/007; US6↔SC-009; US7↔SC-014; plus SC-010 audit-completeness, SC-011 authorization/auditor-read-only, SC-012 tenancy, SC-013 seat-floor, SC-015 a11y/i18n).
- *No implementation leak*: Re-checked FRs/SCs/Key Entities — behavior only; mechanism nouns confined to the build-order ownership contract (which seam this feature fills / which store it emits through / which adapter the processor stands behind) and to the contract-first/observability/scheduling seam notes in Clarifications/Assumptions, consistent with the 004/008/009/013/014 precedent.
