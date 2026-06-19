# Research: Assessments & Quizzes

**Feature ID:** `017-assessments-quizzes`

Key decisions made while building the slice and the alternatives considered. Grounded in the actual
implementation.

## D1 — Scope: authoring + take view; attempt lifecycle deferred
**Decision:** This module ships assessment/question authoring, attempt rules, the timezone-aware
deadline, publish/unpublish, and an enrolled-learner take view. The timed-attempt lifecycle (start,
countdown, finish, answer capture) is owned by **018-submissions**, and grading by **019**.
**Why:** keeps a single write model for a learner's submission in 018; 017 stays a pure authoring +
read-model surface.
**Rejected:** building attempts/AnswerCapture in 017 — would split submission ownership across two
modules and duplicate the eligibility/deadline guards.

## D2 — Question kinds
**Decision:** four kinds — `mcq_single`, `mcq_multi`, `true_false`, `short_text`. `validateQuestion`
enforces shape per kind (single-choice exactly one correct index; multi ≥1; true_false 0/1; short_text
≥1 acceptable string).
**Why:** covers auto-gradable choice questions plus a free-text kind 019 can grade case/trim-insensitively.
**Rejected / deferred:** `long_text`, numeric, matching, fill-in-the-blank, file-upload — flagged
[NEEDS CLARIFICATION] in the source prompt; not in the MVP slice.

## D3 — Options & correct answers stored as JSON on Question
**Decision:** `options` and `correctAnswers` are JSON columns on `Question`; no separate `QuestionOption`
table.
**Why:** options are small, always loaded with the question, never queried independently.
**Rejected:** a child `QuestionOption` table — adds joins/migrations for no query benefit at this scale.

## D4 — Attempt rules embedded on Assessment
**Decision:** `timeLimitMinutes`, `maxAttempts`, `shuffle`, `dueAt` are columns on `Assessment`.
**Why:** rules are 1:1 with the assessment and always read together.
**Rejected:** a separate `AttemptRules` aggregate/table — a join with no independent lifecycle.

## D5 — Timezone-correct deadline
**Decision:** `dueAt` is a stored UTC instant; clients render it in the viewer's IANA zone (feature 007).
The take view also returns a `closed` flag (`dueAt <= now`).
**Why:** store-absolute / show-local is the constitution's i18n policy (Art. XV); avoids ambiguity across
zones (SC-002).
**Rejected:** storing wall-clock + offset, or a dedicated VO class in this slice — the column + boundary
conversion (controller parses the ISO date string) is sufficient.

## D6 — Answer-key confidentiality
**Decision:** two projections — `authorView` (includes `correctAnswers`) and `learnerView` (strips them).
The learner view is reachable only for a published assessment by an enrolled learner.
**Why:** correct answers must never be serialized to a learner mid-flight (Art. V); proven by an
invariant test asserting `correctAnswers` is absent.
**Rejected:** a single DTO with conditional field omission — easier to leak; two explicit projections are
safer.

## D7 — Authorization composition
**Decision:** author actions reuse `CoursesService.get` (owner/admin) by loading the assessment then
authorizing on its `courseId`; the learner take reuses `EnrollmentsService.isEnrolled`.
**Why:** single source of truth for course ownership and enrollment; no duplicated policy logic.
**Rejected:** a bespoke policy in this module — would drift from the courses/enrollments rules.

## D8 — Publish invariant scope
**Decision:** publish requires ≥1 question. A "total points > 0" gate from the source plan was not added.
**Why:** ≥1 question is the load-bearing guard; points default to 1, so a single question already implies
non-zero points in practice.
**Open:** a strict points>0 gate could be added if zero-point questions become allowed.
