Bring assessment authoring and grading to LMS-grade depth. Today an assessment owns its
questions inline (017), supports only four objective question types (mcq_single, mcq_multi,
true_false, short_text), and is scored all-or-nothing by set-equality with a single overall
manual override and a free-form comment (019). There is no reusable question library, no
randomized pools, no rich question types, and no structured rubric. This slice closes those gaps.

Capabilities to build:
- Org-scoped reusable question bank / item library: instructors and authors create, tag, and
  organize questions independent of any single assessment, scoped to the organization.
- Item reuse: a banked item can be pulled into many assessments without copy-paste; edits to a
  banked item have a defined effect on assessments that already use it.
- Question pools with randomized selection: an assessment section can draw N questions at random
  from a pool/tag so each learner sees a different but comparable form.
- Additional question types beyond the current four: long-text, numeric (with tolerance/range),
  matching (pair left↔right), fill-in-the-blank (one or more blanks), and file-upload.
- Rubric definition: a structured grid of criteria × performance levels, each level carrying
  points, reusable across assessments and items.
- Rubric-based manual grading: a grader scores a submission against rubric criteria (per-criterion
  level + comment) instead of only an overall number, producing the earned score from the rubric.
- Partial-credit & weighted scoring: replace all-or-nothing — multi-select earns proportional
  credit, numeric within tolerance is correct, criteria/questions can be weighted — so the overall
  result reflects how much was right, not just whether everything was right.

Dependencies:
- Extends 017 (assessments & quizzes) — questions, point values, draft→published, take view.
- Extends 019 (grading-workflows) — auto-scoring, manual override, idempotent grading, audit.
- Relates to 018 (submissions) — captured answers (AnswerEntry) that rubric/partial scoring reads.
- Org scope from 006 (tenancy); authoring authz from 008; i18n from 007 for localized prompts.

Open questions:
- Do banked-item edits propagate live to assessments already using them, or are items snapshotted
  at insertion time (versioning)?
- Are pools resolved (sampled) once per attempt at start, and fixed thereafter, or re-sampled?
- Is file-upload graded purely by rubric/manual (no auto-score), and what file constraints apply?
- Per-question partial-credit rule: exact per-type policy (multi-select proportional vs negative
  marking; numeric tolerance form; fill-in-the-blank per-blank credit)?
- Is a rubric required for manual grading of subjective items, or still optional free-form?
