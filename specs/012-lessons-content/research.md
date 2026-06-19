# Research: Lessons & Content

**Feature ID:** `012-lessons-content`

Key decisions and the alternatives considered. Resolves the two `[NEEDS CLARIFICATION]` markers from the
input spec.

## D1 — "Module" maps to feature 011's `CurriculumSection`
**Decision:** Reuse 011's ordered `CurriculumSection` as the module; do not introduce a separate Module
entity. Lessons hang off a section via `sectionId`.
**Why:** 011 already owns ordered sections and the course publish lifecycle; a parallel Module table would
duplicate ordering logic and the parent FK. **Alternative rejected:** a dedicated `Module` aggregate —
needless duplication and a second ordering surface.

## D2 — Prerequisite "satisfied" semantics (resolves NEEDS CLARIFICATION #1)
**Decision:** "Satisfied" = the prerequisite lesson is **formally completed** via the progress capability
(016). The `CompletionPort` returns the learner's completed lesson ids; a lesson is unlocked only when all
its (still-live) prerequisites are in that set. Until 016 ships, the default port returns none, so any
prerequisite locks the dependent lesson.
**Why:** Matches the learner-progress model in 016 and avoids a weaker "viewed/marked" notion that would
let learners skip ahead. **Alternative rejected:** "viewed" — too easy to game; "marked done" — no
authoritative source before 016.

## D3 — Module/lesson deletion policy (resolves NEEDS CLARIFICATION #2)
**Decision:** Lessons are **soft-deleted** (`deletedAt`); deleting a section **cascade-deletes** its
lessons (FK `onDelete: Cascade`), and content blocks cascade with their lesson. A prerequisite pointing at
a since-deleted lesson is **ignored** at evaluation time so it cannot permanently lock a learner.
**Why:** Keeps the curriculum tree consistent on section removal while staying resilient to dangling
references. **Alternative rejected:** blocking deletion when learner activity exists — out of scope here
and better handled by 026 retention.

## D4 — Content blocks as a whole-set replace
**Decision:** Lesson content is set via a single ordered `setBlocks` (PUT) that revalidates and renumbers
positions, reusing block ids where provided. No per-block add/move/remove endpoints.
**Why:** Guarantees contiguous, gap-free order in one transaction and matches the editor's "save the
lesson" UX. **Alternative rejected:** granular per-block CRUD — more round-trips and transient
gap/duplicate states.

## D5 — Asset bytes never enter the authoring flow (FR-006)
**Decision:** `video`/`file` blocks carry only an `assetKey` reference; availability is resolved at publish
time via the `MediaAvailabilityPort` (013). The port returns the subset of keys that are **not** yet
deliverable; default-deny is unnecessary because the default adapter treats all as available until 013
wires the real adapter, after which unknown = unavailable.
**Why:** Keeps the lesson flow free of large payloads and delegates scanning/availability to 013.
**Alternative rejected:** inlining or proxying bytes — violates §16 and bloats this module.

## D6 — Timezone-explicit release as a UTC instant (Art. XV)
**Decision:** `releaseAt` is stored as a UTC instant; the API accepts/returns ISO-8601; null = available
once published. Learner gating compares `releaseAt <= now` against an injected clock.
**Why:** Unambiguous across time zones; deterministic in tests. **Alternative rejected:** storing a local
wall-clock + zone string — error-prone comparisons.

## D7 — Extend 011's publish rule via a content registry
**Decision:** Register a `lesson-content-check` into 011's `CourseContentRegistry` so a course can only
publish when every section has at least one published lesson.
**Why:** Keeps the course publish invariant in 011 while letting 012 contribute the lesson-level
requirement without a circular dependency. **Alternative rejected:** duplicating the publish gate in 012.

## D8 — Prerequisites stored as JSON, cycle-checked in the application layer
**Decision:** `prerequisiteIds` is a JSON string array on Lesson; membership (same course) and acyclicity
(pure DFS over the course's lesson graph) are validated when set.
**Why:** Bounded per lesson; no join table needed at this scale. **Alternative rejected:** a join table —
extra migrations/queries for no benefit here.
