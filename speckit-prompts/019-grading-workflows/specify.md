Submissions are turned into grades — automatically where the question type allows and through a human review-and-finalize workflow otherwise — so that learners reliably receive accurate, finalized results for their work; an instructor may grade only submissions belonging to their own courses, grading keeps up under high submission volume, a grading job that gets stuck can be retried without producing duplicate or wrong results, and only a grade that has been finalized becomes visible to the learner.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an instructor, I want a submission to be graded automatically wherever its question type can be scored objectively, so that learners get fast results and I only spend time on the parts that need judgment.
    Acceptance (Given/When/Then):
      - Given a received submission to one of my courses containing only objectively-scorable answers, When grading runs, Then each answer is scored against its correct answer, an overall result is computed, and the grade is recorded in an un-finalized (draft) state ready for my review.
      - Given a submission that does not yet exist (was never received), When anything attempts to grade it, Then grading is refused and no grade is created.
      - Given the same submission is sent for grading more than once (for example after a retry), When grading runs again, Then exactly one grade results and its value is unchanged — grading produces the same outcome no matter how many times it is run.
- P2: As an instructor, I want to manually grade the answers that cannot be scored automatically and then finalize the grade, so that learners receive a complete, deliberate result and can see it.
    Acceptance (Given/When/Then):
      - Given a submission to my own course with answers requiring judgment, When I open it for grading, Then I can assign points (optionally guided by a rubric), add feedback, and save my work without yet releasing it to the learner.
      - Given a draft grade I have reviewed, When I finalize it, Then the grade becomes the official result, is recorded as finalized, and becomes visible to the learner; the learner cannot see it before finalization.
      - Given a submission belonging to a course I do not own, When I attempt to grade or finalize it, Then the action is refused.
- P3: As an instructor or administrator, I want to see the grading queue, retry a grading job that got stuck or failed, and request a regrade of an already-finalized result, so that nothing remains ungraded and genuine errors can be corrected with a clear trail.
    Acceptance (Given/When/Then):
      - Given grading jobs in progress, failed, or waiting, When I view the grading queue for my courses, Then I see each item's status, how long it has waited, and how many attempts it has had.
      - Given a grading job that has failed or stalled, When I retry it, Then it is re-attempted safely and still results in at most one grade for the submission with no double-scoring.
      - Given a finalized grade, When an authorized person requests a regrade, Then a new grading pass is performed under the regrade policy, the change is recorded, and the learner sees the corrected, re-finalized result. [NEEDS CLARIFICATION: who may request a regrade, and is the prior finalized grade preserved as history or replaced?]

Functional requirements:
- FR-001: The system MUST NOT create or compute a grade for a submission that has not been received; a grade may exist only for an existing submission.
- FR-002: The system MUST automatically score every answer whose question type can be objectively evaluated, comparing it to the defined correct answer and computing an overall result for the submission. [NEEDS CLARIFICATION: exact set of question types that are auto-gradable versus manual-only, and the partial-credit/weighting rule per type?]
- FR-003: The system MUST record each computed grade initially as a draft (un-finalized) result that is not visible to the learner.
- FR-004: The system MUST allow the owning instructor (and an organization administrator) to manually assign points and feedback to answers that require human judgment, optionally guided by a scoring rubric. [NEEDS CLARIFICATION: is a structured rubric required for manual grading or optional free-form scoring with feedback?]
- FR-005: The system MUST allow an authorized grader to finalize a draft grade, after which it becomes the official result.
- FR-006: The system MUST make a grade visible to the learner only after it has been finalized, and never before.
- FR-007: The system MUST restrict grading, finalizing, and regrading to the instructor who owns the submission's course (and organization administrators), and MUST refuse these actions for anyone else.
- FR-008: The system MUST process grading work without blocking or slowing the act of submitting, and MUST continue to make progress when many submissions arrive at once.
- FR-009: The system MUST be safe to re-run for the same submission: repeated grading attempts MUST result in exactly one grade with an unchanged value (no duplicate grades, no double-counted points).
- FR-010: The system MUST allow an authorized person to view the grading queue for their courses, showing each item's status, waiting time, and number of attempts.
- FR-011: The system MUST allow an authorized person to retry a grading job that has failed or become stuck, and the retry MUST not create a second grade or alter an already-correct result.
- FR-012: The system MUST support requesting a regrade of a finalized grade and MUST record that a change was made, the new result, and that the learner-visible result is updated accordingly. [NEEDS CLARIFICATION: regrade policy — automatic re-score, manual re-review, or either; and what triggers it.]
- FR-013: The system MUST raise an announcement that a grade has been calculated/finalized, so that other parts of the platform (such as notifications, progress, and certificates) can react without grading contacting them directly.
- FR-014: The system MUST ensure every grade belongs to exactly one organization and MUST never expose or allow modification of a grade across organizations.
- FR-015: The system MUST record sensitive grading actions (finalization, regrade, retry, score override) so they can later be reviewed.
- FR-016: The system MUST not lose grading work: a submission accepted for grading MUST eventually reach a recorded grade or a visibly-failed state that can be retried.

Key entities (plain-language business concepts, with key attributes/relationships):
- Grade: the result computed for one submission; belongs to exactly one organization; references the submission, the learner, and the course; carries per-answer scores, an overall result, optional feedback, and a state (draft → finalized, with regraded history). A submission has at most one current grade.
- Grading task: a unit of grading work for one submission, with a status (waiting, in progress, succeeded, failed), an attempt count, and a waiting time; the basis of the grading queue and of retries.
- Scoring rubric: an optional structured guide of criteria and point allocations used to make manual grading consistent.
- Grade finalization: the deliberate act that turns a draft grade into the official, learner-visible result.
- Grade-calculated announcement: the business notification that a grade has been finalized, consumed by other capabilities (notifications, progress, certificates) rather than produced for direct use.
- Regrade: a recorded re-evaluation of a finalized grade that updates the learner-visible result while preserving evidence that a change occurred.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: 0 grades ever exist for a submission that was never received.
- SC-002: 100% of submissions composed entirely of objectively-scorable answers receive a computed draft grade automatically, with no manual step required.
- SC-003: A single submission results in exactly 1 current grade even when grading is run or retried up to 5 times in quick succession.
- SC-004: 0 grades are visible to a learner before they are finalized.
- SC-005: 100% of attempts by a non-owning, non-administrator user to grade, finalize, retry, or regrade are refused.
- SC-006: Under a burst of 1,000 submissions arriving within 1 minute, 95% receive a draft grade within 2 minutes and submitting is never delayed by grading.
- SC-007: A stuck or failed grading task can be retried and reach a recorded grade or visible-failed state, with 0 duplicate grades produced, in 100% of retries.
- SC-008: 0 grades are ever visible to, attributable to, or modifiable by an organization other than the one that owns them.
- SC-009: An instructor can locate a specific item in the grading queue and open it for manual grading in 3 steps or fewer.

Assumptions:
- Assumes feature 018 (submissions) is already delivered (provides received submissions and the safety invariant that a submission cannot be graded before it exists — grading consumes this and never creates a grade for a non-existent submission).
- Assumes feature 017 (assessments & quizzes) is already delivered (provides question types, correct answers, attempt rules, and the basis for which answers are objectively scorable versus manual).
- Assumes feature 015 (enrollment & access) is already delivered (links a submission to a learner's enrollment so the right learner is graded and notified).
- Assumes feature 016 (progress tracking) is already delivered (consumes finalized grades to advance completion where graded work counts toward completion).
- Assumes feature 008 (auth, identity & authorization) is already delivered (provides the instructor role, ownership/resource-scoped checks restricting grading to the grader's own courses, and administrator override).
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization a grade is scoped to and the tenant context).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the reliable background-work mechanism that runs grading off the submission path, the retry/recovery of stuck work, and the announcement mechanism used to broadcast a calculated/finalized grade).
- Assumes feature 013 (files & media) is already delivered (provides safe access to any uploaded files within a submission that a grader must review).
- Hard-gate assumption: this feature is started only once the safety-invariant suite for features 015–018 is green, because grading depends on those invariants holding (enrollment-one-tenant and no-grade-before-submission).
- Default assumption pending clarification: a learner sees only a finalized grade; a regrade replaces the learner-visible result while a record that a change occurred (and by whom) is retained; auto-gradable types are those with a single defined correct answer (e.g. selection-style questions) and free-text/file answers are manual.

Implements GRD; satisfies Articles II, VII, XII.
