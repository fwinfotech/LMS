Instructors and course-owning admins need a teaching cockpit: a single place to see who is in a
course, how each learner is doing across every assessment, and how the cohort as a whole is
progressing — composed from data the platform already holds rather than introducing new sources of
truth.

This slice gives a course's owning instructor (and an organization admin) four read views, all scoped
to courses they teach/own:

Capabilities to build:
- Course roster: the list of learners enrolled in a given course (active and withdrawn), with each
  learner's identity, enrollment status, the moment they enrolled, and a per-learner course-progress
  figure. Closes the admin/instructor course-roster gap that 015 explicitly deferred.
- Gradebook grid: a roster (learners) × assessments matrix. Each cell shows that learner's standing on
  that assessment — not-attempted / submitted-awaiting-grade / graded (earned vs maximum). One row per
  learner, one column per published assessment of the course.
- Cohort progress dashboard: for one course, the distribution of learner course-progress (e.g. how many
  learners are at 0%, partway, or 100%), the count completed, the average/median progress, and a count
  of not-yet-started / stalled learners — a teacher-facing view of cohort standing that 016 deferred.
- Per-learner progress drill-down: for one learner in one course, their course-progress percentage,
  completed-vs-total countable lessons, completed-lesson list, and their per-assessment grade/status —
  the single-learner intervention view.
- Export: a downloadable tabular file of the gradebook (and/or roster) whose rows match the on-screen
  figures for the same course, scope, and authorization.
- Authorization: an instructor sees only courses they own; an organization admin sees any course in
  their organization; a learner reaches none of these views. Every figure reflects only the viewer's
  own organization.
- Efficient read paths: all four views are read-only aggregates over existing enrollment, progress,
  completion, and grade data, run off the everyday transactional path so they never slow enrolling,
  submitting, grading, or content viewing.

Extends / depends on:
- 027 (analytics & reporting) — extends it from per-course aggregate completion to a per-learner roster
  and gradebook; reuses the instructor-owns-course / org-admin scoping and off-transactional-path reads.
- 015 (enrollments & access) — the roster of who is enrolled (015 deferred the admin course-roster list).
- 016 (progress tracking) + 034 (course-completed event) — per-learner course-progress and the
  authoritative completion fact (016 deferred any teacher/cohort-facing view).
- 019 (grading workflows) — grades carried on each submission (earned/maximum/feedback/graded-flag),
  read per learner per assessment; the web grading console (feature 041) is the write-side analog.

Open questions:
- Does the gradebook include withdrawn learners by default, or only active enrollments (with withdrawn
  shown on request)?
- How is an "overall course grade" defined across assessments — simple points total, average, weighted,
  or no roll-up (cells only) in this slice?
- What signal flags a learner as "at-risk" / "stalled" in the cohort dashboard — pure inactivity,
  behind-pace, or omitted from this slice?
- Are learner names/emails (personal data) shown in the export, or is the export limited to figures
  with pseudonymous identifiers?

Suggested capability tag: GRADEBOOK. Suggested satisfies-Articles: IV, V, IX, X, XIX.
