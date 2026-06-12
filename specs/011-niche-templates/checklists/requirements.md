# Specification Quality Checklist: Niche Workflow Templates

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-06-12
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

### Validation record (2026-06-12)

Validated the written spec against every checklist item; all pass. Evidence and rationale per item:

**Content Quality**

- *No implementation details*: FRs and SCs describe **observable behavior** only and push technology to "the plan." The seam/port nouns that appear — `MeetingTemplatePort`/`NoTemplateAdapter` (002), `TemplateSharePolicyPort`/`HostOnlySharePolicyAdapter` (005), `TemplateChatPolicyPort`/`DefaultChatPolicyAdapter` (006), `RecordingTemplatePolicyPort`/`DefaultRecordingTemplatePolicyAdapter` (008), `ConsentGatePort`, the shared audit recorder, and the Meeting's `templateId`/`appliedTemplateConfig`/`requiredSteps` fields — denote **which capability this feature OWNS/REPLACES/CONSUMES** per the orchestrator's build-order rule (this feature *owns templates* and *replaces the four template-policy stubs that 002/005/006/008 left*), recorded as owned/provided/consumed seams exactly as the 004–010 specs did; they are not a language, web-framework, or API-shape choice. These are the **existing integration contracts** this feature must drop-in replace, so naming them asserts the integration contract, not an implementation. No FR or SC names a programming language, web framework, database, or API verb/shape; the structured-config / validated-on-write notion is expressed as behavior ("validated on write", "rejected with a localized reason") with the concrete validation mechanism deferred to the plan.
- *User value & business needs*: The Overview frames every guarantee in customer terms (a single "New therapy session" button that already has the waiting room on, intake required, consent before recording, files private — "the safe, compliant setup is the default path, not a checklist they might get wrong"); each user story states "Why this priority" in value/compliance terms (one-action setup, compliance teeth, niche-feel, the build-order obligation that makes templates *do anything*).
- *Non-technical stakeholders*: Prose is workflow/compliance-oriented; the Given/When/Then scenarios are behavioral (template applies all defaults in one action; recording blocked until consent; bypass refused and logged; therapy labels/prompts surface; clone-and-edit doesn't rewrite past meetings) and comprehensible without engineering knowledge.
- *All mandatory sections completed*: User Scenarios & Testing, Requirements (Functional + Key Entities), Success Criteria, plus Clarifications and Assumptions are present and filled (no template placeholders remain; the `[FEATURE NAME]`/`[DATE]`/`$ARGUMENTS` placeholders were all replaced).

**Requirement Completeness**

- *No [NEEDS CLARIFICATION] markers*: A search of the spec finds none. All four `/speckit.clarify` focus items are resolved — which single template ships MVP (C1: tele-therapy), template scope org-level vs. per-practitioner (C2: org-level; overrides V2), required-step bypass hard-block vs. warn-and-log (C3: hard-block + audit), and the exact per-vertical label/default/prompt delta (C4: i18n + config) — with C5–C8 covering the ownership boundary (owns templates; replaces the four 002/005/006/008 stubs; composition layer not new primitive), the consent/attendance/certificate/identity seams (012/013/engines, safe defaults), the select-vs-manage authorization split, and the non-retroactive snapshot semantics.
- *Requirements testable & unambiguous*: Each of FR-001…FR-026 states a single MUST with an observable outcome — org-scoped catalog, validated-on-write config that rejects malformed templates, the per-vertical bundled defaults (admission/recording/layout/share/chat/file-perm/reminder/consent) with a churn-free extensible schema, opaque template identity + explicit vertical, one-action application, creation-time snapshot that a later edit never rewrites, null/foreign `templateId` handling, audited selection, the four drop-in stub replacements (002/005/006/008) each via the *unchanged* interface with the no-template safe-default path and the consuming feature's invariants intact, declared required steps, hard-enforcement that blocks the dependent action, refuse-and-record on bypass, audited satisfaction/blocked-bypass, idempotent satisfaction, seam-independent enforcement, niche labels/defaults/prompts via i18n+config using the same surfaces, full i18n of vertical strings, Admin/Owner-only clone-edit with non-Admin denial, edit non-retroactivity, attribution + per-surface tenancy, and WCAG 2.2 AA + Hindi/regional i18n — each phrased to pass/fail a test.
- *Success criteria measurable*: SC-001…SC-014 use 100%/"verified by <named test>" framing (e.g., "all of the template's defaults are applied in a single action … no per-setting manual toggling", "a later edit/deletion of the template does not change any meeting already created", "an unsatisfied required step blocks its dependent action … a bypass attempt is refused — never silently skipped", each stub replacement "via the unchanged <Port> … in 100% of cases", "malformed template writes … rejected", "gated and recorded via the seam's safe default", "the config schema admits 2–3 more verticals and a V2 builder without migration churn"); none depends on an internal implementation metric (no latency/TPS/cache figures).
- *Success criteria technology-agnostic*: SCs describe compliance/user-observable outcomes (one-action setup, snapshot stability, required-step enforcement + audit, the four template-config-now-flows-through outcomes, validation, seam-independent enforcement, niche UX, clone-and-edit, zero cross-org exposure, tele-therapy end-to-end + churn-free extensibility). The unavoidable seam nouns (the four `*Port` interfaces, the shared audit recorder, the Meeting snapshot fields) restate the **owned/replaced/consumed seam contract** mandated by the build-order rule and the existing 002/005/006/008 code, not a tool choice.
- *All acceptance scenarios defined*: All five user stories have Given/When/Then scenarios (4–6 each) plus an Independent Test.
- *Edge cases identified*: A dedicated Edge Cases list covers seamed-capability completeness, required-step enforcement before its backing feature is bound, bypass refusal, edit-after-meetings-created non-retroactivity, delete/archive-while-meetings-scheduled, malformed config rejection, foreign-org `templateId` refusal, null/nonexistent `templateId` → plain defaults, record-by-default-ON-still-surfaces-indicator/consent, retention-default named-not-owned, host override vs. template default (and required ≠ default), idempotent duplicate satisfaction, cross-tenant on every surface, non-Admin manage denial, and the V2-not-built per-practitioner override.
- *Scope clearly bounded*: Scope and Out of Scope enumerate inclusions and exclusions (the underlying 001–010 capabilities stay with their features; audit envelope/chain with 009; consent capture with 012; attendance with 013; certificate/identity engines external; reminder delivery with 016; retention value/legal-hold with 014; plan-tier gating with 015; the visual builder and per-practitioner overrides V2; only tele-therapy ships fully for MVP, the other three verticals are V1 content) with the owning feature named for each, and the **ownership boundary** (owns templates; replaces the four template-policy stubs; composition layer over 001–010) made explicit.
- *Dependencies & assumptions identified*: The Assumptions section lists every consumed/owned/replaced seam (the four stub replacements; the Meeting snapshot fields owned by 002; audit-recorder emission; consent 012; attendance 013; certificate/identity engines; reminder 002/016; retention 014; plan-tier 015; identity/roles/tenancy 001; meeting lifecycle 002), the org-level/required-step/validation/non-retroactive/vertical-invariant/residency/a11y/idempotency assumptions, and a consolidated "Deferred dependencies (for the plan)" paragraph for plan.md.

**Feature Readiness**

- *FRs have clear acceptance criteria*: Each FR group maps to a user story whose Given/When/Then scenarios exercise it (FR-001…FR-004 catalog/config ↔ US1/US5; FR-005…FR-008 one-action application ↔ US1; FR-009…FR-013 the four stub replacements ↔ US4; FR-014…FR-019 required-step hard enforcement + audit ↔ US2; FR-020…FR-022 niche UX ↔ US3; FR-023…FR-026 clone/edit + authorization + tenancy + a11y ↔ US5 and across stories), and to one or more SCs.
- *User scenarios cover primary flows*: One-action application with full inheritance + snapshot (US1), hard-enforced un-skippable audited required steps (US2), niche-aware labels/defaults/prompts (US3), the four template-policy stubs now resolving real config (US4), and Admin clone-and-edit (US5) — the full MVP→V1 surface; the visual builder and per-practitioner overrides explicitly deferred to V2.
- *Meets measurable outcomes*: Every story's outcome is restated as at least one SC (US1↔SC-001/SC-002/SC-014; US2↔SC-003/SC-004/SC-010; US3↔SC-011; US4↔SC-005/SC-006/SC-007/SC-008; US5↔SC-012; plus SC-009 validation and SC-013 tenancy spanning all stories).
- *No implementation leak*: Re-checked FRs/SCs/Key Entities — behavior only; mechanism nouns confined to the owned/replaced/consumed seam contracts (mandated by the build-order rule and the existing 002/005/006/008/009/012 code) and to the plan/seam notes in Clarifications/Assumptions, consistent with the 004–010 precedent.
