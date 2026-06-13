As a learner works through a course's lessons, the system records what they have completed, computes how far they are through the course and whether they have finished it, and lets them resume exactly where they left off and view their standing — so learners always know their progress and the platform has a trustworthy record of who has completed what.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want my completion of each lesson to be recorded as I finish it, so that I have a reliable record of what I have done in a course.
    Acceptance (Given/When/Then):
    - Given I am enrolled in a course and viewing a lesson, When I meet that lesson's completion condition, Then the lesson is recorded as completed for me with the moment it happened.
    - Given a lesson I have already completed, When the same completion is recorded again, Then my record is unchanged — there is no duplicate completion and no later timestamp overwrites the first.
    - Given a lesson in a course I am not enrolled in, When a completion is recorded for me against it, Then it is refused.
- P2: As a learner, I want to see how far I am through a course and whether I have finished it, so that I can gauge my standing and stay motivated.
    Acceptance (Given/When/Then):
    - Given I have completed some of a course's countable lessons, When I view the course, Then I see my progress as a share of the course completed and a count of lessons done versus total.
    - Given I have satisfied the course's completion criteria, When my progress is computed, Then my status for that course shows as completed with the moment criteria were met.
    - Given the course's content changes (lessons added or removed), When my progress is next computed, Then it reflects the current set of countable lessons rather than a stale total.
- P3: As a learner, I want to resume a course where I left off and review my progress across all my courses, so that I can pick up quickly and track everything in one place.
    Acceptance (Given/When/Then):
    - Given I have partly progressed through a course, When I return to it, Then I am pointed to the next uncompleted lesson in the intended order.
    - Given I am enrolled in several courses, When I open my progress overview, Then I see each course with its progress share and completion status.
    - Given progress that was captured while I was offline and later submitted, When it is ingested, Then it is merged into my record without creating duplicates or losing earlier completions.

Functional requirements:
- FR-001: The system MUST record, for an enrolled learner, the completion of an individual lesson together with the moment it was completed.
- FR-002: The system MUST treat repeated recordings of the same learner completing the same lesson as a single completion, never creating duplicates and never overwriting the original completion moment.
- FR-003: The system MUST refuse to record a lesson completion for a learner who is not enrolled in the course that contains the lesson, or whose access to that content is not in effect.
- FR-004: The system MUST define, per content type, what counts as "complete" for a lesson, and MUST only record completion once that condition is met. [NEEDS CLARIFICATION: per content type — text marked done, video watched to a threshold (e.g. ≥90%), file opened/downloaded, embedded resource acknowledged — confirm the rule and any watch-threshold for each.]
- FR-005: The system MUST compute a learner's progress through a course as the share of that course's countable lessons the learner has completed, expressed as a whole-number percentage from 0 to 100.
- FR-006: The system MUST determine which lessons in a course are "countable" toward progress, excluding lessons that are not published, not released, or otherwise not required for completion.
- FR-007: The system MUST evaluate a course's completion criteria for a learner and, when satisfied, record the learner's status for that course as completed together with the moment criteria were met. [NEEDS CLARIFICATION: completion-criteria formula — all countable lessons complete, a minimum share (e.g. 100% vs ≥80%), or instructor-defined required lessons only?]
- FR-008: The system MUST recompute a learner's progress so that it reflects the current set of countable lessons whenever course content changes, never reporting a stale total or a percentage above 100.
- FR-009: The system MUST never reduce a learner's recorded completions or revert a course already marked completed solely because the course's lesson set changed, while still keeping the reported percentage accurate against the current total.
- FR-010: The system MUST let a learner resume a course by identifying the next uncompleted, available lesson in the intended order.
- FR-011: The system MUST let a learner view their progress and completion status for a single course and across all courses they are enrolled in.
- FR-012: The system MUST accept progress captured while a learner was offline and merge it into the learner's record idempotently, so that re-submitting the same captured completions has no additional effect and earlier completions are preserved. [NEEDS CLARIFICATION: offline-capture expectation and conflict policy couple with feature 032 — confirm whether offline ingestion is in scope for this release or stubbed behind a port.]
- FR-013: The system MUST scope every progress and completion record to exactly one organization and to the specific enrollment it belongs to, and MUST NOT expose or combine progress across organizations.
- FR-014: The system MUST make a learner's own progress visible to that learner and to authorized instructors and administrators for the relevant course, and MUST NOT expose one learner's progress to another learner.
- FR-015: The system MUST expose, for use by other capabilities, a trustworthy signal of whether a learner has met a course's completion criteria, so that downstream issuance (such as certificates) can rely on it without re-deriving it.

Key entities (plain-language business concepts, with key attributes/relationships):
- Lesson completion: a record that a specific learner completed a specific lesson at a specific moment, tied to the learner's enrollment and to one organization; exists at most once per learner-and-lesson.
- Course progress: a learner's standing in a course — the share completed, the count of completed versus countable lessons, the completion status, and (when completed) the moment criteria were met; tied to one enrollment and one organization.
- Completion criteria: the rule that decides when a course counts as completed for a learner (for example, a required share of countable lessons or a set of required lessons).
- Countable lesson set: the lessons in a course that count toward progress at a given time, derived from which lessons are published, released, and required.
- Resume point: the next uncompleted, available lesson in a course for a learner, used to continue where they left off.
- Offline progress submission: a batch of completions captured while a learner was disconnected, presented later for idempotent merging into their record.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: A learner who completes a lesson sees their course progress updated within 3 seconds in at least 95% of cases.
- SC-002: Re-recording the same lesson completion any number of times results in exactly 1 stored completion and 0 changes to the original completion moment.
- SC-003: 0 lesson completions are ever recorded for a learner who is not enrolled in, or no longer has access to, the course.
- SC-004: 100% of computed course-progress values fall between 0 and 100 inclusive and never exceed 100, even immediately after lessons are added or removed.
- SC-005: When a course is marked completed for a learner, the recorded completion moment is no earlier than the learner's last required completion in 100% of cases.
- SC-006: A returning learner is taken to the correct next uncompleted lesson in at least 99% of resume actions.
- SC-007: Submitting an offline batch of up to 50 captured completions, including ones already recorded, results in 0 duplicate completions and 0 lost prior completions.
- SC-008: 0 instances of a learner's progress being visible to another learner or across organization boundaries.

Assumptions:
- Assumes feature 015 (enrollment & access) is already delivered (provides the enrollment a learner's progress is tied to, the one-organization scope, and the access check that gates whether a completion may be recorded).
- Assumes feature 012 (lessons & content) is already delivered (provides ordered modules and lessons, their content types, and their published/released state from which the countable lesson set is derived).
- Assumes feature 006 (tenancy & organizations) and feature 008 (auth & authorization) are already delivered (provide the organization scope and the learner/instructor/administrator identities and ownership checks).
- Assumes feature 032 (mobile experience & offline) will later supply offline-captured completions through the idempotent ingestion path defined here; if 032 is not yet present, offline ingestion is exercised as a precondition with no separate offline client.
- Assumes the completion signal produced here is the authoritative input to certificate issuance (feature 020) and may be consumed by gamification (feature 024); those features do not re-derive completion.
- Default completion criterion, pending clarification, is that all countable lessons must be completed; per-content-type completion rules and any video watch-threshold are open. [NEEDS CLARIFICATION: confirm the default criterion and per-type rules.]

Implements PRG; satisfies Articles II, III.
