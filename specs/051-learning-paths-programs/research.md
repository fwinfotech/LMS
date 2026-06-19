# Research: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs`

Brief record of the key decisions made building the slice, and the alternatives weighed. This is a
**new module** (`modules/programs`) that composes existing primitives — 011 courses, 015 enrollments,
016 progress, 034 course-completion, 020 certificates — rather than re-deriving any of them. Several
entries note where the implementation narrows the source prompt's scope; the Clarifications in
`spec.md` are FIXED and honored throughout.

## Decisions

### D1 — Compose 034's `CourseCompletion` latch as the single source of "course done"
A member course counts as completed — for cross-course gating, for program progress, and for program
completion — using **034's persisted one-time latch / `CourseCompleted` event**, never a re-derivation.
**Chosen:** a `CourseCompletionAdapter.completedCourseIds(tenantId, learnerId)` reads the 034
`CourseCompletion` rows, and the worker's `CourseCompleted` consumer drives program recompute.
**Alternative:** call `ProgressService.computeFor` per member and test `percentage === 100` ourselves.
**Why:** FR-009 mandates the single course-completion signal and forbids independent re-derivation; the
034 latch is permanent and immune to later countable-set changes (so a completed-then-edited course
stays done), which is exactly the property cross-course gating and the latched program credential need.
`computeFor` is used only where a convenient live boolean helps (e.g. a defensive re-check), not as the
authority.

### D2 — Program progress is computed on read, not stored
**Chosen:** `ProgramProgress` (`{ percentage, completedRequired, totalRequired, nextCourseId,
earnedCompetencyIds }`) is computed on read from the learner's 034 latch set intersected with the
program's current **required** member set. **Alternative:** a persisted per-enrollment progress
aggregate with a stored percentage and a stored "next course". **Why:** mirrors 016/034 — derivation is
two indexed reads (the latch set + the cached member set), keeping progress always-consistent with the
current member set (FR-010, FR-018: in-flight learners track member additions/removals immediately) with
no recompute job or cache-invalidation surface. A stored aggregate would need invalidation on every
member edit and every latch and risks staleness; deferred until read volume demands a cache (Art. VIII).

### D3 — Lazy per-course access, always through 015 (fail-closed)
**Chosen (Clarifications):** on program enroll, grant per-course access only for members with **no unmet
prerequisites** (the first one(s)); each remaining member's access is granted at the moment its
prerequisite courses are latched — driven by the `CourseCompleted` consumer. Every grant calls
`EnrollmentsService.enroll(actor, courseId, learnerId)`; a still-gated course is **never** granted.
**Alternative (rejected):** create all member enrollments up front at program-enroll time.
**Why:** FR-007 is fail-closed — access must flow through 015's authority and must never reach a gated
course. Up-front enrollment would grant access to courses the learner is not yet ready for, violating
SC-002. Routing through `enroll` (which is idempotent on `(tenant, course, learner)`) makes repeated
grants safe and keeps the per-course access decision owned by 015.

### D4 — Cross-course prerequisites are a free-form acyclic graph over members
**Chosen (Clarifications):** an author may declare any member course requires the completion of one or
more **other member** courses; the set must be acyclic and may not reference a non-member. The gating
decision is the pure `isUnlocked(memberPrereqs, completedCourseIds) = memberPrereqs.every(p ∈
completedCourseIds)`; saving runs `assertNoCycle` (DFS over the member→member edges) and a membership
check. **Alternative:** a strictly linear chain implied by member `position`. **Why:** the spec's P2 and
FR-004/SC-008 describe arbitrary cross-course prerequisites with cycle/non-member rejection, not a
strict line; `position` orders the display but does not define gating. A linear-only model could not
express "course C requires both A and B".

### D5 — Completion rule: all **required** members, with author-markable optional members
**Chosen (Clarifications):** each `ProgramMember` carries `required` (default true); a program is
complete when, and only when, every **required** member is latched. Progress, the completed-vs-required
count, and credential issuance are computed over the required set only; optional members contribute
competencies but never gate completion. The decision is the pure
`isProgramComplete(requiredCourseIds, completedCourseIds) = requiredCourseIds.every(c ∈
completedCourseIds)` (and false for an empty required set is impossible — publish requires ≥1 member,
and the default is required). **Alternative:** require all members, or a numeric N-of-M. **Why:** the
Clarifications fix "all required, with optional members" and explicitly reject a numeric N-of-M.

### D6 — Program completion latches; the credential is permanent and never re-evaluated
**Chosen (Clarifications, FR-018):** issuing a `ProgramCredential` latches like 034's course completion —
once issued it is permanent and is **never** invalidated, revoked, or re-evaluated by later member-set
or member-publication changes. In-flight (not-yet-issued) learners' progress **is** recomputed against
the current required set. **Alternative:** re-evaluate held credentials when the member set changes.
**Why:** an earned credential is trustworthy proof and must not be retroactively voided; the recompute
applies only to learners who have not yet earned it. Implementation: `evaluateCompletion` is a no-op once
a credential row exists for `(tenant, program, learner)`; progress reads always use the current member
set for learners without a credential.

### D7 — `ProgramCredential` mirrors 020's `Certificate` aggregate; distinct, additive, no revoke
**Chosen:** a single `ProgramCredential` row per `(tenant, program, learner)` with a public,
non-enumerable 24-hex `serial` (`randomBytes(12)`), `issuedAt`, and a public `verify` returning a
minimal non-PII payload — the exact 020 pattern. It is **separate** from and does not replace per-course
certificates. **Alternative:** extend the 020 `Certificate` model with a nullable `programId`.
**Why:** FR-013 requires the program credential be distinct from per-course certificates; a separate
aggregate keeps the two credential lifecycles independent and avoids overloading 020's `(tenant, course,
learner)` uniqueness. No revoke route is added (FR-018 forbids invalidation of the spanning credential),
unlike 020's revocable per-course certificate.

### D8 — Issuance is idempotent and driven by the `CourseCompleted` consumer
**Chosen:** the worker's single `CourseCompleted` program-recompute consumer, for each program whose
member set contains the completed course, recomputes the learner's program standing, grants newly-
unlocked members (D3), and — if the required set is now complete and no credential exists — issues
exactly one `ProgramCredential` (read-existing → create → catch-and-return-winner on the unique
conflict) and emits `ProgramCompleted`. The consumer is effectively-once via `runOnce`. An explicit
issuance evaluation (also reachable from `getProgress`) is safe to call repeatedly and returns the
existing credential. **Alternative:** a synchronous issuance on the completion request path.
**Why:** completion side-effects belong off the request path (Art. VII); the 034 event already carries
the completion fact, and a single owning consumer (Art. XIV) avoids a web of direct cross-feature calls.
Idempotency mirrors 015/020 (unique constraint + return-winner), satisfying SC-006.

### D9 — `ProgramPublished` event for discovery; no in-module catalog
**Chosen:** publishing emits a `ProgramPublished` outbox event (single owner) so downstream
catalog/search/notifications index and announce it; this module exposes program reads by id but no
list/search/browse route. **Alternative:** a paginated program-catalog endpoint here. **Why:** Art. XIV —
producing features do not own consumers' work; the catalog/search-indexer owns discovery. SC-001's
"immediately discoverable" is satisfied by the durable publish event plus the by-id reads, without
duplicating the catalog feature.

### D10 — Authoring authz via `PolicyService.canManageResource`; no net-new consent gate
**Chosen:** create/edit-membership/prerequisites/competencies/publish/unpublish are gated by
`PolicyService.canManageResource(actor, { tenantId, ownerId })` (program author/owner or org-admin,
super-admin anywhere) — the 011 courses pattern. The program credential records the same learner
identity a course certificate already does, so no additional consent gate beyond 015/020. **Why:**
consistent with 011/020; the slice captures no net-new personal data.

## Open follow-ups (carried, not blocking)
- A branded, localized program-credential document (PDF + QR + object storage) and content
  hash/signature (D7), as in 020's deferred document work.
- A persisted program-progress aggregate + derived TTL'd cache if read volume grows (D2, Art. VIII).
- A paginated program-catalog / discovery surface and learner "my programs" list, owned by the catalog
  feature consuming `ProgramPublished` (D9).
- A program-credential revoke/expiry lifecycle, only if a future policy supersedes FR-018's permanence
  (D6/D7).
- A numeric N-of-M completion rule, only if a product decision supersedes the Clarifications (D5).
