# 051 — Learning Paths & Programs

## Intent

Today the platform tops out at the single course. A learner enrolls in a course (015), works
through its lessons (012), progress is tracked (016) with a one-time course-completed latch (034),
and a per-course certificate is issued (020). There is **no higher-order curriculum**: no way to
say "these five courses, in this order, form the Data Analyst track", no cross-course prerequisite
("you can't start Advanced SQL until you finish SQL Basics"), no competency/skill map across
courses, and no single credential that spans a multi-course program. Confirmed by inspection: no
Program / LearningPath / Competency / Track / Skill model exists anywhere in the API modules or the
database schema; prerequisites in 012 are strictly lesson-to-lesson **within one course**, and
certificates in 020 are strictly **per-course**.

This slice introduces the **program/track** as a first-class, higher-order curriculum.

## Capabilities to build

- **Program (track):** an authored, ordered set of existing published courses, owned by an
  organization, with its own draft→published lifecycle.
- **Cross-course prerequisites:** declare that a course inside a program requires completion of one
  or more earlier courses in the same program before a learner may start it (gating across course
  boundaries, not within a single course).
- **Competency / skill mapping:** define skills/competencies and map each to the course(s) that
  teach them, so a program can be described by the competencies it confers and a learner can see
  which competencies they have earned.
- **Program enrollment:** a learner enrolls in a program; the system establishes (or reuses) the
  per-course enrollments that membership implies, honoring the gating order.
- **Program progress:** composed from per-course completion (016/034) — how many courses done, the
  overall share complete, and which course is next/unlocked.
- **Program-completion certificate:** one verifiable credential spanning the whole program, issued
  exactly once when every required course is complete — distinct from the per-course certificates
  of 020.
- **Course gating on prerequisite-course completion:** a learner cannot start/enroll a gated course
  until its prerequisite courses are complete; the program presents the next unlocked course.

## Dependencies / composition

- 011 courses (the ordered members), 012 lessons (in-course prerequisites — analogous but distinct),
  015 enrollments (per-course access the program composes), 016 progress + 034 course-completed
  event (the completion signal program progress and gating consume), 020 certificates (per-course
  credential; this slice adds a spanning one).
- New module. Reuses the course-completed latch as the single source of truth for "course done".

## Open questions

- Does program completion require **all** member courses, or can a program mark some courses
  optional / require N-of-M?
- When a learner enrolls in a program, are per-course enrollments **auto-created up front**, or
  created lazily as each course unlocks?
- Is the cross-course prerequisite graph free-form (a course depends on any earlier set) or strictly
  the linear program order?
- If a course is later removed from a program (or unpublished) after learners have completed it,
  does that affect their program progress / already-issued spanning certificate?

## Implements

PATHS; satisfies Articles II, IV, X, XIV, XV.
