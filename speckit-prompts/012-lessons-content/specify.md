Instructors structure a course's curriculum into ordered modules and lessons, compose each lesson from a sequence of content blocks (text, video, file, embedded resource), control the order and release sequencing of that material, and publish lessons so learners can study them — so a published course delivers a coherent, well-paced learning path.

User stories (priority order; each independently testable = a viable MVP):
- P1 (MVP): As an instructor, I want to add modules and lessons to my course and arrange them in a deliberate order, so that learners progress through the material in the sequence I intend.
    Acceptance (Given/When/Then):
    - Given a course I own in draft, When I add a module with a title and then add a lesson inside it, Then the module and lesson appear in the course's curriculum with a defined position.
    - Given a module with several lessons, When I move a lesson to a new position, Then the curriculum reflects the new order immediately and the positions of the other lessons adjust consistently with no gaps or duplicates.
    - Given a course I do not own, When I attempt to add or reorder its lessons, Then the action is refused.
- P2: As an instructor, I want to build a lesson out of ordered content blocks of different kinds (text, video, file, embedded resource), so that I can present rich material in the order learners should consume it.
    Acceptance (Given/When/Then):
    - Given a lesson in draft, When I add a text block, a video block referencing an uploaded asset, and a file block, Then the lesson shows those blocks in the order I placed them.
    - Given a lesson with content blocks, When I reorder or remove a block, Then the lesson's block sequence updates and remains contiguous.
    - Given a content block that references a stored asset which is not yet available for delivery, When I attempt to publish the lesson, Then publishing is refused with a clear reason naming the unavailable asset.
- P3: As an instructor, I want to publish a lesson (and optionally set when its material becomes available to learners), so that learners only see complete, released content.
    Acceptance (Given/When/Then):
    - Given a draft lesson that has at least one content block and no unresolved references, When I publish it, Then it becomes visible to enrolled learners and its state shows as published.
    - Given a lesson with no content blocks, When I attempt to publish it, Then publishing is refused with a clear reason.
    - Given a lesson configured to release at a future moment, When a learner views the course before that moment, Then the lesson is listed as not-yet-available and its content is withheld; after that moment it becomes available.
    - Given a learner who has not reached a prerequisite lesson in a sequenced module, When they open the next lesson, Then access is withheld until the prerequisite is satisfied.

Functional requirements:
- FR-001: The system MUST let an authorized instructor create, rename, and remove modules within a course they own, each module having a title and a position within the course.
- FR-002: The system MUST let an authorized instructor create, edit, and remove lessons within a module, each lesson having a title, an optional estimated duration, a position within its module, and a publication state.
- FR-003: The system MUST keep modules and lessons in an explicit, gap-free, duplicate-free order and MUST let an instructor reorder them, updating affected positions consistently.
- FR-004: The system MUST allow a lesson to be composed of an ordered sequence of content blocks, where each block is one of: formatted text, a video reference, a downloadable file reference, or an embedded external resource.
- FR-005: The system MUST let an instructor add, edit, reorder, and remove content blocks within a lesson while keeping the block sequence contiguous.
- FR-006: The system MUST allow video and file content blocks to reference assets that were uploaded and stored elsewhere, and MUST NOT accept or relay the asset bytes through the lesson-authoring flow itself.
- FR-007: The system MUST refuse to publish a lesson that has no content blocks.
- FR-008: The system MUST refuse to publish a lesson whose content blocks reference an asset that is not yet available for delivery, and MUST state which asset is unavailable.
- FR-009: The system MUST let an instructor publish and unpublish individual lessons, recording the resulting state.
- FR-010: The system MUST withhold unpublished lessons and their content from learners while keeping them editable by the owning instructor.
- FR-011: The system MUST support optional scheduled release of a lesson, withholding its content from learners until the configured release moment and making it available thereafter; release moments MUST be interpreted unambiguously with respect to time zone.
- FR-012: The system MUST support optional sequencing rules within a module so that a lesson can be gated behind one or more prerequisite lessons, withholding access until the prerequisites are satisfied. [NEEDS CLARIFICATION: what constitutes "satisfied" for a prerequisite at this stage — viewed, marked done, or formally completed via the progress capability (016)?]
- FR-013: The system MUST restrict all module, lesson, and content-block management to the instructor who owns the parent course (or an authorized administrator), refusing the action otherwise.
- FR-014: The system MUST scope every module, lesson, and content block to exactly one organization and MUST NOT expose them across organizations.
- FR-015: The system MUST present a learner with only the lessons that are published, released, and unlocked for them, in the instructor-defined order.
- FR-016: The system MUST preserve the integrity of the curriculum when a module containing lessons is removed [NEEDS CLARIFICATION: are modules/lessons with learner activity blocked from deletion, soft-removed, or cascaded?].

Key entities (plain-language business concepts, with key attributes/relationships):
- Module: a named, ordered grouping of lessons within a single course; has a title and a position; belongs to exactly one course and one organization.
- Lesson: a unit of study within a module; has a title, an optional estimated duration, a position, a publication state, an optional scheduled-release moment, and an ordered set of content blocks; may declare prerequisite lessons.
- Content block: an ordered piece of a lesson's material; has a kind (text, video, file, or embedded resource), a position, and either inline content (for text/embed) or a reference to a stored asset (for video/file).
- Estimated duration: an instructor-provided indication of how long a lesson takes, used for pacing and display.
- Curriculum: the ordered tree of modules and lessons that defines the learning path of a course.

Success criteria (measurable, user-observable, ZERO technology nouns — each has a number):
- SC-001: An instructor can add a new lesson with at least one content block to an existing module in 5 steps or fewer.
- SC-002: After an instructor reorders modules, lessons, or content blocks, the new order is reflected to that instructor in under 2 seconds in at least 95% of cases.
- SC-003: 100% of attempts to publish a lesson that has no content blocks, or that references an unavailable asset, are refused with a reason that names the problem.
- SC-004: 0 lessons that are unpublished, not-yet-released, or locked behind an unmet prerequisite are ever shown with their content to a learner.
- SC-005: 0 instances of a module, lesson, or content block being visible or editable across organization boundaries.
- SC-006: A learner opening a published course sees its modules and available lessons in the exact instructor-defined order in 100% of cases.
- SC-007: A course with up to 30 modules and 300 lessons can be loaded for authoring and its full curriculum reordered without error.

Assumptions:
- Assumes feature 011 (courses management) is already delivered (provides the owning Course, its draft→published lifecycle, the publish-without-required-content invariant, and resource-scoped instructor ownership).
- Assumes feature 013 (files & media) is already delivered (provides uploaded, stored, scanned assets and an availability signal that video/file content blocks reference); where 013 is not yet present, video/file blocks reference an asset identifier and the availability check is treated as a precondition.
- Assumes feature 006 (tenancy & organizations) is already delivered (provides the organization each module/lesson is scoped to) and feature 008 (auth & authorization) is already delivered (provides the instructor/administrator identity and ownership checks).
- Assumes the four content-block kinds in scope are text, video, file, and embedded external resource; richer interactive/standards-based content (SCORM/xAPI/LTI) is explicitly out of scope and deferred. [NEEDS CLARIFICATION: confirm no additional block kinds are required for the first release.]
- Scheduled release and prerequisite sequencing are offered as optional per-lesson settings; a lesson with neither behaves as immediately available once published.

Implements LSN; satisfies Articles II, XII.
