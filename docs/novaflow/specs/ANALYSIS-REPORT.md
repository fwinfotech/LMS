# NovaFlow — Spec-Kit Cross-Artifact Analysis Report

Generated 2026-06-20 by `/speckit-analyze` (non-destructive) across all 22 epics (040–061), each with
`spec.md` + `plan.md` + `tasks.md`, checked against [the constitution](../.specify/memory/constitution.md)
v1.0.0. **No files were modified.**

## Remediation status (applied 2026-06-20)

All 4 HIGH cross-epic seams and the 2 agreed MEDIUM dedupes are **resolved** (spec/plan/tasks edits):

- **I1** ✅ — epic 050 now references the notification engine as **051** (053 = rich-text); 040 correctly labeled as the edge API.
- **I2** ✅ — epic 051 sources mentions/follows from 050 and assignments from `assigned_to` edges via the **040** edge API.
- **I3** ✅ — epic 054 depends on **056** for `created_by` enforcement (040 only for the edge write surface).
- **I4** ✅ — epic 055 dependencies corrected: real auth → **041**, plan entitlements → **060**, durable stores are 055's own; 042 retained as audit-trail and 050 as the guest-comment model (both legitimate).
- **D1** ✅ — `subscribed_to` + the follow/unfollow surface are **owned by epic 050**; epic 051 consumes them (no duplicate route/edge/client/UI).
- **I5 / I6** ✅ — epic 049 consumes epic 048's `@novaflow/analytics` contract (adds only CPM/board); 048's `InsightsView` refactor is marked interim, superseded by 049's dashboard canvas.

Remaining MEDIUM/LOW items (per the tables below) are deferred to the start of each affected epic, as agreed.

## Headline

- **CRITICAL issues: 0** — you are not blocked from `/speckit-implement`.
- Constitution-MUST violations: **0** (safety spine intact: named invariants, `workspace_id` isolation,
  append-only triggers, idempotency keys, `{data,meta}`+`/v1`+machine-readable errors, sandbox isolation).
- Requirement coverage: **100%** — every functional requirement in every epic has ≥1 task.
- Distinct findings: ~28 (**4 HIGH**, ~16 MEDIUM, ~8 LOW).

## Per-feature verdicts

| Verdict | Features |
|---------|----------|
| CLEAN | 040, 044, 047, 048, 052, 053, 056, 058, 059, 061 |
| MINOR | 041, 042, 043, 045, 046, 049, 054, 055, 057, 060 |
| NEEDS-WORK | 050, 051 |
| CRITICAL | (none) |

050 and 051 share one root cause: the notification producer↔engine seam. Fixing that seam clears both.

## HIGH findings (resolve before building the collaboration/notification slice)

These are documentation/contract mismatches across epics — not missing work — but left unresolved they
cause two epics to build incompatible halves of one interface.

| ID | Severity | Location(s) | Issue | Recommendation |
|----|----------|-------------|-------|----------------|
| I1 | HIGH | 050 spec.md:15,121,179; plan.md:27,49,189 | 050 names the notification engine "Epic 053" everywhere; the engine is actually **051** (053 = richtext-timetravel). | Re-point all "Epic 053" notification refs in 050 → **051**. |
| I2 | HIGH | 051 spec.md:165,217-218,238 vs 050 | 051 sources `assigned_to`/assignment events "from epic 050", but 050 defines no `assigned_to` edge — the event source has no producer. | Add `assigned_to` in 050, re-point to the epic that creates it, or descope assignment from 051 v1. |
| I3 | HIGH | 054 spec.md:258-259 vs 040 spec.md:230 | 054 assumes 040 delivers per-node `created_by` enforcement; 040 explicitly puts it out of scope. | Re-point 054's ownership dependency to **056** (fine-grained RBAC) or make it in-scope. |
| I4 | HIGH | 055 spec.md:217-219,239-244; plan.md:29-30,92 | Dependency epics misnumbered: 042 cited as "real auth" (042 = Audit; real auth = **041**), 056 as "durable stores" (056 = RBAC), 050 as "plan entitlements" (entitlements = **060**). | Correct: real-auth→041, entitlements→060, drop the "056 durable stores" claim. |

## MEDIUM findings (resolve before the respective epic starts)

| ID | Severity | Location(s) | Issue | Recommendation |
|----|----------|-------------|-------|----------------|
| D1 | MED | 050 FR-028/T040 vs 051 FR-013/T046 | Both epics register `subscribed_to` and implement follow/unfollow — two follow surfaces over one edge. | 050 owns `subscribed_to` + the follow route; 051 consumes it. |
| I5 | MED | 049 plan.md:24,159/T032 vs 048 | 049 authors its own `/v1/analytics/*` over `@novaflow/forecasting`, overlapping 048's canonical analytics route (048 SC-004 = one impl of the math). | 049 consumes 048's contract, no second analytics surface. |
| I6 | MED | 048 plan.md:176/T023 vs 049 plan.md:176/T023 | Both plan to retire `apps/web/src/lib/insights.ts` / replace `insights-view.tsx`; second to land collides. | One owner (049 supersedes 048's web refactor); cross-reference. |
| U1 | MED | 046 spec.md:177; T008/T013 | Multi-hop NovaQL grammar (recursion/reverse/`depth(n)`) left undecided; consumers hardcode it. | Pin the syntax in plan before T013; don't defer to Polish. |
| U2 | MED | 046 plan.md:77; T041 | FR-025 burndown derives from `@novaflow/temporal`; no task verifies the op-log carries per-day history. | Add a foundational dependency-check task before US4. |
| C1 | MED | 060 tasks.md | Only 6 of 49 FRs carry inline FR tags; SC-001/004/014 untagged (work exists, matrix not verifiable). | Back-fill FR/SC tags per task. |
| U3 | MED | 057 T028 vs FR-007 | FR-007 (password path stays functional alongside SSO) has no regression task. | Assert enabling SSO doesn't weaken password auth for non-enforced workspaces. |
| C2 | MED | 051 plan.md:92; FR-030; Art. V | FR-030 (delivery state reconcilable with append-only audit) has no invariant asserting reconciliation. | Add a light reconciliation assertion or accept as best-effort explicitly. |
| C3 | MED | 045 plan.md:48,134; spec.md:181 | View ownership (FR-015/028) gates on `created_by`, a no-op until 041; T031 should prove the seam. | T031 asserts non-owner denial even under the dev-header principal. |
| U4 | MED | 053 spec.md:93; T035 | "Very large document" degradation has no measurable size/latency bound. | Add a concrete large-doc threshold to SC-007. |
| C4 | MED | 055 T049; FR-021 | Anonymous-intake rate-limiter described as wiring 041/043 components; constitution requires public surfaces ship with rate limiting. | State whether 055 ships its own limiter or hard-blocks on 043; enforce the "not exposed until landed" gate. |
| C5 | MED | 054 spec.md:145,210; T005/T020 | TimeEntry ownership offered as `logged_by` OR `created_by`; plan/tasks silently pick `created_by`. | Record the chosen mechanism in plan so FR-002 traces. |
| M1 | MED | 041 plan.md:103-107; 043 plan.md:108-116 | Plans list `research.md`/`data-model.md`/`quickstart.md`/`contracts/` as outputs but no task authors them (042 is fine). | Drop unbuilt design-doc entries or add authoring tasks. |
| M2 | MED | 042 FR-002 | Privileged/admin-action auditing deferred to 041 T045 but the deferral isn't stated — reads as a gap. | Add a one-line cross-epic note on FR-002. |

## LOW cluster (address opportunistically; none block implementation)

Terminology/casing drift (`view` vs `View` in 045; `duration` vs `estimate` in 047; `policy.ts:49` vs
`:56` in 056), uncited SC tags, migration-number assumptions (044 `0004`, 057 `0007`), an `api-client`
import into a domain package (048 T001), and a self-acknowledged duplicate audit step (043 T005/T022).

## Recommended next actions

1. **Not blocked** — no CRITICAL issues; the constitution spine is intact and FR coverage is complete.
2. Resolve the **4 HIGH cross-epic seams (I1–I4)** before building the collaboration/notification slice —
   they are contract mismatches that would otherwise split one interface across two epics.
3. Resolve the relevant **MEDIUM** items at the start of each affected epic (analytics-route overlap
   048/049, NovaQL grammar 046, 060 traceability tags, SSO/password regression 057).
4. Edits would be manual `spec.md`/`plan.md` corrections; principle changes (none needed) would go through
   `/speckit-constitution`.
