# Specification Quality Checklist: In-session Engagement (Education + Fitness)

**Purpose**: Validate specification completeness and confirm every requirement is shipped + proven
**Created**: 2026-06-21 (reverse-documentation of the merged feature)
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details leak into the spec's behavior statements
- [x] Focused on user value (live polls/quizzes, Q&A, reactions for education + fitness)
- [x] All mandatory sections completed (Summary, User stories, FRs, Invariants, Out of scope, Non-functional)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous (each FR is one MUST with an observable outcome)
- [x] Named invariants identified (one-vote-per-identity; poll-lifecycle; default-deny; tenant-isolated; quiz-correct-answer-no-leak; reaction-aggregate-only)
- [x] Scope clearly bounded (control-plane shipped; whiteboard / webinar broadcast / music-audio descoped as flagged follow-ups)

## Feature Readiness

- [x] All functional requirements shipped + proven by a loudly-named invariant test
- [x] User stories US1 (polls/quizzes), US2 (Q&A), US3 (reactions) covered end-to-end
- [x] No requirement is partial or aspirational — every FR is DONE on `main`

---

## Functional-requirement → shipped-status → proving test

Status legend: **DONE** = implemented + merged + covered by a passing invariant test.

| FR | Requirement (abbrev.) | Status | Proven by (real test / invariant) |
| --- | --- | --- | --- |
| **FR-001** | DEFAULT-DENY: only host/host-delegated assistant may open/close a poll or answer/dismiss a Q&A; a refused attempt records `engagement.action_denied` + returns 403 | **DONE** | `engagement.e2e.spec.ts` → `INV-DEFAULT-DENY: only the host opens a poll; a participant → 403 + engagement.action_denied` and `INV-DEFAULT-DENY (Q&A): only the host answers; a participant → 403; host answer + dismiss are per-row CAS`. Code: `engagement.service.ts` `requireHost()` (`isHostToken || callerIsAssistant`), `EngagementEvents.actionDenied`. |
| **FR-002** | ONE-VOTE-PER-IDENTITY: at most one `PollVote` per resolved identity per poll (append-only); a duplicate → 409 ALREADY_VOTED | **DONE** | `engagement.e2e.spec.ts` → `INV-ONE-VOTE-PER-IDENTITY: a second vote by the same identity → 409 ALREADY_VOTED` and `INV-ONE-VOTE-PER-IDENTITY (append-only): a raw UPDATE/DELETE of a PollVote is refused at the DB level`. Code: `PollVote @@unique(pollId, voterResolvedIdentityKey)` + `poll_vote_no_update`/`_no_delete` triggers (`append_only.sql:840-846`); `P2002 → alreadyVoted()`. |
| **FR-003** | POLL LIFECYCLE: a vote accepted only while OPEN (else 409 POLL_NOT_OPEN); transitions are per-row CAS | **DONE** | `engagement.e2e.spec.ts` → `INV-POLL-LIFECYCLE + results: a vote on a CLOSED poll → 409 POLL_NOT_OPEN; the tally is correct`. Code: `castVote` `state !== 'OPEN' → pollNotOpen()`; `closePoll` `updateMany({ where: { state: 'OPEN' } })`, `count !== 1 → pollNotOpen()`. |
| **FR-004** | QUIZ CORRECTNESS: `PollOption.isCorrect` never disclosed (read or realtime) while OPEN; revealed on CLOSED | **DONE** | `engagement.e2e.spec.ts` → `INV-QUIZ-CORRECT-ANSWER-NO-LEAK: isCorrect is hidden while OPEN and revealed only on CLOSED`. Code: `toPollDto`/`pollStatePayload` strip `isCorrect` + tally until `state === 'CLOSED'`; `pollResultsPayload` emitted only on close. |
| **FR-005** | Q&A: one question per ask; one upvote per identity per question (409 ALREADY_UPVOTED); host answers (ANSWERED) / dismisses (DISMISSED) via per-row CAS | **DONE** | `engagement.e2e.spec.ts` → `INV-QA-IDEMPOTENT: ask a question; one upvote per identity (duplicate → 409 ALREADY_UPVOTED)`, `INV-QA-IDEMPOTENT (append-only): a raw UPDATE/DELETE of a QaUpvote is refused at the DB level`, and `INV-DEFAULT-DENY (Q&A): … host answer + dismiss are per-row CAS`. Code: `QaUpvote @@unique` + triggers (`append_only.sql:848-854`); `answer`/`dismiss` CAS → `questionNotOpen()`. |
| **FR-006** | REACTIONS: fixed vocabulary; ephemeral (no per-participant row); per-identity rate-limited (429 REACTION_RATE_LIMITED); persisted + audited as per-window aggregates only | **DONE** | `engagement.e2e.spec.ts` → `INV-REACTION-AGGREGATE-ONLY + INV-REACTION-RATE-LIMITED: reactions aggregate per window and rate-limit per identity` and `reactions are audited as per-window aggregates (reaction.window_aggregated, counts only)`. Code: `reaction.service.ts` in-memory bucket → `rateLimited()`; `ReactionWindow` upsert/increment (no per-participant row). |
| **FR-007** | TENANT ISOLATION: every row organizationId-scoped; a foreign org/id is 404 by construction | **DONE** | `engagement.e2e.spec.ts` → `INV-TENANT-ISOLATED: a foreign org reading another org meeting engagement → 404`. Code: live path scopes by `principal.organizationId`; staff read `@OrgScoped` + `TenantPrismaService` + Host own-scope (`engagement-admin.service.ts`); six models in `TENANT_OWNED_MODELS`. |
| **FR-008** | AUDIT PII-FREE: no `engagement.*` payload carries the prompt, option labels, question body, or answer text — ids/kind/counts only | **DONE** | `engagement-audit-catalog.spec.ts` → `INV-NO-CONTENT-IN-BUILDERS: prompt/label/body/answer are never a builder parameter (PII-free, FR-008)`, `every ENGAGEMENT_ACTIONS entry is produced by a typed constructor`, `the count of ENGAGEMENT_ACTIONS is exactly 7 (the owned set)`, `every ENGAGEMENT_ACTIONS entry passes the recorder KNOWN_ACTIONS allowlist`. Code: `engagement-events.ts` (structural omission of content fields). |
| **FR-009** | REALTIME: committed REST writes re-emit a push-only delta through `SESSION_REALTIME_PORT`; no-op when disabled | **DONE** | Exercised throughout `engagement.e2e.spec.ts` via the no-op realtime adapter (tests assert REST outcomes; the push is push-only). Code: `pollState`/`pollResults`/`qaQuestion`/`reactionBurst` on `SESSION_REALTIME_PORT` (`session-realtime.port.ts:156-171`), no-op in `session-realtime.noop.ts`, live in `media.gateway.ts` (quiz `isCorrect` stripped from the state payload). |

## Cross-cutting invariants (the spec's "named loudly in tests" list)

| Invariant | Proven by |
| --- | --- |
| `one-vote-per-identity` | `INV-ONE-VOTE-PER-IDENTITY` (+ append-only variant) — `engagement.e2e.spec.ts` |
| `poll-lifecycle` | `INV-POLL-LIFECYCLE + results` — `engagement.e2e.spec.ts` |
| `default-deny` | `INV-DEFAULT-DENY` (poll + Q&A) — `engagement.e2e.spec.ts` |
| `tenant-isolated` | `INV-TENANT-ISOLATED` — `engagement.e2e.spec.ts` |
| `quiz-correct-answer-no-leak` | `INV-QUIZ-CORRECT-ANSWER-NO-LEAK` — `engagement.e2e.spec.ts` |
| `reaction-aggregate-only` | `INV-REACTION-AGGREGATE-ONLY` — `engagement.e2e.spec.ts`; `INV-NO-CONTENT-IN-BUILDERS` — `engagement-audit-catalog.spec.ts` |

## Out-of-scope confirmation (flagged live-media follow-ups)

| Item | Status |
| --- | --- |
| Whiteboard (CRDT / live data channel) | Descoped — `038-followup-*` slice; not implemented (correct per spec) |
| Webinar broadcast (SFU one-to-many) | Descoped — needs live SFU (none in dev/tests); not implemented |
| Music-audio (host audio track) | Descoped — live-media follow-up; not implemented |

## Notes

- The staff post-session read (`/orgs/{orgId}/meetings/{meetingId}/engagement`) is the only `@OrgScoped` surface; because it is a single org-scoped GET, cross-cutting tenant coverage is the per-feature `INV-TENANT-ISOLATED` test rather than a row in the global `tenant-isolation-matrix.spec.ts` (which the live `@Public` routes do not qualify for).
- `engagement:manage` is held by Owner/Admin (org-wide) + Host (own-scope), is MUTATING, is NOT privileged, and is NOT held by the Auditor (read-only invariant) — `packages/shared/src/rbac.ts:172,266,345,390,606`.
