A learner submits an assessment — typed answers and/or uploaded files — and the platform captures that submission exactly once, records what was answered, and treats it as the single, durable record of the learner's attempt, so that a submission always exists before anyone can grade it, resubmission follows the assessment's attempt rules, and a learner who taps submit twice never loses work or creates duplicates.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to submit my answers to an assessment I am taking, so that my work is captured and ready to be graded.
    Acceptance (Given/When/Then):
    - Given I have an open attempt at an assessment for a course I am enrolled in, When I submit my answers before the due time and within the attempt's time limit, Then a submission is created in a submitted state, my captured answers are stored against it, and I see a confirmation showing what was submitted and when.
    - Given I have already submitted this attempt, When I submit it again with the same submit request, Then no second submission is created, my first submission is unchanged, and I see the same confirmation.
    - Given the assessment's due time has passed or my attempt's time limit has elapsed, When I try to submit, Then the request is refused with a clear, machine-readable reason unless late submission is permitted, and no submission is created when it is refused.
- P2: As a learner, I want to submit files as part of my answer (for example a document or image for an assignment-style question), so that I can hand in work that is not just typed text.
    Acceptance: Given a question that accepts a file answer, When I attach a file that has been uploaded and cleared as safe and I submit, Then the file is recorded as my answer for that question; Given the attached file has not yet cleared its safety check, When I submit, Then the submission is refused or held until the file is confirmed safe, and an unsafe file is never accepted as an answer.
- P3: As a learner, I want to resubmit an assessment when the rules allow more than one attempt, so that I can improve on a previous submission within the permitted limits.
    Acceptance: Given the assessment allows N attempts and I have used fewer than N, When I start and submit a new attempt, Then a new submission is created and the previous one is retained as history; Given I have used all permitted attempts, When I try to submit again, Then the request is refused with a clear reason and no new submission is created.

Functional requirements:
- FR-001: The system MUST allow a learner to submit an assessment only for an assessment belonging to a course the learner is currently enrolled in, refusing the submission otherwise.
- FR-002: The system MUST capture a submission exactly once per attempt: repeated identical submit requests for the same attempt MUST produce at most one submission and MUST return the same result without altering the first.
- FR-003: The system MUST record, for each submission, the learner, the assessment, the attempt it belongs to, the organization, the moment it was submitted, and the captured answers.
- FR-004: The system MUST store a captured answer appropriate to each question type — for example a chosen option (or options) for choice questions, typed text for text questions, and a reference to a cleared file for file-answer questions. [NEEDS CLARIFICATION: the exact set of question types in scope for capture, inherited from the assessment feature.]
- FR-005: The system MUST guarantee that a submission exists and is in a final submitted state before it can be graded; nothing may grade an attempt that has not been submitted.
- FR-006: The system MUST prevent submission after the assessment's due time or after the attempt's time limit has elapsed, unless the assessment's late-submission policy explicitly permits it, in which case a late submission MUST be marked as late. [NEEDS CLARIFICATION: the late-submission policy — disallowed, allowed with a penalty, or allowed within a grace window, and who configures it.]
- FR-007: The system MUST enforce the assessment's resubmission rules: it MUST refuse a new submission once the permitted number of attempts has been used, and MUST retain prior submissions as history rather than overwriting them. [NEEDS CLARIFICATION: the resubmission policy — single attempt, fixed maximum attempts, or unlimited until due — and whether the latest or highest attempt is the one that counts.]
- FR-008: The system MUST accept a file as an answer only after that file has been confirmed safe, and MUST never accept a file that has failed or not yet completed its safety check.
- FR-009: The system MUST reject any submission whose answers do not conform to the assessment's structure (for example an answer to a non-existent question, or a malformed answer) with a clear, machine-readable reason, and MUST not create a partial submission when it rejects.
- FR-010: The system MUST ensure each submission belongs to exactly one organization and MUST never allow a person in one organization to read, alter, or submit within another organization's assessments.
- FR-011: The system MUST make a learner's own submitted answers and submission status visible to that learner, and MUST make submissions visible only to those authorized for that assessment's course.
- FR-012: The system MUST treat a submission's content as final once submitted: after submission, the captured answers for that attempt MUST NOT be changed; corrections happen only through a permitted new attempt.
- FR-013: The system MUST announce that a submission has been received so that downstream activities (such as grading and notifications) can react, without the submission flow depending on those activities completing.
- FR-014: The system MUST consent-gate any submission flow that captures a person's personal data, refusing the flow when the required consent is absent.
- FR-015: The system MUST record the timing of a submission relative to the due time in the learner's own time zone so that on-time versus late status is determined correctly regardless of where the learner is.

Key entities (plain-language business concepts, with key attributes/relationships):
- Submission: the durable record of one learner's handed-in attempt at one assessment within one organization; has a state (submitted, late, voided), the moment it was submitted, and the set of captured answers; never graded before it exists; retained as history when superseded by a later attempt.
- Attempt: a single permitted try at an assessment by a learner, governed by the assessment's attempt rules (how many tries, time limit, due time); a submission belongs to exactly one attempt.
- Captured Answer: the learner's response to one question, stored in a form suited to that question's type (a selected option, typed text, or a reference to a cleared file); belongs to one submission.
- File Answer: a reference to a previously uploaded, safety-cleared file used as the answer to a file-answer question; usable only once the file is confirmed safe.
- Submission Receipt: the confirmation a learner receives showing what was submitted and when, returned identically on safe retries of the same submit request.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: Submitting the same attempt at least 3 times in quick succession results in exactly 1 submission, with no lost or duplicated answers.
- SC-002: 100% of grading attempts find a submission already in place; across the full test suite, 0 attempts are graded before a submission exists.
- SC-003: 100% of submission attempts made after the due time or after the time limit elapses are refused (or recorded as late where the policy allows), and 0 such submissions are silently accepted as on-time.
- SC-004: 0 file answers are accepted from files that have not been confirmed safe across the full test suite.
- SC-005: 0 cross-organization submission reads or writes succeed across the full test suite.
- SC-006: 95% of submit actions for typed answers complete and return a confirmation within 2 seconds.
- SC-007: After submission, 100% of attempts to alter the already-submitted answers for that attempt are refused.
- SC-008: A learner can review exactly what they submitted, and when, in no more than 2 steps from their assessment.

Assumptions:
- Assumes feature 017 (assessments & quizzes) is already delivered (provides the assessment definitions, question types, attempt rules, time limits, and time-zone-aware due dates the submission flow must honor).
- Assumes feature 015 (enrollment & access) is already delivered (provides the enrollment check that confines submission to enrolled learners and the organization scoping of access).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides reliable announcement of received submissions to downstream activities without coupling them into the submit path).
- Assumes feature 013 (files & media) is already delivered (provides safe, safety-scanned file uploads that file answers reference; a file is usable as an answer only once confirmed safe).
- Assumes feature 001 (API platform) is already delivered (provides safe-retry handling, the typed error model, rate limiting, pagination/versioning, and the audit-write contract) and feature 009 (consent & compliance) for consent-gating personal-data capture.
- Default policy until clarified: a single attempt with on-time-only submission; the resubmission, late-submission, and per-question-type capture questions are flagged above as [NEEDS CLARIFICATION].

Implements SUB; satisfies Articles II, X, XVIII.
