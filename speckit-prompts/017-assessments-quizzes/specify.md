Instructors create quizzes and assessments that belong to a course, build them from several kinds of questions, set a deadline that is correct for every learner's local time, and define how learners are allowed to attempt them; learners can then take a timed assessment and have their answers captured for later evaluation — so that a course can measure what learners have actually learned.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an instructor, I want to author an assessment attached to one of my courses with a title, instructions, and a set of questions of different kinds, so that learners have something meaningful to take.
    Acceptance (Given/When/Then):
    - Given I own a course, when I create an assessment and add at least one question, then the assessment is saved as a draft tied to that course and shows the total number of questions and total available points.
    - Given a draft assessment, when I add a single-choice, multiple-choice, true/false, short-text, or long-text question with its prompt and point value, then the question is stored in the assessment with a stable position and its point value counts toward the total.
    - Given a choice-based question, when I save it without marking any correct option, then the system prevents me and explains that a gradable choice question needs at least one correct option.
- P2: As an instructor, I want to set a deadline and attempt rules (time limit, number of allowed attempts, and whether questions/options are shuffled), so that the assessment is fair and consistent for everyone.
    Acceptance (Given/When/Then):
    - Given I set a deadline, when I enter a date and time, then the system records the exact moment unambiguously and every learner sees that same moment expressed in their own local time.
    - Given I set a time limit of N minutes and a maximum of K attempts, when I publish, then learners may begin only while the deadline has not passed and may start no more than K separate attempts.
    - Given shuffle is enabled, when two different learners open the same assessment, then each sees the questions (and the options within choice questions) in an independently randomized order while the set of questions is identical.
- P3: As a learner, I want to take a timed assessment and move freely between questions before finishing, so that I can answer at my own pace within the allowed time.
    Acceptance (Given/When/Then):
    - Given a published assessment I am eligible for and the deadline has not passed, when I start an attempt, then a countdown begins from the configured time limit and I can navigate between all questions, see which are answered, and review before finishing.
    - Given an in-progress attempt, when the time limit elapses, then no further answers are accepted and the attempt is closed automatically with whatever was answered.
    - Given I have already used all allowed attempts, when I try to start another, then the system refuses and tells me no attempts remain.

Functional requirements:
- FR-001: The system MUST let an instructor create an assessment that belongs to exactly one course the instructor owns, with a title, optional instructions, and a draft/published state.
- FR-002: The system MUST support questions of at least these kinds: single-choice, multiple-choice, true/false, short free-text, and long free-text. [NEEDS CLARIFICATION: is any additional kind (numeric, matching, fill-in-the-blank, file-upload) in scope for the first release?]
- FR-003: The system MUST let an instructor add, edit, reorder, and remove questions while the assessment is a draft, each question carrying a prompt, a point value, and (for choice kinds) its options and which option(s) are correct.
- FR-004: The system MUST prevent a choice-based question that is intended to be auto-evaluable from being saved without at least one correct option.
- FR-005: The system MUST compute and expose the total number of questions and the total available points for an assessment.
- FR-006: The system MUST let an instructor set a single deadline for an assessment and MUST record that deadline as an unambiguous moment in time, presenting it to each person in that person's own local time.
- FR-007: The system MUST let an instructor define attempt rules: an optional time limit, a maximum number of attempts, and whether questions and choice options are shuffled per learner.
- FR-008: The system MUST prevent publishing an assessment that has no questions or whose total available points is zero, and MUST explain what is missing.
- FR-009: The system MUST allow a learner to start an attempt only when the assessment is published, the learner is eligible for the course, the deadline (if any) has not passed, and the learner has remaining attempts.
- FR-010: The system MUST run a per-attempt countdown from the configured time limit and MUST stop accepting answers once the time limit elapses, closing the attempt with whatever was captured.
- FR-011: The system MUST let a learner navigate freely among questions within an in-progress attempt and see which questions are answered and which remain.
- FR-012: The system MUST capture each learner's answers during an attempt so they are available for later evaluation, without revealing correct answers during the attempt.
- FR-013: The system MUST treat starting an attempt and finishing an attempt as safe to repeat, so that a duplicate request never creates a second attempt or a second submission.
- FR-014: The system MUST present assessment instructions, question prompts, and on-screen labels in the learner's chosen language where translations are available, falling back gracefully otherwise.
- FR-015: The system MUST keep every assessment, question, and attempt isolated to the organization that owns the course, with no cross-organization visibility. [NEEDS CLARIFICATION: late-attempt policy — are attempts begun before the deadline allowed to finish after it, or hard-stopped at the deadline?]

Key entities (plain-language business concepts, with key attributes/relationships):
- Assessment: a quiz or test belonging to one course; has a title, instructions, draft/published state, a deadline, attempt rules, an ordered set of questions, a total question count, and a total available points value.
- Question: one item within an assessment; has a kind, a prompt, a point value, a position, and (for choice kinds) options and a record of which are correct.
- Attempt rules: the constraints governing how an assessment may be taken — time limit, maximum attempts, and shuffle settings for questions and options.
- Deadline: the moment an assessment is due, recorded unambiguously and shown to each person in their own local time.
- Attempt: one learner's timed engagement with an assessment; has a start moment, a deadline derived from the time limit, an in-progress/closed state, and the captured answers; counts against the learner's allowed attempts.
- Answer: a learner's response to one question within an attempt, captured for later evaluation.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: An instructor can author and publish an assessment with at least 5 questions across at least 3 question kinds in under 10 minutes without leaving the authoring screen.
- SC-002: A deadline set by an instructor is shown to learners in 2 different time zones such that both see the same absolute moment, with 0 cases of a learner seeing a deadline that differs from the instructor's intended moment.
- SC-003: When the time limit elapses during an attempt, the attempt is closed and stops accepting answers within 2 seconds in at least 99% of cases.
- SC-004: A learner is never able to start more than the configured maximum number of attempts, verified across 100 rapid repeated start requests producing at most the allowed number of attempts.
- SC-005: With shuffle enabled, 2 different learners receive question orders that differ in at least 90% of side-by-side comparisons while always containing the identical set of questions.
- SC-006: 0 attempts can be started after an assessment's deadline has passed.
- SC-007: Assessment instructions and labels appear in the learner's selected language for at least the 2 launch languages, with a graceful fallback in 100% of untranslated cases.

Assumptions:
- Assumes feature 011 (Courses management) is already delivered (provides the course an assessment attaches to, ownership, and the draft→published lifecycle pattern).
- Assumes feature 012 (Lessons & content) is already delivered (provides the curriculum structure an assessment can be placed within and shared content-block conventions).
- Assumes feature 007 (Internationalization & localization) is already delivered (provides language selection, per-person time-zone rendering, and the store-absolute-moment / show-local-time policy used by the deadline).
- Assumes a separate later feature owns capturing and evaluating the final submission and grading; this feature stops at authoring, attempt rules, taking a timed attempt, and capturing answers.
- Assumes eligibility to take an assessment is determined by enrollment/access provided by a later feature; until then, course ownership and membership suffice.
- Defaults pending confirmation: a single deadline per assessment (not per-learner extensions); attempts default to a maximum of 1 with no time limit unless configured; shuffle defaults to off. Open questions are flagged inline as [NEEDS CLARIFICATION: …].

Implements ASMT; satisfies Articles II, XV.
