# Requirements Quality Checklist: Dashboards & Reporting

**Purpose**: Unit-test the REQUIREMENTS for 049-dashboards-reporting — are they complete, clear, consistent, measurable, and do they cover every scenario/edge case — so the spec is implementation-ready before any code is written (this feature is PLANNED, not built).
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

**Note**: This checklist evaluates the quality of the requirements themselves, NOT the eventual implementation. Items marked `[x]` are already satisfied by the spec; items left `[ ]` surface a genuine gap, ambiguity, or conflict to resolve before build.

## Requirement Completeness

- [x] CHK001 Are requirements defined for the full dashboard lifecycle (create, rename, delete, reload-persistence)? [Completeness, Spec FR-001/FR-002/FR-004]
- [x] CHK002 Are requirements defined for every widget kind the feature claims to support (saved-view, forecast, cycle-time, CPM, board)? [Completeness, Spec FR-006]
- [x] CHK003 Are export requirements defined for both scopes (single widget and whole dashboard) and both formats (CSV, PDF)? [Completeness, Spec FR-012/FR-013]
- [x] CHK004 Are requirements defined for graceful degradation when a widget's backing source is missing/unavailable? [Completeness, Spec FR-024]
- [x] CHK005 Is the empty-dashboard first-run state specified as a requirement rather than left to implementation? [Completeness, Spec FR-026]
- [ ] CHK006 Are requirements defined for listing/discovering dashboards (e.g., a dashboards index), and is workspace-scoping of that list specified? [Gap] — FR-018 scopes "reads" generically but no FR names a list operation, though tasks T012/SC-005 reference list/get.
- [ ] CHK007 Is a requirement defined for the configurable export size cap's default value and the unit (rows for CSV, elements/pages for PDF)? [Gap, Spec FR-017] — FR-017 says "configurable upper bound" but leaves the default and who configures it unspecified (plan suggests "e.g. 50k rows / 100 widgets" but spec does not commit).
- [ ] CHK008 Are requirements defined for the maximum number of widgets a single dashboard may hold? [Gap] — plan.md states "~50 widgets" but no FR/SC bounds it in the spec.
- [x] CHK009 Are requirements defined for what happens to referenced Saved Views/analytics on dashboard or widget deletion (must NOT be deleted)? [Completeness, Spec FR-002/Acceptance US1#3]
- [ ] CHK010 Is a requirement defined for how a default-selection/filter persisted on a dashboard interacts with a viewer's live selection on load? [Gap, Spec §Key Entities "Dashboard"] — the entity lists "optional default-selection/filter" and Assumptions mention it, but no FR governs precedence/merge behavior.
- [ ] CHK011 Are requirements defined for the behavior when epic 045 (Saved Views) or epic 048 (analytics) are NOT yet shipped, given both are stated dependencies? [Gap, Spec §Assumptions] — Assumptions say widgets are "stubbed against that contract," but no FR/SC specifies the stub's observable behavior.

## Requirement Clarity

- [x] CHK012 Is "cross-widget filtering" defined precisely enough to test (selection in one widget re-scopes compatible widgets; incompatible widgets render unfiltered with an indicator)? [Clarity, Spec FR-008/FR-009]
- [x] CHK013 Is "correctly escaped" CSV given a concrete, verifiable definition (round-trips to original for comma/quote/newline values)? [Clarity, Spec FR-014/SC-003]
- [ ] CHK014 Is "compatible widget" / a selection "applies" defined by an explicit rule (which selection dimensions a widget can honor), or left to interpretation? [Ambiguity, Spec FR-009] — "widgets that can be scoped by the active selection's dimension" is the only criterion; the dimension-to-widget compatibility matrix is undefined.
- [ ] CHK015 Is "visually mirrors the on-screen layout" for PDF quantified beyond title/content/scope/timestamp (e.g., grid position fidelity, chart vs. table rendering)? [Ambiguity, Spec FR-016/US4] — FR-016 lists required contents but "visual layout of all widgets" is not pinned to a measurable fidelity bar.
- [x] CHK016 Is "machine-readable error" given a concrete contract ({ data, meta } envelope + error codes, never 500 on bad input)? [Clarity, Spec FR-025/FR-017]
- [ ] CHK017 Is "the stated bound" for export completion time actually stated as a number? [Ambiguity, Spec FR-017/SC-008] — both say "within the stated bound"/"under the stated bound" without giving the bound; plan also leaves it open.
- [ ] CHK018 Is "clearly-noticed truncation" defined precisely enough to distinguish it from an error path (what the truncation notice contains, where it surfaces)? [Ambiguity, Spec FR-017/SC-008] — the spec offers truncation as an alternative to an error but does not specify its observable form.
- [x] CHK019 Is the persisted layout contract specified concretely (per-widget x/y/w/h on a fixed-column grid) so persistence/reload is testable? [Clarity, Spec FR-005/§Assumptions "fixed-column grid"]
- [ ] CHK020 Is "indicates it is filtered" / "not applicable" hint specified as a defined state rather than vague UX language? [Ambiguity, Spec FR-009/Acceptance US2#1/US2#4] — required behavior is clear but the indicator's content/contract is unspecified.

## Requirement Consistency

- [x] CHK021 Is the "Dashboard is a node" decision consistently applied across requirements and entities (isolation, RBAC, audit, sharing all inherited)? [Consistency, Spec FR-001/§Key Entities/§Assumptions]
- [x] CHK022 Do the widget-reference requirements consistently forbid copying a view's query into the widget (edge reference only)? [Consistency, Spec FR-003/§Key Entities "Widget"]
- [x] CHK023 Is the scope boundary (NOT GDPR/DSAR export, NOT usage/billing dashboards, NOT building 045/048 math) stated consistently across requirements, success criteria, and assumptions? [Consistency, Spec FR-015/SC-004/§Assumptions "Scope boundary"]
- [ ] CHK024 Is the analytics surface ownership consistent between spec and plan? [Conflict] — spec FR-006/FR-007 imply all four analytics back widgets uniformly, while plan.md restricts 049 to ADDING only CPM + board (forecast/cycle-time come from 048's existing route); the spec does not state this split, risking inconsistent expectations.
- [x] CHK025 Are the audit-on-every-mutation requirement and the "exactly one audit entry" success criterion consistent (no double-counting, no omission)? [Consistency, Spec FR-022/SC-006]
- [x] CHK026 Are clone idempotency requirements consistent between functional requirement and success criterion (retried clone → exactly one dashboard)? [Consistency, Spec FR-021/SC-006]
- [ ] CHK027 Is the term for what a widget binds to consistent ("named backend analytic descriptor" vs "named analytic" vs "analytic descriptor")? [Ambiguity, Spec FR-003/§Key Entities] — minor wording drift; confirm it denotes a single defined concept.

## Acceptance Criteria Quality

- [x] CHK028 Are the acceptance scenarios written in testable Given/When/Then form with observable outcomes? [Acceptance Criteria, Spec §User Stories 1-5]
- [x] CHK029 Is each success criterion measurable (counts, percentages, or pass/fail invariants) rather than aspirational? [Acceptance Criteria, Spec SC-001..SC-009]
- [x] CHK030 Does a success criterion bound the cross-filter latency with a concrete number and dataset size (≤1 s on 10,000 nodes)? [Acceptance Criteria, Spec SC-002]
- [ ] CHK031 Is the SC-009 "without external help" / "reachable in the UI" outcome measurable, or is it a subjective usability claim? [Ambiguity, Spec SC-009] — the evidence ("empty state and add-widget flow reachable") is checkable but "without external help" is not independently measurable.
- [x] CHK032 Do success criteria cover the named safety invariants (workspace+share isolation, selection-prune, CSV round-trip, export cap)? [Acceptance Criteria, Spec SC-005/SC-003/SC-008/§Assumptions "Safety invariant"]

## Scenario Coverage

- [x] CHK033 Is the primary MVP flow (build → add widgets → arrange → save → reload identically) covered by requirements and acceptance scenarios? [Coverage, Spec US1/FR-004/FR-005/SC-001]
- [x] CHK034 Is the cross-filter clear/restore path covered (clearing selection reverts every widget to full scope)? [Coverage, Spec FR-010/Acceptance US2#2]
- [x] CHK035 Is the share-and-clone path covered for both read-only sharing (no viewer mutation) and independent cloning? [Coverage, Spec US5/FR-020/FR-021/Acceptance US5#1/US5#3]
- [x] CHK036 Is export-under-active-filter covered so exports reflect the filtered scope, not the full dataset? [Coverage, Spec FR-012/Acceptance US3#4/US4#2]
- [ ] CHK037 Are requirements defined for re-ordering widgets independent of move/resize (the entities mention an "ordered widget list")? [Gap, Spec §Key Entities "Dashboard"] — ordering is modeled but no FR/scenario covers reordering as a distinct operation (tasks T007 tests "reorder").

## Edge Case Coverage

- [x] CHK038 Is the Saved-View-deleted-out-from-under-a-widget edge case specified with a defined outcome (placeholder, dashboard still loads, removable)? [Edge Case, Spec §Edge Cases/FR-024]
- [x] CHK039 Is the empty-analytic-result case specified (no-data state + header-only CSV)? [Edge Case, Spec §Edge Cases/Acceptance, FR-014]
- [x] CHK040 Is concurrent layout/title editing specified with a deterministic convergence rule and exactly-one Conflict Card (Constitution IV)? [Edge Case, Spec FR-023/§Edge Cases "concurrent layout edits"]
- [x] CHK041 Is the selection-dimension-mismatch case specified (widget renders unfiltered with a "not applicable" hint, no error)? [Edge Case, Spec FR-009/§Edge Cases]
- [x] CHK042 Is the oversized-export case specified (machine-readable error or truncation, never hang/500)? [Edge Case, Spec FR-017/§Edge Cases/SC-008]
- [x] CHK043 Is the cross-workspace-reference attempt (widget/selection pointing at another workspace's node) specified as rejected? [Edge Case, Spec FR-018/§Edge Cases]
- [x] CHK044 Is permission-downgrade-after-share specified (results re-scoped on next load, now-forbidden nodes drop out)? [Edge Case, Spec FR-020/§Edge Cases]
- [x] CHK045 Is stale/deleted-node selection pruning specified so no widget references a deleted node? [Edge Case, Spec FR-011/§Edge Cases/Acceptance US2#3]
- [ ] CHK046 Is concurrent add/remove of the SAME widget (two members adding/removing simultaneously) specified, or only layout/title concurrency? [Gap, Spec FR-023] — FR-023 and the edge case cover "layout/title"; concurrent widget set-membership edits (add-wins/observed-remove) are not explicitly required.
- [ ] CHK047 Is an export-while-source-is-mid-mutation / consistency-of-snapshot requirement defined (does an export reflect a stable point-in-time)? [Gap] — no FR addresses concurrency between an in-flight export and a concurrent edit/delete of referenced nodes.

## Non-Functional Requirements

- [x] CHK048 Is workspace isolation stated as a requirement across every operation (read, write, widget resolution, selection resolution, export)? [NFR, Spec FR-018/SC-005, Constitution II]
- [x] CHK049 Is server-side authorization stated as the sole authority with client role limited to UI affordances? [NFR, Spec FR-019, Constitution III]
- [x] CHK050 Is the append-only audit requirement stated for all mutations, consistent with the append-only constitution principle? [NFR, Spec FR-022, Constitution V]
- [x] CHK051 Is idempotency required for the unsafe write in this feature (clone), with the exactly-one-effect outcome? [NFR, Spec FR-021/SC-006, Constitution VI]
- [x] CHK052 Is the { data, meta } envelope + machine-readable error code discipline (never 500 on bad input) stated as a requirement? [NFR, Spec FR-025/FR-017, Constitution IX]
- [x] CHK053 Is the shared-core / thin-shell requirement stated (dashboard + export logic in framework-agnostic packages, React/RN as thin presentation)? [NFR, Spec FR-027, Constitution X]
- [x] CHK054 Is the leak-proof share invariant (a shared dashboard never exposes nodes the viewer/sharer cannot see) stated as a requirement, not just an assumption? [NFR, Spec FR-020/SC-005, Constitution III]
- [ ] CHK055 Are observability requirements (structured logging with request ids, metrics) stated for the new dashboard/analytics/export routes? [Gap, Constitution "Observability is not optional"] — the spec defines no logging/metrics requirement for these new server surfaces.
- [ ] CHK056 Are rate-limiting/abuse-control requirements defined for the export endpoints (a potentially expensive, repeatable operation)? [Gap, Constitution "Unsafe and public surfaces … require rate limiting"] — export cost/abuse is bounded only by the size cap; no per-caller throughput limit is required.
- [ ] CHK057 Is the E2EE-project interaction stated as a requirement (what a Dashboard over an E2EE project may surface per the §6.4 matrix), or only asserted in the plan? [Gap, Constitution VIII] — plan.md claims compliance but the spec has no FR/SC governing E2EE behavior.

## Dependencies & Assumptions

- [x] CHK058 Are the upstream dependencies (045 Saved Views, 048 analytics) explicitly documented as assumptions with their contracts? [Dependencies, Spec §Assumptions]
- [x] CHK059 Is the PDF-runtime dependency handled as a documented assumption with a port/adapter fallback so the feature isn't blocked on a heavy runtime? [Assumption, Spec §Assumptions "PDF generation runtime"]
- [x] CHK060 Is the synchronous-export assumption (no async job queue in v1; oversized → cap error) explicitly recorded? [Assumption, Spec §Assumptions "Export is synchronous"]
- [x] CHK061 Is the "selection is session/UI state, never persisted graph data" assumption stated so persistence requirements aren't ambiguous? [Assumption, Spec §Assumptions/§Key Entities "Selection"]
- [ ] CHK062 Are the assumed external contracts (045's NovaQL+render clause, 048's analytic DTOs) versioned or pinned, so a contract change can't silently break widgets? [Gap, Spec §Assumptions] — dependencies are named but no version/contract-stability requirement is stated.

## Ambiguities & Conflicts

- [ ] CHK063 Is the precedence between a dashboard's stored default filter and a viewer's ad-hoc selection unambiguous? [Ambiguity, Spec §Key Entities/§Assumptions] — duplicate concern to CHK010, flagged here as an open ambiguity for the verify pass.
- [ ] CHK064 Is it unambiguous whether forecast/cycle-time widgets are served by 049 or solely by 048, given the spec-vs-plan divergence? [Conflict, Spec FR-006/FR-007 vs plan.md analytics-ownership note] — resolve so requirements and design agree on which analytics 049 owns.
- [ ] CHK065 Is the export-format negotiation unambiguous (how the caller requests CSV vs PDF, and whether a single endpoint serves both)? [Ambiguity, Spec FR-012/FR-013] — the spec states both formats are supported but does not specify the request contract distinguishing them.

## Notes

- Items marked `[x]` are already satisfied by the current spec; unchecked `[ ]` items surface a genuine [Gap]/[Ambiguity]/[Conflict]/[Assumption] to resolve before implementation.
- Because this feature is PLANNED (not built), priority is completeness, clarity, and measurability so the spec is implementation-ready.
- Highest-risk open items to resolve first: CHK007/CHK017 (unstated export cap default and time bound — both block testable acceptance of FR-017/SC-008), CHK024/CHK064 (analytics-ownership conflict between spec and plan), CHK014 (undefined selection/widget compatibility matrix), and CHK055/CHK056 (missing observability and rate-limit requirements on the new server surfaces).
</content>
</invoke>
