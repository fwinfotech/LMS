# Requirements Quality Checklist: Collaboration — Comments, @Mentions, Reactions, Followers

**Purpose**: Unit-test the *requirements* for feature 050 (comments, @mentions, reactions, followers) — are they complete, clear, consistent, measurable, and do they cover every scenario/edge case — so the spec is implementation-ready before any code is written (PLANNED feature).
**Created**: 2026-06-21
**Feature**: [../spec.md](../spec.md)

**Note**: This checklist evaluates the quality of the requirements themselves, not the (not-yet-built) implementation. Each item asks whether a requirement is well-formed; an unchecked box flags a genuine gap/ambiguity/conflict to resolve.

## Requirement Completeness

- [x] CHK001 Are requirements defined for all four collaboration primitives (comment, mention, follow, react) across create/read/edit/delete? [Completeness, Spec FR-002, FR-007, FR-013, FR-019]
- [x] CHK002 Is the threading model (reply → parent comment → thread root) specified with a stated invariant that a thread resolves to exactly one non-Comment root? [Completeness, Spec FR-003, §Key Entities]
- [x] CHK003 Are error-handling requirements defined for the empty-body, oversized-body, and unauthorized-target failure modes with machine-readable codes (never a 500)? [Completeness, Spec FR-006, §Edge Cases]
- [ ] CHK004 Is the maximum comment body length stated as a concrete value (or its configuration source named), rather than left as "a configured maximum"? [Gap, Spec FR-006]
- [ ] CHK005 Are requirements defined for the structure/shape of the emitted notification event (actor, recipient, target, reason fields) beyond naming them in §Key Entities, so Epic 051 can consume them deterministically? [Gap, Spec FR-008, §Key Entities]
- [ ] CHK006 Is the durable notification-outbox / enqueue ownership boundary (this epic enqueues, 051 drains) captured as a requirement with the contract for the "051 transport not yet wired" fallback, not only as an Assumption? [Gap, Spec §Assumptions]
- [x] CHK007 Are requirements defined for the mentions-inbox query (who, ordering, scope) as a reverse traversal? [Completeness, Spec FR-009, SC-003]
- [x] CHK008 Are requirements defined for listing a member's subscriptions and a node's reactions (grouped with counts and reactor lists)? [Completeness, Spec FR-018, FR-023]
- [ ] CHK009 Are the exact "tracked activity" event types that trigger follower notifications enumerated normatively in the FRs (not only "at minimum" in FR-015 / an Assumption)? [Ambiguity, Spec FR-015, §Assumptions]
- [ ] CHK010 Is there a requirement defining the response/behavior for reading or replying to a tombstoned (deleted) comment? [Gap, Spec FR-005, §Edge Cases]

## Requirement Clarity

- [x] CHK011 Is "deterministic chronological order" for comment listing defined precisely enough to be reproducible (tiebreak when timestamps collide)? [Clarity, Spec FR-004]
- [ ] CHK012 Is "newest first" for the mentions inbox tied to an unambiguous timestamp (comment created vs. mention-edge created vs. last edit)? [Ambiguity, Spec FR-009, SC-003]
- [x] CHK013 Is the mention-reference resolution rule clear — one `mentions` edge per distinct resolved member regardless of repeat references in one body? [Clarity, Spec FR-007, §Assumptions]
- [ ] CHK014 Is the reaction "emoji" value space defined precisely (any single Unicode emoji?) including grapheme-cluster / multi-codepoint handling and a length bound for the property? [Ambiguity, Spec FR-019, §Assumptions]
- [x] CHK015 Is "add-wins observed-remove (OR-set)" stated as the normative convergence rule for reactions rather than left to interpretation? [Clarity, Spec FR-022]
- [ ] CHK016 Is "bounded fan-out that does not block the request path" quantified with a measurable bound (max descendants per cascade, async deadline) rather than qualitative? [Clarity, Spec FR-016, §Edge Cases]
- [ ] CHK017 Is "workspace admin" defined by reference to a concrete role so the edit/delete authority in FR-005 is unambiguous? [Ambiguity, Spec FR-005]
- [x] CHK018 Is the self-notification suppression rule clearly scoped (author of the activity event is not notified even if they follow / are mentioned)? [Clarity, Spec FR-017, SC-007]
- [ ] CHK019 Is the rate-limit threshold/window in FR-027 expressed as a measurable value (requests per principal per window) rather than only "rate-limited"? [Clarity, Spec FR-027, SC-009]

## Requirement Consistency

- [ ] CHK020 Is the `mentions` edge endpoint model consistent between spec (Comment → Person/account node, FR-007/§Key Entities) and data-model.md (self-edge on the Comment with recipient in properties)? [Conflict, Spec FR-007, §Key Entities]
- [x] CHK021 Are the natural keys for idempotency stated consistently across FRs and entities — reaction (reactor, emoji, target) and follow (follower, node)? [Consistency, Spec FR-014, FR-020, §Key Entities]
- [ ] CHK022 Is the migration identity consistent across artifacts (spec/plan reference `0004_collaboration`; data-model.md references `0012_collaboration`)? [Conflict, Spec §Cross-cutting, plan.md, data-model.md]
- [x] CHK023 Are the system-type registrations in FR-028 consistent with the entities relied on elsewhere (`Comment` node; `reacted_to`/`subscribed_to` edges; `mentions`/`part_of`/`created_by` reused)? [Consistency, Spec FR-028, §Key Entities]
- [x] CHK024 Is the cascade direction described consistently (downward along `part_of`: ancestor follow ⇒ descendant activity) across FR-016, US3, and Assumptions? [Consistency, Spec FR-016, §Assumptions]
- [x] CHK025 Do the FRs and Success Criteria agree on the exactly-once guarantee for mentions (one edge + one notification, no retry duplicates)? [Consistency, Spec FR-008, SC-002]

## Acceptance Criteria Quality

- [x] CHK026 Are the Success Criteria measurable and technology-agnostic (e.g., SC-003 p95 < 300 ms on 100k comments, SC-009 429 under 1000-burst)? [Acceptance Criteria, Spec SC-003, SC-009]
- [ ] CHK027 Does a measurable acceptance criterion exist for follower-cascade latency / fan-out bound (SC-004 asserts 100% delivery but no time/scale bound for high-fan-out epics)? [Gap, Spec SC-004, FR-016]
- [x] CHK028 Is each P1–P3 user story paired with an Independent Test that validates it in isolation? [Acceptance Criteria, Spec US1–US4 Independent Test]
- [ ] CHK029 Is there an acceptance criterion for the unresolved-mention path (body saved unchanged, no edge/notification, reported in `meta`) beyond the FR/Edge-Case prose? [Gap, Spec FR-012, §Edge Cases]
- [x] CHK030 Are cross-workspace isolation and authorization-before-effect each backed by a 100%/zero-leak success criterion? [Acceptance Criteria, Spec SC-001, SC-006]

## Scenario & Edge Case Coverage

- [x] CHK031 Do requirements cover concurrent edit of the same comment body (CRDT merge) and an unresolvable scalar intent (e.g., `resolved` flag) producing exactly one Conflict Card with an owner? [Edge Case, Spec §Edge Cases, FR-022]
- [x] CHK032 Do requirements cover deleting a comment that has replies (parent tombstoned, replies not orphaned from the root)? [Edge Case, Spec §Edge Cases, FR-005]
- [x] CHK033 Do requirements cover deleting/erasing a node that has comments/reactions/followers (dependent artifacts handled, append-only history preserved via tombstone)? [Edge Case, Spec §Edge Cases]
- [x] CHK034 Do requirements cover mention of a recipient who cannot read the target node (notification suppressed, auditable, no node-existence leak)? [Edge Case, Spec FR-010, SC-006]
- [ ] CHK035 Do requirements cover rapid unfollow-then-refollow converging to a single live edge with no notification storm, with a stated convergence rule? [Edge Case, Spec §Edge Cases, FR-014]
- [x] CHK036 Do requirements cover mention-burst / reaction-spam being rate-limited so one actor cannot flood the notification engine? [Edge Case, Spec FR-027, SC-009]
- [ ] CHK037 Is the editing-a-mention-out reconciliation behavior (remove edge, drop from inbox) covered for the case where a notification was *already delivered* for the now-removed mention? [Gap, Spec FR-011, US2 AS5]
- [ ] CHK038 Is behavior specified for reacting on, mentioning into, or following a target that is concurrently deleted/erased (race between activity and tombstone)? [Gap, Spec §Edge Cases]

## Non-Functional Requirements

- [x] CHK039 Is workspace-scoping (`workspace_id` on every Comment node and collaboration edge; no cross-workspace read/list/traverse) stated as a requirement, per Art. II? [Non-Functional, Spec FR-024, SC-001]
- [x] CHK040 Is server-side authorization against the resolved principal (client role/claims advisory only) required for every collaboration action, per Art. III? [Non-Functional, Spec FR-025, SC-006]
- [x] CHK041 Is idempotency / exactly-once required for reaction-add, follow, and mention-notification via natural keys + `Idempotency-Key`, per Art. VI? [Non-Functional, Spec FR-014, FR-020, FR-008]
- [x] CHK042 Is append-only behavior required — delete tombstones (no destructive overwrite), edits as recoverable CRDT ops, one audit entry per action — per Art. V? [Non-Functional, Spec FR-005, FR-026, SC-008]
- [x] CHK043 Is the `{ data, meta }` envelope / machine-readable error / no-500-on-bad-input discipline required for collaboration endpoints, per Art. IX? [Non-Functional, Spec FR-006, FR-012, SC-009]
- [ ] CHK044 Are observability requirements (structured request-id logging, metrics for events-enqueued / suppressions) stated as spec requirements rather than only in the plan's Security/Operability note? [Gap, Spec §Functional Requirements]
- [ ] CHK045 Is the durability requirement for the rate-limit counter and notification outbox (persistent/shared store, trusted beyond one instance) captured as a spec requirement, per the constitution's Operability section? [Gap, Spec FR-027]

## Dependencies & Assumptions

- [x] CHK046 Are the upstream dependencies on Epic 040 (edge API + reverse traversal) and Epic 051 (notification engine) documented as assumptions? [Dependencies, Spec §Assumptions]
- [ ] CHK047 Is the assumption that "mentions is already a SYSTEM_EDGE_TYPE" validated against the actual graph-core registry, since FR-028 also asserts it must be registered? [Assumption, Spec FR-028, §Assumptions]
- [x] CHK048 Is the out-of-scope boundary for v1 explicit (live presence/typing, rich-text/attachments, reaction analytics, guest-portal commenting)? [Dependencies, Spec §Assumptions Out-of-scope]
- [ ] CHK049 Is the assumption that `part_of` containment is acyclic stated with the guard/invariant that enforces it, given the cascade depends on it terminating? [Assumption, Spec §Assumptions, plan INV]

## Ambiguities & Conflicts

- [ ] CHK050 Is the mention syntax / handle-to-account resolution rule precise enough to be unambiguous (stable handle vs. id; ambiguous/duplicate handle resolution), beyond "a UI concern"? [Ambiguity, Spec §Assumptions]
- [ ] CHK051 Is "node property/status changes" as a follower-tracked activity bounded to specific change types, or open-ended (risking over-notification)? [Ambiguity, Spec FR-015, §Assumptions]
- [ ] CHK052 Is the interaction between offline-replayed comment/reaction mutations and the rate limiter defined (does a replayed-but-idempotent mutation consume rate budget)? [Ambiguity, Spec FR-027, FR-020]
</content>
</invoke>
