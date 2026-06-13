A learner gains access to a course's content by being enrolled in it — either by enrolling themselves or by being enrolled by an authorized administrator or instructor — so that the right people, and only the right people, can reach the right courses; every enrollment belongs to exactly one organization, eligibility is confirmed at the moment of enrollment, and asking to enroll more than once never creates duplicate access or double-charges anything downstream.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As a learner, I want to enroll myself in an available course in my organization and immediately gain access to its content, so that I can start learning without waiting for an administrator.
    Acceptance (Given/When/Then):
      - Given I am an authorized learner in my organization and a published course in the same organization that I am eligible for, When I request to enroll, Then an active enrollment is created linking me to that course within my organization and I gain access to the course's content.
      - Given I am already actively enrolled in that course, When I request to enroll again, Then no second enrollment is created and my existing access is unchanged.
      - Given a course that is not eligible for me (for example not published, in another organization, or beyond a capacity or eligibility rule), When I request to enroll, Then enrollment is refused and I am told why.
- P2: As an organization administrator or instructor, I want to enroll one or more learners into a course (or invite them to enroll), so that I can place cohorts and assigned learners into the right courses without each learner self-serving.
    Acceptance (Given/When/Then):
      - Given I am an authorized administrator or the owning instructor and an eligible learner in my organization, When I enroll that learner into a course in my organization, Then an active enrollment is created for that learner and they gain access to the course's content.
      - Given a learner who is not part of my organization, When I attempt to enroll them, Then the action is refused and no cross-organization enrollment is ever created.
      - Given I enroll a group of learners and the same request is delivered more than once, When the requests are processed, Then each learner ends up with exactly one enrollment and no learner is enrolled twice.
- P3: As an organization administrator, I want to unenroll a learner (and review who is enrolled in a course), so that I can correct mistakes and manage access over the course's life.
    Acceptance (Given/When/Then):
      - Given a learner with an active enrollment in a course in my organization, When I unenroll them, Then their enrollment becomes inactive and they lose access to the course's content.
      - Given an inactive (previously unenrolled) learner, When that learner or I request enrollment again, Then a valid active enrollment can be established again according to the eligibility rules.
      - Given a course in my organization, When I view its enrollments, Then I see only the enrollments belonging to my organization, each with its learner and current status.

Functional requirements:
- FR-001: The system MUST allow an authorized learner to enroll themselves in a course that is available to them within their own organization, and on success MUST grant that learner access to the course's content.
- FR-002: The system MUST allow an authorized administrator or the owning instructor to enroll an eligible learner of their organization into a course of the same organization, and MUST allow enrolling multiple learners in one operation.
- FR-003: The system MUST ensure every enrollment belongs to exactly one organization and links a learner and a course that both belong to that same organization; the system MUST never create, read, or modify an enrollment across organizations.
- FR-004: The system MUST confirm a learner's eligibility for a course at the moment of enrollment and MUST refuse enrollment when an eligibility rule is not met, telling the requester the reason it was refused.
- FR-005: The system MUST treat repeated identical enrollment requests for the same learner-and-course as safe, producing at most one active enrollment regardless of how many times the request is received.
- FR-006: The system MUST consult the platform's access-entitlement decision before completing an enrollment and MUST honor a denial, while treating "no applicable restriction" as permitted by default so that enrollment works before any paid-access rules exist. [NEEDS CLARIFICATION: which courses, if any, are access-restricted at launch, and what message is shown when access is denied by an entitlement rule?]
- FR-007: The system MUST allow an authorized administrator or owning instructor to unenroll a learner, after which that learner immediately loses access to the course's content while the historical record that they were once enrolled is preserved.
- FR-008: The system MUST be the authority that determines whether a given person may access a given course's content, so that other parts of the platform rely on enrollment to gate course content.
- FR-009: The system MUST allow listing the enrollments of a course and the courses a learner is enrolled in, scoped to the viewer's organization, with each enrollment showing its learner, course, status, and the time it was created.
- FR-010: The system MUST raise a business notification when a learner becomes enrolled, so that other capabilities (such as notifications, calendar, and progress) can react without the enrollment capability contacting them directly, and MUST raise this notification exactly once per new enrollment.
- FR-011: The system MUST restrict who may enroll others, view enrollment lists, and unenroll to authorized administrators and the owning instructor; a learner MUST only be able to enroll or unenroll themselves where self-service is permitted.
- FR-012: The system MUST record sensitive enrollment actions (enrolling another person, unenrolling, and any access-affecting change) so they can later be reviewed.
- FR-013: The system MUST support self-enrollment, administrator/instructor enrollment, and invitation-based enrollment as distinct ways an enrollment can begin, recording how each enrollment originated. [NEEDS CLARIFICATION: is invitation-based enrollment (a learner accepting an invite to enroll) in scope for the first release, or are only self-enroll and admin-enroll required initially?]
- FR-014: The system MUST enforce any per-course capacity limit at enrollment time, refusing further enrollments once the limit is reached. [NEEDS CLARIFICATION: do courses have a configurable capacity limit at launch, and is there a waitlist when capacity is full or simply a refusal?]
- FR-015: The system MUST define whether an enrollment can be moved from one course to another (transfer) and, if so, who may do it and what happens to the learner's prior access. [NEEDS CLARIFICATION: is enrollment transfer between courses required at launch, or is unenroll-then-re-enroll sufficient?]

Key entities (plain-language business concepts, with key attributes/relationships):
- Enrollment: the relationship granting one learner access to one course; belongs to exactly one organization; has a status (for example active or inactive/unenrolled), how it originated (self, administrator/instructor, or invitation), the time it was created, and the time it ended if applicable.
- Learner: the person being granted course access through an enrollment; belongs to one organization and may hold many enrollments.
- Course (referenced): the offering whose content an enrollment grants access to; belongs to the same organization as the enrollment and must be in a state that makes it available for enrollment.
- Eligibility rule: a condition checked at enrollment time (for example course availability, organization match, capacity, and any access entitlement) that determines whether a learner may enroll.
- Access decision: the determination, based on a learner's enrollments, of whether that learner may reach a particular course's content.
- Enrollment notification: the business event announcing that a learner has become enrolled, consumed by other capabilities rather than produced for direct use.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: An eligible learner can enroll in an available course and reach its first piece of content in 3 steps or fewer.
- SC-002: 0 enrollments are ever created, listed, or modified across organizations; an enrollment, its learner, and its course always share exactly 1 organization.
- SC-003: A single intent to enroll a given learner in a given course results in exactly 1 active enrollment, even when the enroll request is received up to 5 times in quick succession.
- SC-004: 100% of enrollment attempts that fail an eligibility rule are refused with the specific reason named.
- SC-005: A learner who is unenrolled loses access to the course's content within 5 seconds of the unenrollment being confirmed.
- SC-006: 100% of attempts to enroll, list, or unenroll by someone without the required authority are refused.
- SC-007: 95% of enrollment actions complete and confirm to the requester within 2 seconds under normal load.
- SC-008: Each new enrollment produces exactly 1 enrollment notification for downstream consumers, with 0 duplicates.
- SC-009: An administrator can enroll a batch of at least 100 learners into a course in a single operation with 0 duplicate enrollments and a clear per-learner outcome.

Assumptions:
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization an enrollment is scoped to and the explicit tenant context).
- Assumes feature 008 (auth, identity & authorization) is already delivered (provides the learner/instructor/administrator roles, resource-scoped permission checks, and the access-entitlement decision that this feature consults and that defaults to permitted until paid-access rules exist).
- Assumes feature 011 (courses management) is already delivered (provides the published course an enrollment targets and the course-to-organization relationship).
- Assumes feature 003 (jobs & events foundation) is already delivered (provides the reliable mechanism used to announce a new enrollment exactly once).
- Assumes the actual viewing, completion, and progress within a course belong to later features (lessons/content and progress tracking); this feature owns enrollment, its lifecycle, and the access decision those features rely on.
- Default assumption pending clarification: the first release supports self-enrollment and administrator/instructor enrollment; invitation-based enrollment, per-course capacity, and course-to-course transfer are recorded as open questions above and may be deferred without blocking the MVP.

Implements ENR; satisfies Articles II, IV, X.
