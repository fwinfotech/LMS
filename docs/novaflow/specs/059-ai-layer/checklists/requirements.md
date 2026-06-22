# Requirements Quality Checklist: AI Layer — NL→NovaQL, Copilot & Grounded Narratives

**Purpose**: Unit-test the requirements themselves — are the requirements for the AI Layer complete, clear, consistent, measurable, and do they cover all scenarios and edge cases — so the spec is implementation-ready before any code is written (PLANNED feature).
**Created**: 2026-06-21
**Feature**: [spec.md](../spec.md)

**Note**: This checklist evaluates the quality of the requirements, not the behavior of an implementation. `[x]` means the spec already satisfies the quality question; `[ ]` flags a genuine gap, ambiguity, or conflict to resolve before build.

## Requirement Completeness

- [x] CHK001 Is there a requirement for every P1–P3 user story's primary behavior (NL→query, digest, suggester, copilot, conflict resolver, workflow author, slip-radar)? [Completeness, Spec FR-001..FR-031]
- [x] CHK002 Is the "model only proposes/narrates; deterministic engine is the source of truth" trust boundary stated as a binding requirement and not just narrative? [Completeness, Spec FR-034]
- [x] CHK003 Are error-handling requirements defined for the named failure modes (model unavailable/timeout, invalid tool-use JSON, prompt injection, hallucinated citation, rate-limit abuse, empty grounding)? [Completeness, Spec §Edge Cases, FR-037/FR-038]
- [ ] CHK004 Are requirements defined for the lifecycle/retention of persisted `Narrative` nodes and `cites` edges (who may delete, how long retained, workspace-scoping on delete)? [Gap, Spec FR-007/Key Entities Grounded Narrative]
- [ ] CHK005 Is there a requirement covering how a citation behaves when its target node is later edited (version drift), as distinct from deleted/shredded which is covered? [Gap, Spec §Edge Cases citation-deleted]
- [x] CHK006 Are observability requirements (structured logs with request ids, metrics for latency/token-cost/tier/success-failure/drop-counts) specified for every AI invocation? [Completeness, Spec FR-039]
- [x] CHK007 Is there a requirement that AI-driven state changes (accepted edge, confirmed resolution, registered workflow) write an audit entry attributed to the confirming human? [Completeness, Spec FR-040]
- [ ] CHK008 Are requirements defined for idempotency of accept/confirm actions (accept-suggestion, confirm-resolution, approve-workflow) so a retried confirmation produces exactly one effect? [Gap, Spec FR-015/FR-023/FR-026; constitution Art. VI]
- [x] CHK009 Is there a requirement specifying the `@novaflow/ai` package boundary and the provider-behind-a-port architecture? [Completeness, Spec FR-032]
- [ ] CHK010 Is there a requirement covering AI behavior over E2EE / server-blind project content (whether grounding is refused), or is that left implicit? [Gap, Spec Assumptions; constitution Art. VIII]
- [ ] CHK011 Are the inputs to the "verified-diff set" enumerated completely and bounded (which op-log/audit/forecast fields constitute a "material change")? [Gap, Spec FR-007]

## Requirement Clarity

- [x] CHK012 Is "deep-linkable node-id citation" defined precisely enough to verify (what id form, what the link resolves to)? [Clarity, Spec FR-005/FR-019]
- [ ] CHK013 Is "too ambiguous to compile confidently" / "cannot ground confidently" quantified with a measurable threshold rather than left to model judgment? [Ambiguity, Spec FR-006/FR-020]
- [ ] CHK014 Is "a justified combination" of conflicting candidate values defined concretely enough to test the constraint, or is "justified" subjective? [Ambiguity, Spec FR-022]
- [ ] CHK015 Is the "per-tier time budget" / "model's time budget" quantified (concrete ms per tier) rather than referenced abstractly? [Ambiguity, Spec FR-037/SC-008; plan Performance Goals]
- [x] CHK016 Is "the engine's defined tolerance" for validating quantitative slip-radar claims specified as a concrete, single-sourced value? [Clarity, Spec FR-030/SC-007]
- [ ] CHK017 Is "semantic similarity / semantically related" defined operationally (which search-layer capability, what ranking/cutoff) for the dependency suggester and copilot retrieval? [Ambiguity, Spec FR-012/FR-017]
- [x] CHK018 Are the machine-readable error codes enumerated as a closed, named set (`PARSE_ERROR`, `AI_UNAVAILABLE`, `AI_INVALID_OUTPUT`, `INSUFFICIENT_GROUNDING`, `RATE_LIMITED`)? [Clarity, Spec FR-037]
- [ ] CHK019 Is the per-principal rate limit expressed as a concrete configurable quantity (requests/window, cost ceiling) rather than just "rate limiting"? [Ambiguity, Spec FR-036/SC-009]
- [x] CHK020 Is the model-tier mapping stated unambiguously (which task tier maps to opus/sonnet/haiku, with the default named)? [Clarity, Spec FR-033/Assumptions]

## Requirement Consistency

- [x] CHK021 Are the FR set, the user-story acceptance scenarios, and the success criteria mutually consistent on "never a 500 for bad input or model failure"? [Consistency, Spec FR-003/FR-037/SC-002/SC-008]
- [x] CHK022 Is the "citations validated against a closed input set" rule stated consistently across NL-query, narrative, copilot, and conflict features (no feature trusts model-emitted ids)? [Consistency, Spec FR-005/FR-008/FR-019/FR-021/FR-035]
- [x] CHK023 Do the workspace/permission scoping requirements agree across read paths (NL execute under principal, retrieval filtered after edge-walk, diff-set restricted to caller-visible)? [Consistency, Spec FR-004/FR-009/FR-018/FR-038]
- [ ] CHK024 Is there a consistent statement of when persistence happens vs. when it must not — "persist nothing on proposal" (FR-021) vs. optional `Narrative` persistence (Key Entities) — so the two persistence rules do not appear to conflict? [Consistency, Spec FR-021/Key Entities/Assumptions]
- [x] CHK025 Do FR-034 (deterministic oracle gating) and each feature's specific oracle (parser / Tarjan / CRDT path / engine re-run / citation-set) align without contradiction? [Consistency, Spec FR-034/FR-003/FR-013/FR-023/FR-030]

## Acceptance Criteria Quality

- [x] CHK026 Is each success criterion measurable and technology-agnostic (percentages, counts, "within tolerance"), avoiding "works"/"is correct" phrasing? [Acceptance Criteria, Spec SC-001..SC-009]
- [x] CHK027 Does SC-001 give both a first-attempt parse rate (≥90%) and an exact-equivalence rate (100%) so partial success is distinguishable from full success? [Acceptance Criteria, Spec SC-001]
- [ ] CHK028 Is the benchmark/adversarial test set that SC-001/SC-002 measure against defined (size, source, who owns it) so the criterion is reproducible? [Gap, Spec SC-001/SC-002]
- [x] CHK029 Do the success criteria cover the cross-cutting safety guarantees (zero cross-workspace leakage, deterministic-path-only persistence, durable rate limiting) and not only the happy-path features? [Acceptance Criteria, Spec SC-005/SC-006/SC-009]
- [ ] CHK030 Is there a measurable acceptance criterion for prompt-injection resistance (FR-038), or is that edge case left without a corresponding SC? [Gap, Spec FR-038/§Edge Cases; no matching SC]

## Scenario Coverage

- [x] CHK031 Does every user story carry an "Independent Test" and Given/When/Then acceptance scenarios covering its primary flow? [Coverage, Spec US1–US7]
- [x] CHK032 Are negative/safety scenarios covered per story (cross-workspace match, permission-filtered match, cycle-forming candidate, hidden-node copilot question, reject-resolution, cannot-author, on-track narrative)? [Coverage, Spec US1.3-1.4/US3.1/US4.3/US5.3/US6.3/US7.4]
- [ ] CHK033 Is there a scenario for a scheduled digest that fires while the configuring user has lost permission to part of the scope (does the scheduled run respect the current principal's visibility)? [Gap, Spec FR-010/US2.4]
- [x] CHK034 Is the empty-result / empty-window scenario covered for each grounded feature (no-change digest, no related nodes for suggester, no grounding for copilot, on-track slip-radar)? [Coverage, Spec FR-011/FR-016/FR-020/FR-031]

## Edge Case Coverage

- [x] CHK035 Is the "suggested edge becomes cyclic between suggestion and acceptance" race handled by a re-validate-on-accept requirement? [Edge Case, Spec FR-015/§Edge Cases]
- [x] CHK036 Is the "citation points to a deleted/crypto-shredded node" case required to degrade gracefully rather than error? [Edge Case, Spec §Edge Cases]
- [x] CHK037 Is the "workspace switch mid-session" cache-scoping case required so prior-workspace data cannot resurface? [Edge Case, Spec §Edge Cases; constitution Art. II]
- [ ] CHK038 Is the case of partial provider failure mid-narrative (some claims validated, model truncated) specified — is a partial narrative returned, or the whole request failed? [Gap, Spec §Edge Cases model-timeout]
- [ ] CHK039 Is concurrent confirmation of the same Conflict Card by two users specified (does the second confirm no-op, conflict, or re-propose)? [Gap, Spec FR-023/FR-024]

## Non-Functional Requirements

- [x] CHK040 Is durability of rate-limit/usage state required to survive an instance restart (not in-memory), satisfying the constitution's durable-store rule? [NFR, Spec FR-036/SC-009; constitution §Operability]
- [x] CHK041 Are server-as-sole-authority requirements present (AI reads server-resolved principal/role, never client-supplied claims)? [NFR, Spec FR-004/Assumptions; constitution Art. III]
- [x] CHK042 Is append-only respected — digests read but never mutate `crdt_ops`/`audit_log`, and AI state changes append audit entries? [NFR, Spec FR-007/FR-040; constitution Art. V]
- [x] CHK043 Is the `{ data, meta }` envelope + `/v1` versioning required for all new AI endpoints? [NFR, Spec FR-001/FR-037; constitution Art. IX]
- [x] CHK044 Is sandbox/egress safety preserved — authored configs run only under the existing quota-bound sandbox with no AI execution privilege? [NFR, Spec FR-027; constitution Art. VII]
- [ ] CHK045 Are data-retention / cost-metering retention requirements for the `ai_usage` counter specified (how long usage rows are kept, whether they are per-window or cumulative)? [Gap, Spec FR-036/Key Entities AI Usage]
- [ ] CHK046 Is there a non-functional requirement bounding the deterministic-oracle overhead (parse/cycle/engine-rerun/citation-validation) so re-validation does not make features unusable on large graphs? [Gap, plan Performance Goals; not in spec FRs]

## Dependencies & Assumptions

- [x] CHK047 Are the upstream epic dependencies (search 044, NovaQL 046, audit 042, forecasting 047/048, conflicts 052, notifications, workflow sandbox) explicitly enumerated as assumptions with their callable surfaces? [Dependencies, Spec Assumptions]
- [ ] CHK048 Is the assumption that those upstream endpoints "exist and are callable" validated by a requirement to fail gracefully if a dependency is unavailable, rather than only assumed? [Assumption, Spec Assumptions; no fallback FR]
- [x] CHK049 Is the Anthropic-provider-via-port assumption stated, including that it is stubbable in tests and an API key is supplied via configuration? [Assumption, Spec Assumptions/FR-032]
- [ ] CHK050 Is the out-of-scope boundary precise enough to be testable (which UI affordances are in vs. deferred to epic 061, what "minimal UI" means)? [Ambiguity, Spec Assumptions Scope boundaries]

## Ambiguities & Conflicts

- [ ] CHK051 Is the meaning of "drop the claim" before delivery specified end-to-end — is the user told a claim was dropped, or does it silently disappear (affects FR-008/FR-030)? [Ambiguity, Spec FR-008/FR-030/SC-003/SC-007]
- [ ] CHK052 Does the copilot's "route quantitative claims through NL→NovaQL" requirement specify behavior when that sub-compilation itself fails (does the whole answer fail, or the figure get dropped)? [Ambiguity, Spec FR-019]
- [x] CHK053 Is the conflict-resolver value-domain constraint unambiguous (output limited to candidate values or a justified combination, never arbitrary)? [Clarity, Spec FR-022/US5.4]
- [ ] CHK054 Is there a single authoritative definition of "caller-visible record" reused across FR-009/FR-018/SC-005, or could each feature interpret visibility differently? [Ambiguity, Spec FR-009/FR-018/SC-005]

## Notes

- This feature is PLANNED (not yet built); unchecked items are requirement-quality gaps to resolve before/within implementation, not implementation defects.
- Items are checked `[x]` where the current spec already satisfies the quality question, and `[ ]` where a genuine gap/ambiguity/conflict was found.
- Every unchecked item is intended to feed a clarify/verify pass on `../spec.md`.
